import { useCallback, useEffect, useRef, useState } from "react";
import { Editor, type EditorHandle } from "./components/Editor";
import { Sidebar } from "./components/Sidebar";
import { Transport } from "./components/Transport";
import { Console, type LogEntry } from "./components/Console";
import { SamplesPanel } from "./components/SamplesPanel";
import { SettingsPanel } from "./components/SettingsPanel";
import { AgentPanel } from "./components/AgentPanel";
import { useWorkspace } from "./hooks/useWorkspace";
import { useControl } from "./hooks/useControl";
import { useMenus } from "./hooks/useMenus";
import { baseName, isTauri, pickRecordingPath, writeRecording } from "./native";
import { startRecording, type Recording } from "./strudel/recorder";
import { initAudio, listSounds } from "./strudel/setup";

const DEFAULT_CODE = `// Welcome to Strudel Desktop
// Press Ctrl+Enter to play, Ctrl+. to stop

stack(
  s("bd ~ bd ~, ~ sd ~ sd").bank("RolandTR808"),
  s("hh*8").gain(0.4),
  note("<c2 eb2 g1 bb1>(3,8)").s("sawtooth").lpf(800).gain(0.6)
)._punchcard()`;

const MAX_LOG_ENTRIES = 300;
const AGENT_OPEN_KEY = "strudel-desktop.agentOpen";
const TABS = ["Console", "Samples", "Settings"] as const;
type Tab = (typeof TABS)[number];

let nextLogId = 0;

