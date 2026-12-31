// The app's themes. Each one is a set of colours, fonts and corner sizes in
// src/styles/app.css under [data-theme], plus an editor theme of the same
// name so the code matches the window around it.
import { EditorView } from "@codemirror/view";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";
import { codemirrorSettings, settings as editorThemeSettings, themes as editorThemes } from "@strudel/codemirror";
import { isTauri, isWindows, setTitleBarTheme } from "./native";

/** The colours of the code in one theme */
interface EditorPalette {
  background: string;
  foreground: string;
  /** Line numbers and brackets */
  dim: string;
  comment: string;
  /** Function and method names */
  name: string;
  string: string;
  number: string;
  keyword: string;
  caret: string;
  selection: string;
  lineHighlight: string;
}

export interface AppTheme {
  id: string;
  name: string;
  note: string;
  scheme: "light" | "dark";
  /** The top bar's colour, which Windows paints behind its window buttons */
  bar: string;
  /** The accent, shown in the theme picker */
  accent: string;
  /** Has to name the same fonts as --font-mono in app.css */
  monoFont: string;
  editor: EditorPalette;
}

export const APP_THEMES: AppTheme[] = [
  {
    id: "faceplate",
    name: "Faceplate",
    note: "Light grey instrument panel",
    scheme: "light",
    bar: "#d8d8d2",
    accent: "#ff5a1f",
    monoFont: '"JetBrains Mono", "Cascadia Code", monospace',
    editor: {
      background: "#efefea",
      foreground: "#17171a",
      dim: "#77777a",
      comment: "#85857f",
      name: "#17171a",
      string: "#0b6b50",
      number: "#b8400f",
      keyword: "#b8400f",
      caret: "#ff5a1f",
      selection: "rgba(255, 90, 31, 0.28)",
      lineHighlight: "#17171a0d",
    },
  },
  {
    id: "tape-room",
    name: "Tape room",
    note: "Warm and dark, amber lamps",
    scheme: "dark",
    bar: "#29231d",
    accent: "#f2a93b",
    monoFont: '"IBM Plex Mono", "Cascadia Code", monospace',
    editor: {
      background: "#1f1b17",
      foreground: "#efe6d6",
      dim: "#85796a",
      comment: "#85796a",
      name: "#e6c48a",
      string: "#a9c28b",
      number: "#e8875c",
      keyword: "#d98f6a",
      caret: "#f2a93b",
      selection: "rgba(242, 169, 59, 0.26)",
      lineHighlight: "#efe6d60a",
    },
  },
  {
    id: "afterhours",
    name: "Afterhours",
    note: "Indigo, pink and yellow",
    scheme: "dark",
    bar: "#14102a",
    accent: "#ff5fa2",
    monoFont: '"Fira Code", "Cascadia Code", monospace',
    editor: {
      background: "#1c1738",
      foreground: "#f3eeff",
      dim: "#7f75b3",
      comment: "#7f75b3",
      name: "#7fd8ff",
      string: "#ffd84d",
      number: "#ff7fb5",
      keyword: "#c9a0ff",
      caret: "#ff5fa2",
      selection: "rgba(255, 95, 162, 0.3)",
      lineHighlight: "#f3eeff0a",
    },
  },
  {
    id: "daylight",
    name: "Daylight",
    note: "White page, one green",
    scheme: "light",
    bar: "#f1f4f2",
    accent: "#0c7a5c",
    monoFont: '"Spline Sans Mono", "Cascadia Code", monospace',
    editor: {
      background: "#ffffff",
      foreground: "#15201b",
      dim: "#7d8a84",
      comment: "#8a9790",
      name: "#2b4fc7",
      string: "#0a6b51",
      number: "#a8369a",
      keyword: "#a8369a",
      caret: "#0c7a5c",
      selection: "rgba(12, 122, 92, 0.2)",
      lineHighlight: "#15201b0a",
    },
  },
];

