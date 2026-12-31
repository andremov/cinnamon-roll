import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { Editor, type EditorHandle } from "./components/Editor";
import { Sidebar } from "./components/Sidebar";
import { TopBar } from "./components/TopBar";
import { StatusBar } from "./components/StatusBar";
import { Console, type LogEntry } from "./components/Console";
import { SettingsDialog } from "./components/SettingsDialog";
import { AgentPanel } from "./components/AgentPanel";
import { useWorkspace } from "./hooks/useWorkspace";
import { useControl } from "./hooks/useControl";
import { menuInTopBar, useMenus } from "./hooks/useMenus";
import { useTitleBar } from "./hooks/useTitleBar";
import { useResizable } from "./hooks/useResizable";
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

/** Whether a pane is showing, remembered between launches */
function usePaneOpen(name: string, initial: boolean) {
  const key = `strudel-desktop.${name}Open`;
  const [open, setOpen] = useState(() => {
    const stored = localStorage.getItem(key);
    return stored === null ? initial : stored === "1";
  });
  const toggle = useCallback(
    () =>
      setOpen((prev) => {
        localStorage.setItem(key, prev ? "0" : "1");
        return !prev;
      }),
    [key]
  );
  return [open, toggle] as const;
}

let nextLogId = 0;

export default function App() {
  const editorRef = useRef<EditorHandle>(null);
  const recordingRef = useRef<Recording | null>(null);
  const [sidebarOpen, toggleSidebar] = usePaneOpen("sidebar", true);
  const [consoleOpen, toggleConsole] = usePaneOpen("console", true);
  const [agentOpen, toggleAgent] = usePaneOpen("agent", false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const sidebarSize = useResizable({
    storageKey: "strudel-desktop.sidebarWidth",
    initial: 232,
    min: 160,
    max: 480,
    axis: "x",
  });
  const consoleSize = useResizable({
    storageKey: "strudel-desktop.consoleHeight",
    initial: 168,
    min: 80,
    max: 640,
    axis: "y",
    inverted: true,
  });
  const agentSize = useResizable({
    storageKey: "strudel-desktop.agentWidth",
    initial: 380,
    min: 280,
    max: 720,
    axis: "x",
    inverted: true,
  });
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [code, setCode] = useState(DEFAULT_CODE);
  const [playing, setPlaying] = useState(false);
  const [recording, setRecording] = useState(false);
  const [bpm, setBpm] = useState(120);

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

  // Tempo comes from the scheduler, since code can change it
  useEffect(() => {
    const timer = setInterval(() => {
      const editor = editorRef.current;
      if (editor) setBpm(editor.getCps() * 60 * 4);
    }, 200);
    return () => clearInterval(timer);
  }, []);

  const play = useCallback(() => editorRef.current?.evaluate(), []);
  const stop = useCallback(() => editorRef.current?.stop(), []);
  const getPosition = useCallback(() => editorRef.current?.now() ?? 0, []);
  const openSettings = useCallback(() => setSettingsOpen(true), []);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);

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

  useTitleBar();
  const openMenu = useMenus({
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
    togglePanel: toggleConsole,
    toggleAgent,
    openSettings,
  });

  // Ctrl+S is handled here because the editor has no save command. The other
  // shortcuts belong to the menu bar where the desktop app has one, so they
  // are only bound here in a plain browser, or where the menu is a button.
  const shortcuts = useRef<Record<string, (() => void) | undefined>>({});
  shortcuts.current = {
    s: isTauri ? workspace.save : undefined,
    ...(isTauri && !menuInTopBar
      ? {}
      : {
          n: workspace.newFile,
          o: workspace.openFile,
          "shift+o": workspace.openFolder,
          "shift+s": workspace.saveAs,
          ",": openSettings,
          "shift+r": toggleRecording,
          b: toggleSidebar,
          j: toggleConsole,
          "shift+a": toggleAgent,
        }),
  };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const action = shortcuts.current[(event.shiftKey ? "shift+" : "") + event.key.toLowerCase()];
      if (!action) return;
      action();
      event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const dirty = code !== workspace.savedCode;

  return (
    <div className="app">
      <TopBar
        playing={playing}
        recording={recording}
        bpm={bpm}
        fileName={workspace.currentPath ? baseName(workspace.currentPath) : "Untitled"}
        filePath={workspace.currentPath}
        dirty={dirty}
        sidebarOpen={sidebarOpen}
        agentOpen={agentOpen}
        getPosition={getPosition}
        onPlay={play}
        onStop={stop}
        onToggleRecording={toggleRecording}
        onBpmChange={(next) => editorRef.current?.setCps(next / 60 / 4)}
        onToggleSidebar={toggleSidebar}
        onToggleAgent={toggleAgent}
        onOpenSettings={openSettings}
        onOpenMenu={openMenu}
      />
      <div
        className="workbench"
        style={
          {
            "--sidebar-width": `${sidebarSize.size}px`,
            "--console-height": `${consoleSize.size}px`,
            "--agent-width": `${agentSize.size}px`,
          } as CSSProperties
        }
      >
        {sidebarOpen && (
          <>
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
            {sidebarSize.handle}
          </>
        )}
        <main className="main">
          <div className="editor-pane">
            <Editor ref={editorRef} initialCode={DEFAULT_CODE} onCodeChange={setCode} onPlayingChange={setPlaying} />
          </div>
          {consoleOpen && (
            <>
              {consoleSize.handle}
              <Console logs={logs} onClear={() => setLogs([])} onClose={toggleConsole} />
            </>
          )}
        </main>
        {agentOpen && agentSize.handle}
        {/* Stays mounted while hidden so the conversation is kept */}
        <AgentPanel open={agentOpen} folder={workspace.root} onClose={toggleAgent} onTurnEnd={workspace.refresh} />
      </div>
      <StatusBar
        latest={logs[logs.length - 1]}
        consoleOpen={consoleOpen}
        folder={workspace.root}
        onToggleConsole={toggleConsole}
      />
      <SettingsDialog
        open={settingsOpen}
        onClose={closeSettings}
        onEditorSettingsChange={(settings) => editorRef.current?.updateSettings(settings)}
        log={log}
      />
    </div>
  );
}
