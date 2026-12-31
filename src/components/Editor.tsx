import {
  useRef,
  useEffect,
  useImperativeHandle,
  forwardRef,
  type Ref,
} from "react";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, highlightActiveLine, drawSelection } from "@codemirror/view";
import { javascript } from "@codemirror/lang-javascript";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { bracketMatching, foldGutter } from "@codemirror/language";
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import {
  strudelHighlighting,
  highlightEffect,
  clearHighlights,
  extractLocations,
} from "../strudel/highlighting";

export interface EditorHandle {
  getCode(): string;
  setCode(code: string): void;
}

interface EditorProps {
  initialCode: string;
  onEvaluate: (code: string) => void;
  onStop: () => void;
  activeHaps: Array<{
    hap: {
      context?: {
        locations?: Array<{
          start: number | { offset: number };
          end: number | { offset: number };
        }>;
      };
    };
    timestamp: number;
  }>;
}

// Custom dark theme matching design tokens
const strudelTheme = EditorView.theme(
  {
    "&": {
      backgroundColor: "#0a0a0f",
      color: "#e8e8f0",
      fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
      fontSize: "14px",
      height: "100%",
    },
    ".cm-content": {
      caretColor: "#00e5cc",
      lineHeight: "1.6",
      padding: "12px 0",
    },
    ".cm-cursor, .cm-dropCursor": {
      borderLeftColor: "#00e5cc",
      borderLeftWidth: "2px",
    },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground": {
      backgroundColor: "rgba(0, 229, 204, 0.15) !important",
    },
    ".cm-activeLine": {
      backgroundColor: "rgba(255, 255, 255, 0.03)",
    },
    ".cm-gutters": {
      backgroundColor: "#0e0e14",
      color: "#555566",
      border: "none",
      borderRight: "1px solid #1e1e2e",
    },
    ".cm-activeLineGutter": {
      backgroundColor: "rgba(255, 255, 255, 0.05)",
      color: "#8888a0",
    },
    ".cm-lineNumbers .cm-gutterElement": {
      padding: "0 8px 0 12px",
      minWidth: "40px",
      fontFamily: "'JetBrains Mono', monospace",
      fontSize: "12px",
    },
    ".cm-foldGutter": {
      width: "12px",
    },
    ".cm-matchingBracket": {
      backgroundColor: "rgba(0, 229, 204, 0.2)",
      color: "#00e5cc !important",
      borderBottom: "1px solid #00e5cc",
    },
    ".cm-scroller": {
      overflow: "auto",
    },
    // Syntax colors
    ".cm-keyword": { color: "#c792ea" },
    ".cm-string": { color: "#c3e88d" },
    ".cm-number": { color: "#f78c6c" },
    ".cm-comment": { color: "#555566", fontStyle: "italic" },
    ".cm-variableName": { color: "#82aaff" },
    ".cm-propertyName": { color: "#00e5cc" },
    ".cm-operator": { color: "#89ddff" },
    ".cm-punctuation": { color: "#89ddff" },
    ".cm-function": { color: "#82aaff" },
    ".cm-typeName": { color: "#ffcb6b" },
    ".cm-bool": { color: "#ff5370" },
  },
  { dark: true }
);

export const Editor = forwardRef(function Editor(
  props: EditorProps,
  ref: Ref<EditorHandle>
) {
  const { initialCode, onEvaluate, onStop, activeHaps } = props;
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onEvaluateRef = useRef(onEvaluate);
  const onStopRef = useRef(onStop);

  onEvaluateRef.current = onEvaluate;
  onStopRef.current = onStop;

  useImperativeHandle(ref, () => ({
    getCode() {
      return viewRef.current?.state.doc.toString() ?? "";
    },
    setCode(code: string) {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: code },
      });
    },
  }));

  // Create editor on mount
  useEffect(() => {
    if (!containerRef.current) return;

    const state = EditorState.create({
      doc: initialCode,
      extensions: [
        lineNumbers(),
        highlightActiveLine(),
        drawSelection(),
        bracketMatching(),
        closeBrackets(),
        foldGutter(),
        history(),
        javascript(),
        strudelTheme,
        strudelHighlighting(),
        keymap.of([
          {
            key: "Ctrl-Enter",
            mac: "Cmd-Enter",
            run: (view) => {
              onEvaluateRef.current(view.state.doc.toString());
              return true;
            },
          },
          {
            key: "Ctrl-.",
            mac: "Cmd-.",
            run: () => {
              onStopRef.current();
              return true;
            },
          },
          ...closeBracketsKeymap,
          ...historyKeymap,
          ...defaultKeymap,
        ]),
      ],
    });

    const view = new EditorView({
      state,
      parent: containerRef.current,
    });

    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Update highlights from active haps
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;

    if (activeHaps.length === 0) {
      view.dispatch({ effects: clearHighlights.of(null) });
      return;
    }

    // Only use recent haps for highlighting (last 200ms)
    const now = performance.now();
    const recentHaps = activeHaps.filter((h) => now - h.timestamp < 200);
    const docLength = view.state.doc.length;
    const ranges = extractLocations(
      recentHaps.map((h) => h.hap),
      docLength
    );

    view.dispatch({ effects: highlightEffect.of(ranges) });
  }, [activeHaps]);

  return <div ref={containerRef} className="editor-container" />;
});
