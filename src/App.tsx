import { useState, useCallback, useRef } from "react";
import { useStrudel } from "./hooks/useStrudel";
import { usePatterns } from "./hooks/usePatterns";
import { useMenus } from "./hooks/useMenus";
import { Editor, EditorHandle } from "./components/Editor";
import { Transport } from "./components/Transport";
import { Visualizer } from "./components/Visualizer";
import { Console, LogEntry } from "./components/Console";
import { Sidebar } from "./components/Sidebar";

const DEFAULT_CODE = `// Welcome to Strudel Desktop
// Press Ctrl+Enter to play, Ctrl+. to stop

stack(
  s("bd ~ bd ~, ~ sd ~ sd").bank("RolandTR808"),
  s("hh*8").gain(0.4),
  note("<c2 eb2 g1 bb1>(3,8)").s("sawtooth").lpf(800).gain(0.6)
)`;

export default function App() {
  const editorRef = useRef<EditorHandle>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [code, setCode] = useState(DEFAULT_CODE);

  const addLog = useCallback((type: LogEntry["type"], message: string) => {
    setLogs((prev) => [
      ...prev,
      { id: Date.now() + Math.random(), type, message, timestamp: new Date() },
    ]);
  }, []);

  const strudel = useStrudel({
    onError: (err) => addLog("error", err),
    onLog: (msg) => addLog("info", msg),
    onEvalSuccess: () => addLog("success", "Pattern evaluated successfully"),
  });

  const patterns = usePatterns();

  const handleEvaluate = useCallback(
    async (evalCode: string) => {
      setCode(evalCode);
      await strudel.evaluate(evalCode);
    },
    [strudel]
  );

  const handleStop = useCallback(() => {
    strudel.hush();
  }, [strudel]);

  const handleLoadPattern = useCallback(
    async (path: string) => {
      const content = await patterns.openFile(path);
      if (content !== null) {
        setCode(content);
        editorRef.current?.setCode(content);
        addLog("info", `Loaded: ${path.split(/[\\/]/).pop()}`);
      }
    },
    [patterns, addLog]
  );

  const handleOpen = useCallback(async () => {
    const content = await patterns.openFile();
    if (content !== null) {
      setCode(content);
      editorRef.current?.setCode(content);
      addLog("info", "Opened pattern");
    }
  }, [patterns, addLog]);

  const handleNew = useCallback(() => {
    setCode(DEFAULT_CODE);
    editorRef.current?.setCode(DEFAULT_CODE);
    patterns.newFile();
  }, [patterns]);

  const handleSave = useCallback(async () => {
    const currentCode = editorRef.current?.getCode() ?? code;
    await patterns.saveFile(currentCode);
    addLog("info", `Saved: ${patterns.currentFile ?? "pattern"}`);
  }, [patterns, code, addLog]);

  const handleSaveAs = useCallback(async () => {
    const currentCode = editorRef.current?.getCode() ?? code;
    await patterns.saveAs(currentCode);
    if (patterns.currentFile) {
      addLog("info", `Saved as: ${patterns.currentFile}`);
    }
  }, [patterns, code, addLog]);

  useMenus({
    newPattern: handleNew,
    openFile: handleOpen,
    openPattern: handleLoadPattern,
    refreshPatterns: patterns.loadPatternList,
    save: handleSave,
    saveAs: handleSaveAs,
    play: () => handleEvaluate(editorRef.current?.getCode() ?? code),
    stop: handleStop,
    toggleSidebar: () => setSidebarOpen((s) => !s),
  });

  return (
    <div className="app-layout" data-sidebar={sidebarOpen ? "open" : "closed"}>
      <Sidebar
        open={sidebarOpen}
        onToggle={() => setSidebarOpen((s) => !s)}
        files={patterns.files}
        currentFile={patterns.currentFile}
        onLoadPattern={handleLoadPattern}
        onNewPattern={handleNew}
      />
      <div className="main-area">
        <Transport
          isPlaying={strudel.isPlaying}
          bpm={strudel.cps * 60 * 4}
          currentCycle={strudel.currentCycle}
          onPlay={() => handleEvaluate(editorRef.current?.getCode() ?? code)}
          onStop={handleStop}
          onBpmChange={(bpm) => strudel.setCps(bpm / 60 / 4)}
          onSave={handleSave}
          onSaveAs={handleSaveAs}
          currentFile={patterns.currentFile}
        />
        <div className="content-area">
          <div className="editor-pane">
            <Editor
              ref={editorRef}
              initialCode={code}
              onEvaluate={handleEvaluate}
              onStop={handleStop}
              activeHaps={strudel.activeHaps}
            />
          </div>
          <div className="right-pane">
            <div className="visualizer-pane">
              <Visualizer
                analyserNode={strudel.analyserNode}
                activeHaps={strudel.activeHaps}
                isPlaying={strudel.isPlaying}
                cps={strudel.cps}
              />
            </div>
            <div className="console-pane">
              <Console logs={logs} onClear={() => setLogs([])} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
