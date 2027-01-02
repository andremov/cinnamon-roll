import { ChevronDown, ChevronUp, Music } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { cancelScan, describeProgress, useScanProgress } from "../import/scan";
import { isTauri } from "../native";
import { checkForUpdate, useUpdateState, type UpdateState } from "../updates";
import { LOG_COLOR, type LogEntry } from "./Console";

interface StatusBarProps {
  /** The newest console line, shown so the console can stay closed */
  latest: LogEntry | undefined;
  consoleOpen: boolean;
  sheetMusicOpen: boolean;
  folder: string | null;
  onToggleConsole: () => void;
  onToggleSheetMusic: () => void;
  onInstallUpdate: () => void;
}

/** What the update button says, and its tooltip */
function updateText(update: UpdateState): [label: string, hint: string] {
  switch (update.status) {
    case "idle":
      return ["Check for updates", "Look for a new version"];
    case "checking":
      return ["Checking for updates...", "Looking for a new version"];
    case "current":
      return ["Up to date", "This is the latest version. Click to check again"];
    case "available":
      return ["Update available", `Install version ${update.version} and restart`];
    case "downloading":
      return [
        `Downloading update${update.percent === null ? "" : ` ${update.percent}%`}`,
        `Downloading version ${update.version}`,
      ];
    case "ready":
      return ["Restart to update", `Install version ${update.version} and restart`];
    case "installing":
      return ["Installing update...", `Installing version ${update.version}`];
    case "error":
      return ["Update failed", `${update.message}. Click to check again`];
  }
}

/** Checks for a new version, then installs the one it found */
function UpdateButton({ onInstall }: { onInstall: () => void }) {
  const update = useUpdateState();
  if (!isTauri) return null;

  const found = update.status === "available" || update.status === "ready";
  const busy = update.status === "checking" || update.status === "downloading" || update.status === "installing";
  const [label, hint] = updateText(update);
  return (
    <Hint label={hint} side="top">
      <Button
        variant="ghost"
        size="xs"
        className={cn("shrink-0 px-2", found ? "text-highlight" : "text-muted-foreground")}
        disabled={busy}
        onClick={found ? onInstall : () => checkForUpdate()}
      >
        <span aria-live="polite">{label}</span>
      </Button>
    </Hint>
  );
}

/** How far reading a PDF is, while that is going on */
function ScanProgress() {
  const progress = useScanProgress();
  if (!progress) return null;
  return (
    <span className="flex shrink-0 items-center gap-1 text-highlight">
      <span aria-live="polite">{describeProgress(progress)}</span>
      <Button variant="ghost" size="xs" className="px-2" onClick={() => void cancelScan()}>
        Cancel
      </Button>
    </span>
  );
}

// The strip along the bottom of the window
export function StatusBar({
  latest,
  consoleOpen,
  sheetMusicOpen,
  folder,
  onToggleConsole,
  onToggleSheetMusic,
  onInstallUpdate,
}: StatusBarProps) {
  const Chevron = consoleOpen ? ChevronDown : ChevronUp;
  return (
    <footer className="flex items-center justify-between gap-4 border-t border-hairline bg-panel pr-2.5 pl-1 text-[11.5px] text-faint afterhours:border-transparent afterhours:bg-transparent">
      <Hint label="Show or hide the console" shortcut="Ctrl+J" side="top">
        <button
          className="flex h-full min-w-0 items-center gap-1.5 px-2 text-muted-foreground hover:bg-accent hover:text-foreground"
          aria-expanded={consoleOpen}
          onClick={onToggleConsole}
        >
          <Chevron className="size-3 shrink-0" />
          <span>Console</span>
          {!consoleOpen && latest && (
            <span className={cn("ml-1.5 truncate font-mono text-[11px] text-faint", LOG_COLOR[latest.type])}>
              {latest.message}
            </span>
          )}
        </button>
      </Hint>
      <div className="flex min-w-0 max-w-1/2 shrink-0 items-center gap-3">
        <ScanProgress />
        <UpdateButton onInstall={onInstallUpdate} />
        <Hint label="Show or hide the sheet music" shortcut="Ctrl+Shift+M" side="top">
          <Button
            variant="ghost"
            size="xs"
            className={cn("shrink-0 px-2", sheetMusicOpen ? "text-highlight" : "text-muted-foreground")}
            aria-expanded={sheetMusicOpen}
            onClick={onToggleSheetMusic}
          >
            <Music className="size-3" />
            Sheet music
          </Button>
        </Hint>
        {folder && (
          // Right-to-left cuts long paths at the start, where they are least useful
          <span className="truncate font-mono text-[11px] [direction:rtl]" title="The open folder">
            {folder}
          </span>
        )}
      </div>
    </footer>
  );
}
