// Explains a Strudel function, or a symbol in a pattern string, when the mouse
// rests on it in the code.
// Strudel has tooltips of its own, but they only show while Ctrl is held, and
// they also match words in strings and comments.
import { syntaxTree } from "@codemirror/language";
import type { EditorState, Extension } from "@codemirror/state";
import { hoverTooltip } from "@codemirror/view";
import { extensions } from "@strudel/codemirror";
import { openUrl } from "../native";
import { describeSymbol, symbolAt } from "./miniDocs";

interface Completion {
  label: string;
  info: () => HTMLElement;
}

const HOVER_MS = 400;

// Strudel does not export its documentation. Its autocompletion carries all of
// it, as a list of names that each build their own description.
function findCompletionSource(extension: any): ((context: unknown) => { options: Completion[] }) | undefined {
  if (!Array.isArray(extension)) return extension?.value?.override?.[0];
  for (const part of extension) {
    const source = findCompletionSource(part);
    if (source) return source;
  }
}

let completions: Map<string, Completion> | null = null;

function getCompletions() {
  if (!completions) {
    const source = findCompletionSource(extensions.isAutoCompletionEnabled(true));
    const result = source?.({ matchBefore: () => ({ from: 0, to: 0 }), explicit: true });
    completions = new Map(result?.options.map((option) => [option.label, option]));
  }
  return completions;
}

/** What Strudel's documentation says about a function, or null if it is not in there */
export function describeFunction(name: string): HTMLElement | null {
  const all = getCompletions();
  // ._scope() is .scope() drawn inside the code
  const completion = all.get(name) ?? all.get(name.replace(/^_/, ""));
  try {
    return completion?.info() ?? null;
  } catch {
    // Strudel fails on entries whose parameters have no type
    return null;
  }
}

/** The name in the code at a position. Words in strings and comments, and names being defined, are left out. */
export function nameAt(state: EditorState, pos: number, side: -1 | 1) {
  const { name, from, to } = syntaxTree(state).resolveInner(pos, side);
  if (name !== "VariableName" && name !== "PropertyName") return null;
  return { from, to, text: state.sliceDoc(from, to) };
}

function openLink(event: MouseEvent) {
  const link = (event.target as Element).closest("a");
  if (!link) return;
  // Following it here would replace the app with the page
  event.preventDefault();
  if (/^https?:/i.test(link.href)) openUrl(link.href).catch((err) => console.error(err));
}

/** What to say about the code at a position, and the part of the code it is about */
function explain(state: EditorState, pos: number, side: -1 | 1) {
  const symbol = symbolAt(state, pos, side);
  if (symbol) return { from: symbol.from, to: symbol.to, description: describeSymbol(symbol.doc) };
  const name = nameAt(state, pos, side);
  const description = name && describeFunction(name.text);
  return description ? { from: name.from, to: name.to, description } : null;
}

const codeTooltip: Extension = hoverTooltip(
  (view, pos, side) => {
    const found = explain(view.state, pos, side);
    if (!found) return null;
    return {
      pos: found.from,
      end: found.to,
      create: () => {
        const dom = document.createElement("div");
        dom.className = "strudel-tooltip";
        dom.append(found.description);
        dom.addEventListener("click", openLink);
        return { dom };
      },
    };
  },
  { hoverTime: HOVER_MS, hideOnChange: true }
);

/** Puts these tooltips in place of Strudel's, under the same setting. Call it before the editor is made. */
export function installCodeTooltips() {
  extensions.isTooltipEnabled = (on: boolean) => (on ? codeTooltip : []);
}
