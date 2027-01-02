import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { Editor, type EditHistory, type EditorHandle, type EvalError } from "./components/Editor";
import { FileTree } from "./components/FileTree";
import { SoundsPanel } from "./components/SoundsPanel";
import { Sidebar, SIDEBAR_TABS, type SidebarTab } from "./components/Sidebar";
import { TabBar } from "./components/TabBar";
import { TopBar } from "./components/TopBar";
import { StatusBar } from "./components/StatusBar";
import { Console, type LogEntry } from "./components/Console";
import { SheetMusic } from "./components/SheetMusic";
import { ContextMenu } from "./components/Menus";
import { SettingsDialog } from "./components/SettingsDialog";
import { AgentPanel, type AgentPanelHandle, type CodeReference } from "./components/AgentPanel";
import { isDirty, useWorkspace } from "./hooks/useWorkspace";
import { ErrorBar } from "./components/ErrorBar";
import { UsageBar } from "./components/UsageBar";
import { useAssistantEnabled } from "./lib/assistantEnabled";
import { reportUsage } from "./lib/usage";
import { AssistantEditorContext, useAssistantEditor } from "./hooks/useAssistantEditor";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { UnsavedDialog } from "./components/UnsavedDialog";
import { useControl } from "./hooks/useControl";
import { systemMenuBar, useMenus, type MenuActions } from "./hooks/useMenus";
import { useRecorder } from "./hooks/useRecorder";
import { useTitleBar } from "./hooks/useTitleBar";
import { useResizable } from "./hooks/useResizable";
import { closeWindow, isTauri } from "./native";
import { checkForUpdate, installUpdate } from "./updates";
import { listSounds } from "./strudel/setup";

const DEFAULT_CODE = `// Welcome to Cinnamon Roll
// Press Ctrl+Enter to play, Ctrl+. to stop

stack(
  s("bd ~ bd ~, ~ sd ~ sd").bank("RolandTR808"),
  s("hh*8").gain(0.4),
  note("<c2 eb2 g1 bb1>(3,8)").s("sawtooth").lpf(800).gain(0.6)
)._punchcard()`;

const MAX_LOG_ENTRIES = 300;
const SIDEBAR_TAB_KEY = "strudel-desktop.sidebarTab";

