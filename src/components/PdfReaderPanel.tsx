import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { cancelScan, describeProgress, installReader, removeReader, useScanProgress } from "../import/scan";
import { isTauri, openUrl, sheetReaderStatus, type SheetReaderStatus } from "../native";
import { SettingsGroup, SettingsNote, SettingsText } from "./SettingsParts";

// The separate program that reads sheet music from PDFs and pictures
export function PdfReaderPanel({ log }: { log: (message: string, type?: "info" | "error") => void }) {
  const [status, setStatus] = useState<SheetReaderStatus | null>(null);
  const progress = useScanProgress();

  const attempt = useCallback(
    (work: Promise<unknown>) => work.catch((err) => log(err instanceof Error ? err.message : String(err), "error")),
    [log]
  );
  const refresh = useCallback(() => attempt(sheetReaderStatus().then(setStatus)), [attempt]);
  // Also once a download that was started elsewhere is done
  const busy = progress !== null;
  useEffect(() => {
    if (isTauri && !busy) refresh();
  }, [busy, refresh]);

  if (!isTauri || (status && !status.supported)) {
    return <SettingsNote className="mt-0">Reading PDFs needs the desktop app on Windows.</SettingsNote>;
  }

  return (
    <SettingsGroup title="PDF reader">
      <SettingsText>
        File {">"} Import MIDI or Sheet Music can read printed sheet music from PDFs and pictures. Audiveris, a free and open
        source program, does the reading on this computer. It is downloaded the first time you need it.
      </SettingsText>
      {progress ? (
        <SettingsText>{describeProgress(progress)}</SettingsText>
      ) : (
        status && (
          <SettingsText>
            {status.installed ? `Installed, ${Math.round(status.bytes / 1e6)} MB` : "Not downloaded yet (85 MB)"}
          </SettingsText>
        )
      )}
      <div className="flex gap-2">
        {progress ? (
          <Button onClick={() => attempt(cancelScan())}>Cancel</Button>
        ) : status?.installed ? (
          <Button onClick={() => attempt(removeReader()).then(refresh)}>Remove</Button>
        ) : (
          <Button disabled={!status} onClick={() => attempt(installReader())}>
            Download
          </Button>
        )}
        <Button onClick={() => attempt(openUrl("https://github.com/Audiveris/audiveris"))}>About Audiveris</Button>
      </div>
    </SettingsGroup>
  );
}
