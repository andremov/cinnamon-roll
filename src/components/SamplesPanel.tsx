import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import {
  isTauri,
  listSampleFolders,
  pickSampleFolder,
  removeSampleFolder,
  revealSampleLibrary,
  sampleLibraryInfo,
  type LibraryInfo,
  type SampleFolder,
} from "../native";
import { downloadPack, registerSampleFolder, SAMPLE_PACKS, type PackProgress } from "../strudel/samples";
import { SettingsGroup, SettingsList, SettingsListItem, SettingsNote, SettingsText } from "./SettingsParts";

interface PackState extends PackProgress {
  running: boolean;
}

// Pack downloads are kept outside the component, so one that is running
// carries on, and still shows its progress, after the settings dialog has
// been closed and opened again
let packStates: Record<string, PackState> = {};
const packAborts: Record<string, AbortController> = {};
const packListeners = new Set<() => void>();

function setPackState(packId: string, state: PackState) {
  packStates = { ...packStates, [packId]: state };
  packListeners.forEach((listener) => listener());
}

function subscribeToPacks(listener: () => void) {
  packListeners.add(listener);
  return () => {
    packListeners.delete(listener);
  };
}

function formatSize(bytes: number): string {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${(bytes / 1e6).toFixed(1)} MB`;
}

// The sample library on disk: downloaded packs and the user's own folders
export function SamplesPanel({ log }: { log: (message: string, type?: "info" | "error") => void }) {
  const [info, setInfo] = useState<LibraryInfo | null>(null);
  const [folders, setFolders] = useState<SampleFolder[]>([]);
  const packs = useSyncExternalStore(subscribeToPacks, () => packStates);

  const refresh = useCallback(async () => {
    try {
      const [library, list] = await Promise.all([sampleLibraryInfo(), listSampleFolders()]);
      setInfo(library);
      setFolders(list);
    } catch (err) {
      log(String(err), "error");
    }
  }, [log]);

  useEffect(() => {
    if (isTauri) refresh();
  }, [refresh]);

  if (!isTauri) {
    return <SettingsNote className="mt-0">The sample library needs the desktop app.</SettingsNote>;
  }

  const startDownload = async (packId: string) => {
    const pack = SAMPLE_PACKS.find((p) => p.id === packId)!;
    const abort = new AbortController();
    packAborts[packId] = abort;
    try {
      setPackState(packId, { done: 0, total: 0, failed: 0, running: true });
      const result = await downloadPack(pack, (progress) => setPackState(packId, { ...progress, running: true }), abort.signal);
      setPackState(packId, { ...result, running: false });
      const outcome = abort.signal.aborted ? "stopped" : "finished";
      log(`${pack.title}: download ${outcome}, ${result.done - result.failed} of ${result.total} files saved`);
    } catch (err) {
      setPackState(packId, { done: 0, total: 0, failed: 0, running: false });
      log(`${pack.title}: ${err}`, "error");
    }
    refresh();
  };

  const addFolder = async () => {
    const folder = await pickSampleFolder();
    if (!folder) return;
    const count = registerSampleFolder(folder);
    log(`Added ${count} sounds from ${folder.path}`);
    refresh();
  };

  const dropFolder = async (path: string) => {
    await removeSampleFolder(path);
    log(`Removed ${path}. Its sounds stay loaded until the app restarts.`);
    refresh();
  };

  return (
    <>
      <SettingsGroup title="Library">
        <SettingsText>Sounds are saved here the first time they play, and work offline afterwards.</SettingsText>
        {info && (
          <SettingsText>
            <code>{info.path}</code>
            <br />
            {info.files} files, {formatSize(info.bytes)}
          </SettingsText>
        )}
        <Button onClick={() => revealSampleLibrary().catch((err) => log(String(err), "error"))}>Show Folder</Button>
      </SettingsGroup>

      <SettingsGroup title="Packs">
        <SettingsText>Download a whole pack to have every sound in it offline.</SettingsText>
        <SettingsList>
          {SAMPLE_PACKS.map((pack) => {
            const state = packs[pack.id];
            return (
              <SettingsListItem key={pack.id}>
                <div>
                  <strong>{pack.title}</strong>
                  <span className="text-xs text-faint"> {pack.description}</span>
                  {state && state.total > 0 && (
                    <div className="text-xs text-faint">
                      {state.done} / {state.total} files
                      {state.failed > 0 && `, ${state.failed} failed`}
                      {!state.running && state.done === state.total && ", complete"}
                    </div>
                  )}
                </div>
                {state?.running ? (
                  <Button onClick={() => packAborts[pack.id]?.abort()}>Stop</Button>
                ) : (
                  <Button onClick={() => startDownload(pack.id)}>Download</Button>
                )}
              </SettingsListItem>
            );
          })}
        </SettingsList>
      </SettingsGroup>

      <SettingsGroup title="Your folders">
        <SettingsText>
          Each sub-folder becomes a sound, and its files are the variations: <code>kick/a.wav</code> plays as{" "}
          <code>s("kick")</code>.
        </SettingsText>
        <SettingsList>
          {folders.map((folder) => (
            <SettingsListItem key={folder.path}>
              <div>
                <code>{folder.path}</code>
                <div className="text-xs text-faint">{Object.keys(folder.sounds).length} sounds</div>
              </div>
              <Button onClick={() => dropFolder(folder.path)}>Remove</Button>
            </SettingsListItem>
          ))}
        </SettingsList>
        <Button onClick={addFolder}>Add Folder...</Button>
      </SettingsGroup>
    </>
  );
}
