import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { Transaction, type EditorState } from "@codemirror/state";
import {
  StrudelMirror,
  codemirrorSettings,
  updateMiniLocations,
  updateSliderWidgets,
  updateWidgets,
} from "@strudel/codemirror";
import { transpiler } from "@strudel/transpiler";
import { getAudioContext, webaudioOutput } from "@strudel/webaudio";
import { initAudio, prebake } from "../strudel/setup";

/** A piece of the code, and the lines it spans, counted from 1 */
export interface EditorSelection {
  text: string;
  fromLine: number;
  toLine: number;
}

export interface EditorHandle {
  getCode(): string;
  /** The selected code, or the line the cursor is on if nothing is selected. Null if that is blank. */
  getSelection(): EditorSelection | null;
  setCode(code: string): void;
  /**
   * Switches the editor to another open document. Each document keeps its own
   * undo history and cursor; `code` is used when the editor has not shown the
   * document before, or when its text changed while it was away.
   */
  showDocument(id: string, code: string): void;
  /** Forgets what the editor kept for a document that has been closed */
  closeDocument(id: string): void;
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
  /** The document the editor starts on */
  initialDocument: { id: string; code: string };
  onCodeChange: (code: string) => void;
  onPlayingChange: (playing: boolean) => void;
}

const DEFAULTS_KEY = "strudel-desktop.editorDefaults";
/** Strudel waits 100ms after a settings change before it redraws highlights */
const SETTINGS_SETTLE_MS = 150;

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
  /** Editor state of each open document that is not showing */
  const statesRef = useRef(new Map<string, EditorState>());
  /** A state with no history, which the state for a new document is made from */
  const blankStateRef = useRef<EditorState | null>(null);
  /**
   * Counts changes to the editor settings. A kept state remembers the settings
   * from when it was last on show, so it is brought up to date if they changed.
   */
  const settingsVersionRef = useRef(0);
  const stateVersionsRef = useRef(new Map<string, number>());
  const currentIdRef = useRef(props.initialDocument.id);
  /** The document whose code is playing, which is the one highlights belong to */
  const evaluatedIdRef = useRef<string | null>(null);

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
      initialCode: propsRef.current.initialDocument.code,
      transpiler,
      onSchedule: webaudioOutput,
      getTime: () => getAudioContext().currentTime,
      drawTime: [-2, 2],
      drawContext: canvas.getContext("2d"),
      bgFill: false,
      solo: false,
      prebake,
      beforeEval: initAudio,
      afterEval: () => {
        evaluatedIdRef.current = currentIdRef.current;
      },
      onToggle: (started: boolean) => propsRef.current.onPlayingChange(started),
      onUpdateState: () => {
        // Fires on every edit; the constructor also fires it before `mirror` exists
        if (mirrorRef.current) propsRef.current.onCodeChange(mirrorRef.current.code);
      },
    });
    mirrorRef.current = mirror;
    blankStateRef.current = mirror.editor.state;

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
      getSelection: () => {
        const state: EditorState | undefined = mirrorRef.current?.editor.state;
        if (!state) return null;
        const { from, to, empty } = state.selection.main;
        const first = state.doc.lineAt(from);
        // A selection that stops at the start of a line does not take in that line
        const last = state.doc.lineAt(empty ? to : to - 1);
        const text = empty ? first.text : state.sliceDoc(from, to);
        return text.trim() ? { text, fromLine: first.number, toLine: last.number } : null;
      },
      showDocument: (id, code) => {
        const mirror = mirrorRef.current;
        const blank = blankStateRef.current;
        if (!mirror || !blank) return;
        const view = mirror.editor;
        const states = statesRef.current;
        const versions = stateVersionsRef.current;
        const current = settingsVersionRef.current;
        if (id !== currentIdRef.current) {
          states.set(currentIdRef.current, view.state);
          versions.set(currentIdRef.current, current);
        }
        let state: EditorState | undefined = id === currentIdRef.current ? view.state : states.get(id);
        let version = id === currentIdRef.current ? current : versions.get(id);
        if (!state || state.doc.toString() !== code) {
          state = blank.update({
            changes: { from: 0, to: blank.doc.length, insert: code },
            annotations: Transaction.addToHistory.of(false),
          }).state;
          version = 0;
        }
        states.delete(id);
        versions.delete(id);
        currentIdRef.current = id;
        if (state !== view.state) {
          view.setState(state);
          // Swapping the state skips the change listener that keeps these current
          mirror.code = code;
          mirror.repl.setCode?.(code);
        }
        // Highlights and inline visuals follow the playing pattern. A document
        // that is not the one playing must not show them.
        const clearPlaybackMarks = () => {
          if (currentIdRef.current !== id || evaluatedIdRef.current === id) return;
          updateMiniLocations(view, []);
          updateWidgets(view, []);
          updateSliderWidgets(view, []);
        };
        clearPlaybackMarks();
        if (version !== current) {
          mirror.updateSettings(codemirrorSettings.get());
          // Strudel puts the highlights back a moment after settings are applied
          setTimeout(clearPlaybackMarks, SETTINGS_SETTLE_MS);
        }
        view.focus();
      },
      closeDocument: (id) => {
        statesRef.current.delete(id);
        stateVersionsRef.current.delete(id);
        if (evaluatedIdRef.current === id) evaluatedIdRef.current = null;
      },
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
      updateSettings: (settings) => {
        settingsVersionRef.current++;
        mirrorRef.current?.updateSettings({ ...codemirrorSettings.get(), ...settings });
      },
    }),
    []
  );

  return (
    // Strudel's editor theme sets --background
    <div data-pane="editor" className="relative h-full bg-[color:var(--background,var(--color-background))]">
      <canvas ref={canvasRef} id="test-canvas" className="pointer-events-none absolute inset-0 size-full" />
      <div ref={rootRef} className="absolute inset-0 overflow-auto" />
    </div>
  );
});
