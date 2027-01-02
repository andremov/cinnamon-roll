import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { indentLess, insertTab, redo, redoDepth, undo, undoDepth } from "@codemirror/commands";
import { EditorState, StateEffect, Transaction } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import {
  BlockWidget,
  StrudelMirror,
  codemirrorSettings,
  updateMiniLocations,
  updateSliderWidgets,
  updateWidgets,
} from "@strudel/codemirror";
import { getWidgetID, transpiler } from "@strudel/transpiler";
import { getAudioContext, webaudioOutput } from "@strudel/webaudio";
import { MessageSquareText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { insertSound } from "@/lib/insertSound";
import { createLiveUpdate } from "@/lib/liveUpdate";
import { patternActionsAt, type PatternAction, type PatternActions } from "@/lib/patternActions";
import { reloadEdit } from "@/lib/reloadEdit";
import { watchSelection, type SelectionAnchor } from "@/lib/selectionWatcher";
import { installCodeTooltips } from "../strudel/functionDocs";
import { initAudio, prebake } from "../strudel/setup";
import type { SoundCode } from "../strudel/sounds";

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
  /** Replaces the code of an open document, which need not be the one on show */
  setCode(id: string, code: string): void;
  /**
   * Gives an open document newer code from its file. Only the part that differs
   * is replaced, so the cursor and the highlights of a playing pattern stay
   * where they were, and undo brings the previous code back.
   */
  reloadDocument(id: string, code: string): void;
  /** Puts code over the selection, or below the cursor's line if nothing is selected */
  insert(code: string): void;
  /** Puts a sound at the cursor: only its name inside a string, and the code that plays it elsewhere */
  insertSound(sound: SoundCode, n: number): void;
  /** What can be added to the pattern at a point in the window */
  patternActionsAt(point: { x: number; y: number }): PatternActions;
  /** Carries out one of those, unless the code has changed since */
  applyPatternAction(action: PatternAction): void;
  /**
   * Switches the editor to another open document. Each document keeps its own
   * undo history and cursor; `code` is used when the editor has not shown the
   * document before, or when its text changed while it was away.
   */
  showDocument(id: string, code: string): void;
  /** Forgets what the editor kept for a document that has been closed */
  closeDocument(id: string): void;
  /** Takes back the last edit to the document on show */
  undo(): void;
  redo(): void;
  evaluate(): void;
  /**
   * Plays code and resolves with the error message, or null if it ran. `id` is
   * the document the code is in, if it is in one; the editor is left as it is.
   */
  play(code: string, id: string | null): Promise<string | null>;
  stop(): void;
  /** Cycles per second of the running scheduler */
  getCps(): number;
  setCps(cps: number): void;
  /** Current position in cycles */
  now(): number;
  /** The pattern that is playing, or that played last. Undefined before the first one. */
  getPattern(): object | undefined;
  /** Changes editor settings such as the theme or font size, and remembers them */
  updateSettings(settings: Record<string, unknown>): void;
}

/** Whether the document on show has edits to take back, or to put back */
export interface EditHistory {
  canUndo: boolean;
  canRedo: boolean;
}

/** Code that could not be run, and the document it is in, if any */
export interface EvalError {
  documentId: string | null;
  message: string;
}