export default function App() {
  const editorRef = useRef<EditorHandle>(null);
  const recordingRef = useRef<Recording | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [panelOpen, setPanelOpen] = useState(true);
  const [agentOpen, setAgentOpen] = useState(() => localStorage.getItem(AGENT_OPEN_KEY) === "1");
  const [tab, setTab] = useState<Tab>("Console");
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [code, setCode] = useState(DEFAULT_CODE);
  const [playing, setPlaying] = useState(false);
  const [recording, setRecording] = useState(false);
  const [bpm, setBpm] = useState(120);
  const [cycle, setCycle] = useState(0);

  const log = useCallback((message: string, type: LogEntry["type"] = "info") => {
    setLogs((prev) => [...prev, { id: nextLogId++, type, message, time: new Date() }].slice(-MAX_LOG_ENTRIES));
  }, []);

  // Strudel reports evaluation, sample loading and errors through this event
  useEffect(() => {
    const onStrudelLog = (event: Event) => {
      const { message, type } = (event as CustomEvent).detail;
      // Upstream prints this once per synth note; it says nothing about the pattern
      if (String(message).includes("Deprecation warning")) return;
      log(String(message), type === "error" || type === "warning" ? type : "info");
    };
    document.addEventListener("strudel.log", onStrudelLog);
    return () => document.removeEventListener("strudel.log", onStrudelLog);
  }, [log]);

  const workspace = useWorkspace({
    blankCode: DEFAULT_CODE,
    getCode: () => editorRef.current?.getCode() ?? DEFAULT_CODE,
    setCode: (next) => editorRef.current?.setCode(next),
    log,
  });

  // Tempo and position come from the scheduler, since code can change them
  useEffect(() => {
    const timer = setInterval(() => {
      const editor = editorRef.current;
      if (!editor) return;
      setBpm(editor.getCps() * 60 * 4);
      if (playing) setCycle(Math.max(0, Math.floor(editor.now())));
    }, 200);
    return () => clearInterval(timer);
  }, [playing]);

  const play = useCallback(() => editorRef.current?.evaluate(), []);
  const stop = useCallback(() => {
    editorRef.current?.stop();
    setCycle(0);
  }, []);

  const toggleRecording = useCallback(async () => {
    try {
      if (!recordingRef.current) {
        await initAudio();
        recordingRef.current = await startRecording();
        setRecording(true);
        log("Recording started");
        return;
      }
      const wav = recordingRef.current.stop();
      recordingRef.current = null;
      setRecording(false);
      const name = `strudel-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.wav`;
      if (isTauri) {
        const path = await pickRecordingPath(name);
        if (!path) return log("Recording discarded");
        await writeRecording(path, wav);
        log(`Recording saved to ${path}`);
      } else {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([wav], { type: "audio/wav" }));
        link.download = name;
        link.click();
        URL.revokeObjectURL(link.href);
        log(`Recording downloaded as ${name}`);
      }
    } catch (err) {
      recordingRef.current = null;
      setRecording(false);
      log(`Recording failed: ${err}`, "error");
    }
  }, [log]);

  const toggleSidebar = useCallback(() => setSidebarOpen((open) => !open), []);
  const togglePanel = useCallback(() => setPanelOpen((open) => !open), []);
  const toggleAgent = useCallback(
    () =>
      setAgentOpen((open) => {
        localStorage.setItem(AGENT_OPEN_KEY, open ? "0" : "1");
        return !open;
      }),
    []
  );

  // Commands from the `strudel` command-line tool
  const logsRef = useRef(logs);
  logsRef.current = logs;
  useControl({
    status: () => {
      const editor = editorRef.current;
      return {
        file: workspace.currentPath,
        dirty: editor ? editor.getCode() !== workspace.savedCode : false,
        workspace: workspace.root,
        playing,
        cpm: Math.round((editor?.getCps() ?? 0.5) * 6000) / 100,
        cycle: playing && editor ? Math.max(0, Math.floor(editor.now())) : 0,
      };
    },
    code: () => ({ code: editorRef.current?.getCode() ?? "" }),
    "set-code": (args) => {
      if (typeof args.code !== "string") throw new Error("Missing code");
      editorRef.current?.setCode(args.code);
      return {};
    },
    play: async (args) => {
      const editor = editorRef.current;
      if (!editor) throw new Error("The editor is not ready");
      if (typeof args.code === "string") editor.setCode(args.code);
      const error = await editor.evaluateChecked();
      if (error) throw new Error(error);
      return {};
    },
    stop: () => {
      stop();
      return {};
    },
    logs: (args) => {
      const count = typeof args.count === "number" ? args.count : 30;
      const recent = count > 0 ? logsRef.current.slice(-count) : [];
      return { lines: recent.map((entry) => (entry.type === "info" ? entry.message : `[${entry.type}] ${entry.message}`)) };
    },
    open: async (args) => {
      if (typeof args.path !== "string") throw new Error("Missing path");
      await workspace.forceOpen(args.path);
      return { file: args.path };
    },
    save: async () => ({ file: await workspace.saveCurrent() }),
    sounds: (args) => ({ sounds: listSounds(typeof args.filter === "string" ? args.filter : "") }),
  });

  useMenus({
    newFile: workspace.newFile,
    openFile: workspace.openFile,
    openFolder: workspace.openFolder,
    openPath: workspace.openPath,
    refresh: workspace.refresh,
    save: workspace.save,
    saveAs: workspace.saveAs,
    play,
    stop,
    toggleRecording,
    toggleSidebar,
    togglePanel,
    toggleAgent,
  });

  // Ctrl+S is handled here because the editor has no save command. The other
  // shortcuts are menu accelerators in the desktop app, so they are only
  // bound here when running in a plain browser.
  const shortcuts = useRef({ save: workspace.save, toggleSidebar, togglePanel });
  shortcuts.current = { save: workspace.save, toggleSidebar, togglePanel };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === "s" && isTauri) shortcuts.current.save();
      else if (key === "b" && !isTauri) shortcuts.current.toggleSidebar();
      else if (key === "j" && !isTauri) shortcuts.current.togglePanel();
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const dirty = code !== workspace.savedCode;

  return (
    <div className="app" data-sidebar={sidebarOpen ? "open" : "closed"}>
      <Sidebar
        root={workspace.root}
        entries={workspace.entries}
        expanded={workspace.expanded}
        currentPath={workspace.currentPath}
        onOpenFolder={workspace.openFolder}
        onNewFile={workspace.newFile}
        onRefresh={workspace.refresh}
        onToggleDir={workspace.toggleDir}
        onOpenPath={workspace.openPath}
      />
      <main className="main">
        <Transport
          playing={playing}
          recording={recording}
          bpm={bpm}
          cycle={cycle}
          fileName={workspace.currentPath ? baseName(workspace.currentPath) : "Untitled"}
          dirty={dirty}
          panelOpen={panelOpen}
          agentOpen={agentOpen}
          onPlay={play}
          onStop={stop}
          onToggleRecording={toggleRecording}
          onBpmChange={(next) => editorRef.current?.setCps(next / 60 / 4)}
          onTogglePanel={togglePanel}
          onToggleAgent={toggleAgent}
        />
        <div className="editor-pane">
          <Editor ref={editorRef} initialCode={DEFAULT_CODE} onCodeChange={setCode} onPlayingChange={setPlaying} />
        </div>
        {panelOpen && (
          <div className="panel">
            <div className="panel-tabs">
              {TABS.map((name) => (
                <button
                  key={name}
                  className={`panel-tab ${name === tab ? "is-active" : ""}`}
                  onClick={() => setTab(name)}
                >
                  {name}
                </button>
              ))}
              {tab === "Console" && (
                <button className="link-button panel-clear" onClick={() => setLogs([])}>
                  Clear
                </button>
              )}
            </div>
            <div className="panel-body" key={tab}>
              {tab === "Console" && <Console logs={logs} />}
              {tab === "Samples" && <SamplesPanel log={log} />}
              {tab === "Settings" && (
                <SettingsPanel onThemeChange={(theme) => editorRef.current?.setTheme(theme)} log={log} />
              )}
            </div>
          </div>
        )}
      </main>
      {/* Stays mounted while hidden so the conversation is kept */}
      <AgentPanel open={agentOpen} folder={workspace.root} onClose={toggleAgent} onTurnEnd={workspace.refresh} />
    </div>
  );
}
