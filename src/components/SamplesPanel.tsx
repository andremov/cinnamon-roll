import { useCallback, useEffect, useRef, useState } from "react";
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

interface PackState extends PackProgress {
  running: boolean;
}

function formatSize(bytes: number): string {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${(bytes / 1e6).toFixed(1)} MB`;
}

// The sample library on disk: downloaded packs and the user's own folders
export function SamplesPanel({ log }: { log: (message: string, type?: "info" | "error") => void }) {
  const [info, setInfo] = useState<LibraryInfo | null>(null);
  const [folders, setFolders] = useState<SampleFolder[]>([]);
  const [packs, setPacks] = useState<Record<string, PackState>>({});
  const aborts = useRef<Record<string, AbortController>>({});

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
    return <p className="settings-dim">The sample library needs the desktop app.</p>;
  }

  const startDownload = async (packId: string) => {
    const pack = SAMPLE_PACKS.find((p) => p.id === packId)!;
    const abort = new AbortController();
    aborts.current[packId] = abort;
    const update = (progress: PackProgress, running: boolean) =>
      setPacks((prev) => ({ ...prev, [packId]: { ...progress, running } }));
    try {
      update({ done: 0, total: 0, failed: 0 }, true);
      const result = await downloadPack(pack, (progress) => update(progress, true), abort.signal);
      update(result, false);
      const outcome = abort.signal.aborted ? "stopped" : "finished";
      log(`${pack.title}: download ${outcome}, ${result.done - result.failed} of ${result.total} files saved`);
    } catch (err) {
      setPacks((prev) => ({ ...prev, [packId]: { done: 0, total: 0, failed: 0, running: false } }));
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
      <section className="settings-group">
        <h3>Library</h3>
        <p className="settings-text">
          Sounds are saved here the first time they play, and work offline afterwards.
        </p>
        {info && (
          <p className="settings-text">
            <code>{info.path}</code>
            <br />
            {info.files} files, {formatSize(info.bytes)}
          </p>
        )}
        <button className="button" onClick={() => revealSampleLibrary().catch((err) => log(String(err), "error"))}>
          Show Folder
        </button>
      </section>

      <section className="settings-group">
        <h3>Packs</h3>
        <p className="settings-text">Download a whole pack to have every sound in it offline.</p>
        <ul className="settings-list">
          {SAMPLE_PACKS.map((pack) => {
            const state = packs[pack.id];
            return (
              <li key={pack.id}>
                <div>
                  <strong>{pack.title}</strong>
                  <span className="settings-dim"> {pack.description}</span>
                  {state && state.total > 0 && (
                    <div className="settings-dim">
                      {state.done} / {state.total} files
                      {state.failed > 0 && `, ${state.failed} failed`}
                      {!state.running && state.done === state.total && ", complete"}
                    </div>
                  )}
                </div>
                {state?.running ? (
                  <button className="button" onClick={() => aborts.current[pack.id]?.abort()}>
                    Stop
                  </button>
                ) : (
                  <button className="button" onClick={() => startDownload(pack.id)}>
                    Download
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <section className="settings-group">
        <h3>Your folders</h3>
        <p className="settings-text">
          Each sub-folder becomes a sound, and its files are the variations: <code>kick/a.wav</code> plays as{" "}
          <code>s("kick")</code>.
        </p>
        <ul className="settings-list">
          {folders.map((folder) => (
            <li key={folder.path}>
              <div>
                <code>{folder.path}</code>
                <div className="settings-dim">{Object.keys(folder.sounds).length} sounds</div>
              </div>
              <button className="button" onClick={() => dropFolder(folder.path)}>
                Remove
              </button>
            </li>
          ))}
        </ul>
        <button className="button" onClick={addFolder}>
          Add Folder...
        </button>
      </section>
    </>
  );
}