interface EditorProps {
  /** The document the editor starts on */
  initialDocument: { id: string; code: string };
  onCodeChange: (code: string) => void;
  onHistoryChange: (history: EditHistory) => void;
  onPlayingChange: (playing: boolean) => void;
  /** Other code is playing now */
  onPlayedCodeChange: (code: string) => void;
  /** The last code to be run had an error, or null once some has run without */
  onEvalError: (error: EvalError | null) => void;
  /** The button that appears over a finished selection was clicked. Without this there is no button. */
  onAskAboutSelection?: () => void;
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

// Strudel leaves Tab to the browser, which moves the focus out of the editor.
// Its own setting for this indents the whole line wherever the cursor is.
// Escape and then Tab still moves the focus, for those who use only a keyboard.
const tabKeys = [
  keymap.of([{ key: "Tab", run: insertTab, shift: indentLess }]),
  // As wide as one step of indentation, so that Shift+Tab takes off a whole tab
  EditorState.tabSize.of(2),
];

installCodeTooltips();

// Strudel says that all inline visuals are the same one. With two of them, the
// editor then draws one in the place of the other and loses the code between.
BlockWidget.prototype.eq = function (this: any, other: any) {
  return getWidgetID(this.widgetConfig) === getWidgetID(other.widgetConfig);
};

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Where the transpiler found notes to highlight, and the visuals and sliders to draw */
interface PlaybackMarks {
  miniLocations: unknown[];
  widgets: { type: string }[];
}

function showPlaybackMarks(view: any, { miniLocations, widgets }: PlaybackMarks) {
  updateMiniLocations(view, miniLocations);
  updateWidgets(view, widgets.filter((widget) => widget.type !== "slider"));
  updateSliderWidgets(view, widgets.filter((widget) => widget.type === "slider"));
}

/** Takes the highlights, inline visuals and sliders of the playing pattern out of the editor */
function clearPlaybackMarks(view: any) {
  showPlaybackMarks(view, { miniLocations: [], widgets: [] });
}

// Wraps Strudel's own editor, which handles evaluation, scheduling, note
// highlighting and inline visuals such as ._punchcard() and sliders.
export const Editor = forwardRef<EditorHandle, EditorProps>(function Editor(props, ref) {
  const paneRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const mirrorRef = useRef<any>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  /** Where the button over the selection is, or null while there is none */
  const [askAnchor, setAskAnchor] = useState<SelectionAnchor | null>(null);
  const selectionRef = useRef<ReturnType<typeof watchSelection> | null>(null);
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
  /** The document whose code is being evaluated */
  const evaluatingIdRef = useRef<string | null>(props.initialDocument.id);
  /** Code about to be run that is not what the editor shows, and the document it is in, if any */
  const unseenRunRef = useRef<{ code: string; id: string | null } | null>(null);
  /** Marks of a document that was run while another was on show, for when it is shown */
  const unseenMarksRef = useRef<(PlaybackMarks & { code: string; id: string | null }) | null>(null);
  const reportedErrorRef = useRef<unknown>(undefined);
  const playedCodeRef = useRef("");
  const historyRef = useRef<EditHistory>({ canUndo: false, canRedo: false });
  /** The code that the last pattern actions were worked out for */
  const actionsDocRef = useRef<EditorState["doc"] | null>(null);
  const liveUpdateRef = useRef<ReturnType<typeof createLiveUpdate> | null>(null);

  useEffect(() => {
    const root = rootRef.current!;
    const canvas = canvasRef.current!;

    // Full-pane visuals such as .pianoroll() draw on this canvas behind the code
    const fitCanvas = () => {
      const rect = canvas.getBoundingClientRect();
      canvas.width = rect.width * window.devicePixelRatio;
      canvas.height = rect.height * window.devicePixelRatio;
      selectionRef.current?.refresh();
    };
    const observer = new ResizeObserver(fitCanvas);
    observer.observe(canvas);
    fitCanvas();

    seedEditorSettings();
    const mirror = new StrudelMirror({
      root,
      initialCode: propsRef.current.initialDocument.code,
      transpiler: (code: string, options: unknown) => {
        const unseen = unseenRunRef.current;
        unseenRunRef.current = null;
        unseenMarksRef.current = null;
        const result = transpiler(code, options);
        if (unseen?.code !== code) return result;
        // Its marks point at places in code that the editor is not showing
        unseenMarksRef.current = { ...unseen, miniLocations: result.miniLocations, widgets: result.widgets };
        return { ...result, miniLocations: [], widgets: [] };
      },
      onSchedule: webaudioOutput,
      getTime: () => getAudioContext().currentTime,
      drawTime: [-2, 2],
      drawContext: canvas.getContext("2d"),
      bgFill: false,
      solo: false,
      prebake,
      beforeEval: ({ code }: { code: string }) => {
        const unseen = unseenRunRef.current;
        evaluatingIdRef.current = unseen?.code === code ? unseen.id : currentIdRef.current;
        liveUpdateRef.current?.noteRun(code);
        return initAudio();
      },
      afterEval: () => {
        evaluatedIdRef.current = evaluatingIdRef.current;
        // Another tab was opened while the code was being evaluated
        if (evaluatedIdRef.current !== currentIdRef.current) clearPlaybackMarks(mirrorRef.current.editor);
      },
      onToggle: (started: boolean) => propsRef.current.onPlayingChange(started),
      onUpdateState: (state: { evalError?: unknown; activeCode: string }) => {
        // Fires on every edit; the constructor also fires it before `mirror` exists
        if (!mirrorRef.current) return;
        propsRef.current.onCodeChange(mirrorRef.current.code);
        const editorState: EditorState = mirrorRef.current.editor.state;
        const history = { canUndo: undoDepth(editorState) > 0, canRedo: redoDepth(editorState) > 0 };
        if (history.canUndo !== historyRef.current.canUndo || history.canRedo !== historyRef.current.canRedo) {
          historyRef.current = history;
          propsRef.current.onHistoryChange(history);
        }
        const { evalError, activeCode } = state;
        if (evalError !== reportedErrorRef.current) {
          reportedErrorRef.current = evalError;
          propsRef.current.onEvalError(
            evalError ? { documentId: evaluatingIdRef.current, message: errorText(evalError) } : null
          );
        }
        if (activeCode !== playedCodeRef.current) {
          playedCodeRef.current = activeCode;
          propsRef.current.onPlayedCodeChange(activeCode);
        }
        liveUpdateRef.current?.schedule();
      },
    });
    mirrorRef.current = mirror;
    liveUpdateRef.current = createLiveUpdate({
      root,
      getChangedCode: () => {
        const { scheduler, state } = mirror.repl;
        if (!scheduler.started || evaluatedIdRef.current !== currentIdRef.current) return null;
        return mirror.code === state.activeCode ? null : mirror.code;
      },
      parse: (code) => transpiler(code, { id: mirror.id }),
      // Not mirror.evaluate(), which flashes the code. `false` keeps a pattern
      // that was stopped in the meantime from starting again.
      run: (code) => mirror.repl.evaluate(code, false),
    });
    // Both before the blank state is kept, so that every document has them
    mirror.editor.dispatch({ effects: StateEffect.appendConfig.of(tabKeys) });
    selectionRef.current = watchSelection(mirror.editor, paneRef.current!, setAskAnchor);
    blankStateRef.current = mirror.editor.state;

    return () => {
      observer.disconnect();
      selectionRef.current?.destroy();
      selectionRef.current = null;
      liveUpdateRef.current?.destroy();
      liveUpdateRef.current = null;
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
      setCode: (id, code) => {
        if (id === currentIdRef.current) return mirrorRef.current?.setCode(code);
        const state = statesRef.current.get(id);
        // One that has not been on show yet gets its code when it is
        if (!state) return;
        statesRef.current.set(id, state.update({ changes: { from: 0, to: state.doc.length, insert: code } }).state);
      },
      reloadDocument: (id, code) => {
        const view = mirrorRef.current?.editor;
        if (id === currentIdRef.current) return view?.dispatch(reloadEdit(view.state, code));
        const state = statesRef.current.get(id);
        if (state) statesRef.current.set(id, state.update(reloadEdit(state, code)).state);
      },
      insert: (code) => {
        const view = mirrorRef.current?.editor;
        if (!view) return;
        const { state } = view;
        let { from, to } = state.selection.main;
        let insert = code;
        if (from === to) {
          const line = state.doc.lineAt(to);
          if (line.text.trim()) {
            from = to = line.to;
            insert = `\n${code}`;
          } else {
            from = line.from;
            to = line.to;
          }
        }
        view.dispatch({
          changes: { from, to, insert },
          selection: { anchor: from + insert.length },
          scrollIntoView: true,
        });
        view.focus();
      },
      insertSound: (sound, n) => {
        const view = mirrorRef.current?.editor;
        if (!view) return;
        view.dispatch(insertSound(view.state, sound, n));
        view.focus();
      },
      patternActionsAt: (point) => {
        const view = mirrorRef.current?.editor;
        if (!view) return { visuals: [], effects: [], slider: null };
        actionsDocRef.current = view.state.doc;
        return patternActionsAt(view.state, view.posAtCoords(point, false));
      },
      applyPatternAction: ({ edit }) => {
        const view = mirrorRef.current?.editor;
        if (!view || view.state.doc !== actionsDocRef.current) return;
        view.dispatch(edit);
        view.focus();
      },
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
          // Swapping the state skips the change listeners that keep these current
          selectionRef.current?.refresh();
          mirror.code = code;
          mirror.repl.setCode?.(code);
        }
        // Highlights and inline visuals follow the playing pattern. A document
        // that is not the one playing must not show them.
        const clearMarks = () => {
          if (currentIdRef.current === id && evaluatedIdRef.current !== id) clearPlaybackMarks(view);
        };
        clearMarks();
        const unseen = unseenMarksRef.current;
        if (unseen && unseen.id === id && evaluatedIdRef.current === id && unseen.code === code) {
          unseenMarksRef.current = null;
          // Strudel puts these back itself when settings are applied
          mirror.miniLocations = unseen.miniLocations;
          mirror.widgets = unseen.widgets;
          showPlaybackMarks(view, unseen);
        }
        if (version !== current) {
          mirror.updateSettings(codemirrorSettings.get());
          // Strudel puts the highlights back a moment after settings are applied
          setTimeout(clearMarks, SETTINGS_SETTLE_MS);
        }
        view.focus();
      },
      closeDocument: (id) => {
        statesRef.current.delete(id);
        stateVersionsRef.current.delete(id);
        if (evaluatedIdRef.current === id) evaluatedIdRef.current = null;
      },
      undo: () => {
        const view = mirrorRef.current?.editor;
        if (!view) return;
        undo(view);
        view.focus();
      },
      redo: () => {
        const view = mirrorRef.current?.editor;
        if (!view) return;
        redo(view);
        view.focus();
      },
      evaluate: () => mirrorRef.current?.evaluate(),
      play: async (code, id) => {
        const mirror = mirrorRef.current;
        if (!mirror) return "The editor is not ready";
        if (!code.trim()) return "There is no code to play";
        if (id === currentIdRef.current && code === mirror.code) {
          await mirror.evaluate();
        } else {
          unseenRunRef.current = { code, id };
          await mirror.repl.evaluate(code);
        }
        const error = mirror.repl.state.evalError;
        return error ? errorText(error) : null;
      },
      stop: () => mirrorRef.current?.stop(),
      getCps: () => mirrorRef.current?.repl.scheduler.cps ?? 0.5,
      setCps: (cps) => mirrorRef.current?.repl.setCps(cps),
      now: () => mirrorRef.current?.repl.scheduler.now() ?? 0,
      getPattern: () => mirrorRef.current?.repl.scheduler.pattern,
      updateSettings: (settings) => {
        settingsVersionRef.current++;
        mirrorRef.current?.updateSettings({ ...codemirrorSettings.get(), ...settings });
      },
    }),
    []
  );

  return (
    // Strudel's editor theme sets --background
    <div ref={paneRef} data-pane="editor" className="relative h-full bg-[color:var(--background,var(--color-background))]">
      <canvas ref={canvasRef} id="test-canvas" className="pointer-events-none absolute inset-0 size-full" />
      <div ref={rootRef} className="absolute inset-0 overflow-auto" />
      {askAnchor && props.onAskAboutSelection && (
        <Button
          className="absolute z-10 animate-in shadow-md duration-150 fade-in-0 zoom-in-95"
          style={askAnchor}
          // Taking the focus would hide the button before the click lands
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            setAskAnchor(null);
            props.onAskAboutSelection?.();
          }}
        >
          <MessageSquareText className="size-3.5" />
          Ask about this
          <span className="text-faint">Ctrl+L</span>
        </Button>
      )}
    </div>
  );
});