/** Whether a pane is showing, remembered between launches under `key` */
function usePaneOpen(key: string, initial: boolean) {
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
  const agentRef = useRef<AgentPanelHandle>(null);
  const [sidebarOpen, toggleSidebar] = usePaneOpen("strudel-desktop.sidebarOpen", true);
  // The console used to start open, and was remembered under "consoleOpen". The
  // status bar shows its latest line while it is closed.
  const [consoleOpen, toggleConsole] = usePaneOpen("strudel-desktop.consoleShown", false);
  const [sheetMusicOpen, toggleSheetMusic] = usePaneOpen("strudel-desktop.sheetMusicShown", false);
  const assistantEnabled = useAssistantEnabled();
  const [chosenTab, setSidebarTab] = useState<SidebarTab>(() => {
    const stored = localStorage.getItem(SIDEBAR_TAB_KEY) as SidebarTab;
    return SIDEBAR_TABS.includes(stored) ? stored : "files";
  });
  const sidebarTabs = SIDEBAR_TABS.filter((tab) => assistantEnabled || tab !== "assistant");
  const sidebarTab = sidebarTabs.includes(chosenTab) ? chosenTab : "files";
  const [settingsOpen, setSettingsOpen] = useState(false);
  const sidebarSize = useResizable({
    storageKey: "strudel-desktop.sidePaneWidth",
    initial: 340,
    min: 240,
    max: 720,
    axis: "x",
    inverted: true,
  });
  const consoleSize = useResizable({
    storageKey: "strudel-desktop.consoleHeight",
    initial: 168,
    min: 80,
    max: 640,
    axis: "y",
    inverted: true,
  });
  const sheetMusicSize = useResizable({
    storageKey: "strudel-desktop.sheetMusicHeight",
    initial: 260,
    min: 80,
    max: 900,
    axis: "y",
    inverted: true,
  });
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [playing, setPlaying] = useState(false);
  const [playedCode, setPlayedCode] = useState("");
  const [evalError, setEvalError] = useState<EvalError | null>(null);
  /** The error that was hidden with its close button */
  const [hiddenError, setHiddenError] = useState<EvalError | null>(null);
  const [bpm, setBpm] = useState(120);
  const [history, setHistory] = useState<EditHistory>({ canUndo: false, canRedo: false });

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
    showDocument: (id, code) => editorRef.current?.showDocument(id, code),
    reloadDocument: (id, code) => editorRef.current?.reloadDocument(id, code),
    closeDocument: (id) => editorRef.current?.closeDocument(id),
    log,
  });
  const assistant = useAssistantEditor({
    editorRef,
    workspace,
    exampleCode: DEFAULT_CODE,
    playing,
    playedCode,
    evalError,
  });
  /** The file in the tree whose name is being typed */
  const [renaming, setRenaming] = useState<string | null>(null);
  // The editor is created once, on the document that is open at launch
  const [initialDocument] = useState(workspace.activeDocument);

  const showSidebarTab = useCallback((tab: SidebarTab) => {
    setSidebarTab(tab);
    localStorage.setItem(SIDEBAR_TAB_KEY, tab);
  }, []);
  /** Opens the sidebar on a view, or closes it if that view is already showing */
  const toggleSidebarTab = (tab: SidebarTab) => {
    if (!sidebarOpen || sidebarTab !== tab) showSidebarTab(tab);
    if (!sidebarOpen || sidebarTab === tab) toggleSidebar();
  };
  const toggleFiles = () => toggleSidebarTab("files");
  const toggleSounds = () => toggleSidebarTab("sounds");
  const toggleAgent = () => toggleSidebarTab("assistant");

  /** The code selected in the editor, named after the tab it is in */
  const getSelection = (): CodeReference | null => {
    const selection = editorRef.current?.getSelection();
    return selection ? { file: workspace.activeDocument.name, ...selection } : null;
  };
  /** Shows the assistant with the editor's selection attached to the next message */
  const askAboutSelection = () => {
    if (!sidebarOpen || sidebarTab !== "assistant") toggleAgent();
    agentRef.current?.addSelection();
  };

  const fixError = (message: string) => {
    if (!sidebarOpen || sidebarTab !== "assistant") toggleAgent();
    agentRef.current?.ask(`Fix this error: ${message}`);
  };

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
  const undo = useCallback(() => editorRef.current?.undo(), []);
  const redo = useCallback(() => editorRef.current?.redo(), []);
  const getPosition = useCallback(() => editorRef.current?.now() ?? 0, []);
  const getPattern = useCallback(() => editorRef.current?.getPattern(), []);
  const openSettings = useCallback(() => setSettingsOpen(true), []);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);

  const { recording, toggle: toggleRecording, isRecording } = useRecorder(log);

  useEffect(() => {
    if (playing) void reportUsage("pattern_played");
  }, [playing]);
  useEffect(() => {
    if (recording) void reportUsage("recording_started");
  }, [recording]);

  useEffect(() => {
    // A development build would be offered the released version over itself
    if (!import.meta.env.DEV) checkForUpdate({ quiet: true });
  }, []);
  const { saveAllBeforeClosing } = workspace;
  const startUpdate = useCallback(
    () =>
      installUpdate(async () => {
        if (isRecording()) {
          log("Stop the recording before installing the update", "error");
          return false;
        }
        return saveAllBeforeClosing("Installing the update closes the app.");
      }),
    [log, isRecording, saveAllBeforeClosing]
  );

  // Commands from the `strudel` command-line tool
  const logsRef = useRef(logs);
  logsRef.current = logs;
  useControl({
    ...assistant.controls,
    stop: () => {
      stop();
      return {};
    },
    logs: (args) => {
      const count = typeof args.count === "number" ? args.count : 30;
      const recent = count > 0 ? logsRef.current.slice(-count) : [];
      return { lines: recent.map((entry) => (entry.type === "info" ? entry.message : `[${entry.type}] ${entry.message}`)) };
    },
    sounds: (args) => ({ sounds: listSounds(typeof args.filter === "string" ? args.filter : "") }),
  });

  useTitleBar();
  const menuActions: MenuActions = {
    newFile: workspace.newFile,
    openFile: workspace.openFile,
    importFiles: workspace.importFiles,
    openFolder: workspace.openFolder,
    openPath: workspace.openPath,
    renameFile: setRenaming,
    duplicateFile: workspace.duplicateFile,
    deleteFile: workspace.deleteFile,
    refresh: workspace.refresh,
    save: workspace.save,
    saveAs: workspace.saveAs,
    undo,
    redo,
    play,
    stop,
    toggleRecording,
    toggleSidebar,
    togglePanel: toggleConsole,
    toggleSheetMusic,
    toggleFiles,
    toggleSounds,
    toggleAgent,
    closeTab: workspace.closeActive,
    askAboutSelection,
    patternActionsAt: (point) => editorRef.current?.patternActionsAt(point) ?? { visuals: [], effects: [], slider: null },
    applyPatternAction: (action) => editorRef.current?.applyPatternAction(action),
    openSettings,
  };
  const menus = useMenus(menuActions, { assistant: assistantEnabled });

  // Ctrl+S is handled here because the editor has no save command. The other
  // shortcuts belong to the system's menu bar where there is one, so they are
  // only bound here where the app draws its own.
  const shortcuts = useRef<Record<string, (() => void) | undefined>>({});
  shortcuts.current = {
    s: isTauri ? workspace.save : undefined,
    ...(systemMenuBar
      ? {}
      : {
          n: workspace.newFile,
          w: workspace.closeActive,
          o: workspace.openFile,
          "shift+o": workspace.openFolder,
          "shift+s": workspace.saveAs,
          ",": openSettings,
          "shift+r": toggleRecording,
          b: toggleSidebar,
          j: toggleConsole,
          "shift+m": toggleSheetMusic,
          "shift+e": toggleFiles,
          "shift+u": toggleSounds,
          "shift+a": assistantEnabled ? toggleAgent : undefined,
          l: assistantEnabled ? askAboutSelection : undefined,
          q: isTauri ? closeWindow : undefined,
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

  return (
    <div className="grid h-full grid-cols-[minmax(0,1fr)] grid-rows-[46px_minmax(0,1fr)_26px]">
      <TopBar
        playing={playing}
        recording={recording}
        bpm={bpm}
        sidebarOpen={sidebarOpen}
        canUndo={history.canUndo}
        canRedo={history.canRedo}
        getPosition={getPosition}
        onPlay={play}
        onStop={stop}
        onUndo={undo}
        onRedo={redo}
        onToggleRecording={toggleRecording}
        onBpmChange={(next) => editorRef.current?.setCps(next / 60 / 4)}
        onToggleSidebar={toggleSidebar}
        menus={systemMenuBar ? undefined : menus.main}
      />
      <div
        className="flex min-h-0 afterhours:px-1.5"
        style={
          {
            "--sidebar-width": `${sidebarSize.size}px`,
            "--console-height": `${consoleSize.size}px`,
            "--sheet-music-height": `${sheetMusicSize.size}px`,
          } as CSSProperties
        }
      >
        <main className="flex min-w-0 flex-1 flex-col afterhours:overflow-hidden afterhours:rounded-lg afterhours:border afterhours:border-hairline afterhours:bg-panel">
          <TabBar
            documents={workspace.documents}
            activeId={workspace.activeDocument.id}
            onActivate={workspace.activate}
            onClose={workspace.closeDocument}
            onNew={workspace.newFile}
          />
          <div className="min-h-0 flex-1">
            <Editor
              ref={editorRef}
              initialDocument={initialDocument}
              onCodeChange={workspace.edit}
              onHistoryChange={setHistory}
              onPlayingChange={setPlaying}
              onPlayedCodeChange={setPlayedCode}
              onEvalError={setEvalError}
              onAskAboutSelection={assistantEnabled ? askAboutSelection : undefined}
            />
          </div>
          {/* The assistant hears about its own errors, and usually fixes them before anyone could click */}
          {assistant.activeError !== null && evalError !== hiddenError && !assistant.working && (
            <ErrorBar
              message={assistant.activeError}
              onFix={isTauri && assistantEnabled ? () => fixError(assistant.activeError!) : undefined}
              onDismiss={() => setHiddenError(evalError)}
            />
          )}
          <UsageBar />
          {sheetMusicOpen && (
            <>
              {sheetMusicSize.handle}
              <SheetMusic
                playing={playing}
                getPattern={getPattern}
                getPosition={getPosition}
                onClose={toggleSheetMusic}
              />
            </>
          )}
          {consoleOpen && (
            <>
              {consoleSize.handle}
              <Console logs={logs} onClear={() => setLogs([])} onClose={toggleConsole} />
            </>
          )}
        </main>
        {sidebarOpen && sidebarSize.handle}
        <Sidebar open={sidebarOpen} tabs={sidebarTabs} tab={sidebarTab} onTabChange={showSidebarTab}>
          {(actions) => (
            <>
              <FileTree
                active={sidebarTab === "files"}
                actions={actions}
                root={workspace.root}
                entries={workspace.entries}
                expanded={workspace.expanded}
                currentPath={workspace.activeDocument.path}
                onOpenFolder={workspace.openFolder}
                onNewFile={workspace.newFile}
                onRefresh={workspace.refresh}
                onToggleDir={workspace.toggleDir}
                onOpenPath={workspace.openPath}
                renaming={renaming}
                onRenamingChange={setRenaming}
                onRename={workspace.renameFile}
                onDelete={workspace.deleteFile}
              />
              <SoundsPanel
                active={sidebarOpen && sidebarTab === "sounds"}
                onInsert={(sound, n) => {
                  editorRef.current?.insertSound(sound, n);
                  void reportUsage("sound_inserted");
                }}
                onOpenSettings={openSettings}
              />
              {assistantEnabled && (
                <AssistantEditorContext value={assistant}>
                  <AgentPanel
                    ref={agentRef}
                    editor={assistant}
                    getSelection={getSelection}
                    open={sidebarOpen && sidebarTab === "assistant"}
                    actions={actions}
                    folder={workspace.root}
                    checkFiles={workspace.checkOpenFiles}
                    onTurnEnd={() => {
                      workspace.refresh();
                      workspace.checkOpenFiles();
                    }}
                  />
                </AssistantEditorContext>
              )}
            </>
          )}
        </Sidebar>
      </div>
      <StatusBar
        latest={logs[logs.length - 1]}
        consoleOpen={consoleOpen}
        sheetMusicOpen={sheetMusicOpen}
        folder={workspace.root}
        onToggleConsole={toggleConsole}
        onToggleSheetMusic={toggleSheetMusic}
        onInstallUpdate={startUpdate}
      />
      <SettingsDialog
        open={settingsOpen}
        onClose={closeSettings}
        onEditorSettingsChange={(settings) => editorRef.current?.updateSettings(settings)}
        onInstallUpdate={startUpdate}
        log={log}
      />
      <ContextMenu entriesFor={menus.contextMenu} />
      <ConfirmDialog />
      <UnsavedDialog
        names={workspace.documents.filter(isDirty).map(({ name }) => name)}
        onSaveAll={workspace.saveAll}
        onDiscard={workspace.forgetUnsaved}
      />
    </div>
  );
}