const THEME_KEY = "strudel-desktop.theme";
const DEFAULT_THEME = APP_THEMES[0];

const themeOf = (id: string | null): AppTheme => APP_THEMES.find((theme) => theme.id === id) ?? DEFAULT_THEME;

// Adds an editor theme for each app theme to Strudel's own list, under the
// app theme's id. This is the shape Strudel's built-in themes have.
function registerEditorThemes() {
  for (const { id, scheme, editor } of APP_THEMES) {
    const settings = {
      background: editor.background,
      // Behind lines of code where a visual is drawn under the text
      lineBackground: `${editor.background}99`,
      foreground: editor.foreground,
      muted: editor.dim,
      caret: editor.caret,
      selection: editor.selection,
      selectionMatch: editor.lineHighlight,
      lineHighlight: editor.lineHighlight,
      gutterBackground: "transparent",
      gutterForeground: editor.dim,
      light: scheme === "light",
    };
    const view = EditorView.theme(
      {
        "&": { color: settings.foreground, backgroundColor: settings.background },
        ".cm-gutters": { backgroundColor: settings.gutterBackground, color: settings.gutterForeground },
        ".cm-content": { caretColor: settings.caret },
        ".cm-cursor, .cm-dropCursor": { borderLeftColor: settings.caret },
        ".cm-activeLineGutter": { backgroundColor: settings.lineHighlight },
        ".cm-activeLine": { backgroundColor: settings.lineHighlight },
        "&.cm-focused .cm-selectionBackground, & .cm-line::selection, & .cm-selectionLayer .cm-selectionBackground, .cm-content ::selection":
          { background: `${settings.selection} !important` },
        "& .cm-selectionMatch": { backgroundColor: settings.selectionMatch },
      },
      { dark: scheme === "dark" }
    );
    const highlight = HighlightStyle.define([
      { tag: t.comment, color: editor.comment, fontStyle: "italic" },
      { tag: [t.string, t.special(t.string)], color: editor.string },
      { tag: [t.number, t.atom, t.bool], color: editor.number },
      { tag: [t.keyword, t.labelName], color: editor.keyword },
      { tag: [t.variableName, t.propertyName, t.attributeName, t.className, t.typeName], color: editor.name },
      { tag: [t.operator, t.punctuation, t.unit, t.meta], color: editor.foreground },
      { tag: t.bracket, color: editor.dim },
      { tag: t.invalid, color: editor.foreground },
    ]);
    editorThemes[id] = [view, syntaxHighlighting(highlight)];
    editorThemeSettings[id] = settings;
  }
}

export function getAppTheme(): AppTheme {
  return themeOf(localStorage.getItem(THEME_KEY));
}

/** The editor settings that go with an app theme */
export function editorSettingsFor(theme: AppTheme) {
  return { theme: theme.id, fontFamily: theme.monoFont };
}

function show(theme: AppTheme) {
  const root = document.documentElement;
  root.dataset.theme = theme.id;
  root.dataset.scheme = theme.scheme;
  if (isTauri && isWindows) {
    setTitleBarTheme(parseInt(theme.bar.slice(1), 16), theme.scheme === "dark").catch((err) =>
      console.error("Failed to colour the title bar:", err)
    );
  }
}

/** Switches the app to a theme and remembers it. The editor's theme is set separately. */
export function setAppTheme(theme: AppTheme) {
  localStorage.setItem(THEME_KEY, theme.id);
  show(theme);
}

/** Run once, before anything is drawn */
export function initAppTheme() {
  registerEditorThemes();
  const stored = localStorage.getItem(THEME_KEY);
  const theme = themeOf(stored);
  if (stored !== theme.id) {
    // The first run with themes: the editor takes the default theme's colours
    // too. After this, the editor's theme changes only when one is picked.
    localStorage.setItem(THEME_KEY, theme.id);
    codemirrorSettings.set({ ...codemirrorSettings.get(), ...editorSettingsFor(theme) });
  }
  show(theme);
}
