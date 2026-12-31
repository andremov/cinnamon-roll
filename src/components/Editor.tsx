import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { StrudelMirror, codemirrorSettings } from "@strudel/codemirror";
import { transpiler } from "@strudel/transpiler";
import { getAudioContext, webaudioOutput } from "@strudel/webaudio";
import { initAudio, prebake } from "../strudel/setup";

export interface EditorHandle {
  getCode(): string;
  setCode(code: string): void;
  evaluate(): void;
  /** Evaluates and resolves with the error message, or null if the code ran */
  evaluateChecked(): Promise<string | null>;
  stop(): void;
  /** Cycles per second of the running scheduler */
  getCps(): number;
  setCps(cps: number): void;
  /** Current position in cycles */
  now(): number;
  /** Changes editor settings such as the theme or font size, and remembers them */
  updateSettings(settings: Record<string, unknown>): void;
}

interface EditorProps {
  initialCode: string;
  onCodeChange: (code: string) => void;
  onPlayingChange: (playing: boolean) => void;
}

const DEFAULTS_KEY = "strudel-desktop.editorDefaults";

// Strudel's editor keeps its settings in localStorage. Seed them once with
// values that suit this app; after that the user's choices win.
function seedEditorSettings() {
  if (localStorage.getItem(DEFAULTS_KEY)) return;
  codemirrorSettings.set({
    ...codemirrorSettings.get(),
    fontFamily: '"JetBrains Mono", "Cascadia Code", monospace',
    fontSize: 15,
    isAutoCompletionEnabled: true,
    isTooltipEnabled: true,
    isLineWrappingEnabled: true,
  });
  localStorage.setItem(DEFAULTS_KEY, "1");
}

// Wraps Strudel's own editor, which handles evaluation, scheduling, note
// highlighting and inline visuals such as ._punchcard() and sliders.
export const Editor = forwardRef<EditorHandle, EditorProps>(function Editor(props, ref) {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const mirrorRef = useRef<any>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  useEffect(() => {
    const root = rootRef.current!;
    const canvas = canvasRef.current!;

    // Full-pane visuals such as .pianoroll() draw on this canvas behind the code
    const fitCanvas = () => {
      const rect = canvas.getBoundingClientRect();
      canvas.width = rect.width * window.devicePixelRatio;
      canvas.height = rect.height * window.devicePixelRatio;
    };
    const observer = new ResizeObserver(fitCanvas);
    observer.observe(canvas);
    fitCanvas();

    seedEditorSettings();
    const mirror = new StrudelMirror({
      root,
      initialCode: propsRef.current.initialCode,
      transpiler,
      onSchedule: webaudioOutput,
      getTime: () => getAudioContext().currentTime,
      drawTime: [-2, 2],
      drawContext: canvas.getContext("2d"),
      bgFill: false,
      solo: false,
      prebake,
      beforeEval: initAudio,
      onToggle: (started: boolean) => propsRef.current.onPlayingChange(started),
      onUpdateState: () => {
        // Fires on every edit; the constructor also fires it before `mirror` exists
        if (mirrorRef.current) propsRef.current.onCodeChange(mirrorRef.current.code);
      },
    });
    mirrorRef.current = mirror;

    return () => {
      observer.disconnect();
      mirror.stop();
      mirror.clear();
      mirror.editor.destroy();
      mirrorRef.current = null;
    };
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      getCode: () => mirrorRef.current?.code ?? "",
      setCode: (code) => mirrorRef.current?.setCode(code),
      evaluate: () => mirrorRef.current?.evaluate(),
      evaluateChecked: async () => {
        const mirror = mirrorRef.current;
        if (!mirror) return "The editor is not ready";
        await mirror.evaluate();
        const error = mirror.repl.state.evalError;
        return error ? String(error.message ?? error) : null;
      },
      stop: () => mirrorRef.current?.stop(),
      getCps: () => mirrorRef.current?.repl.scheduler.cps ?? 0.5,
      setCps: (cps) => mirrorRef.current?.repl.setCps(cps),
      now: () => mirrorRef.current?.repl.scheduler.now() ?? 0,
      updateSettings: (settings) => mirrorRef.current?.updateSettings({ ...codemirrorSettings.get(), ...settings }),
    }),
    []
  );

  return (
    <div className="editor">
      <canvas ref={canvasRef} id="test-canvas" className="editor-canvas" />
      <div ref={rootRef} className="editor-code" />
    </div>
  );
});
