// Explains the symbols inside pattern strings, such as * and <>. Strudel's
// documentation only covers functions, so these descriptions are our own. They
// follow the grammar in @strudel/mini, and miniDocs.test.ts checks them against it.
import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import { mini2ast } from "@strudel/mini";

export interface SymbolDoc {
  symbol: string;
  name: string;
  description: string;
  /** Pattern strings, each with what it does */
  examples: [code: string, meaning: string][];
}

const REST: Omit<SymbolDoc, "symbol"> = {
  name: "Rest",
  description: "A step where nothing plays. ~ and - mean the same.",
  examples: [["bd ~ sd ~", "a kick, a gap, a snare, a gap"]],
};
const GROUP: SymbolDoc = {
  symbol: "[ ]",
  name: "Group",
  description: "Fits everything inside into the time of one step.",
  examples: [["bd [hh hh]", "the two hats share the second half of the cycle"]],
};
const ALTERNATE: SymbolDoc = {
  symbol: "< >",
  name: "One per cycle",
  description: "Plays one step each cycle, and goes on to the next step in the next cycle.",
  examples: [
    ["<c e g>", "c, then e in the next cycle, then g"],
    ["<c e g>*2", "two of them each cycle"],
  ],
};
const POLYMETER: SymbolDoc = {
  symbol: "{ }",
  name: "Polymeter",
  description:
    "Plays parts of different lengths at the same step speed, so they drift against each other. The first part sets how many steps fit in a cycle, unless % does.",
  examples: [["{bd sd, hh hh cp}", "two steps a cycle, so the second part takes a cycle and a half"]],
};
const EUCLID: SymbolDoc = {
  symbol: "( , )",
  name: "Euclidean rhythm",
  description:
    "Spreads a number of hits as evenly as possible over a number of steps. An optional third number moves the rhythm that many steps later.",
  examples: [
    ["bd(3,8)", "3 hits over 8 steps"],
    ["bd(3,8,2)", "the same rhythm, 2 steps later"],
  ],
};

const SYMBOLS = new Map<string, SymbolDoc>(Object.entries({
  "~": { symbol: "~", ...REST },
  "-": { symbol: "-", ...REST },
  "[": GROUP,
  "]": GROUP,
  "<": ALTERNATE,
  ">": ALTERNATE,
  "{": POLYMETER,
  "}": POLYMETER,
  "(": EUCLID,
  ")": EUCLID,
  "*": {
    symbol: "*",
    name: "Speed up",
    description: "Plays the step this many times in the time it has.",
    examples: [["hh*8", "eight hats in a cycle"]],
  },
  "/": {
    symbol: "/",
    name: "Slow down",
    description: "Stretches the step over this many cycles.",
    examples: [["[c e g b]/2", "the four notes take two cycles"]],
  },
  "!": {
    symbol: "!",
    name: "Repeat",
    description: "Repeats the step, and each repeat takes a full step of its own. Without a number it plays twice.",
    examples: [["bd!3 sd", "the same as bd bd bd sd"]],
  },
  "@": {
    symbol: "@",
    name: "Length",
    description: "Makes the step this many times as long as the others around it.",
    examples: [["c@3 e", "c takes three quarters of the cycle"]],
  },
  _: {
    symbol: "_",
    name: "Hold",
    description: "Makes the step before it one step longer.",
    examples: [["c _ _ e", "the same as c@3 e"]],
  },
  "?": {
    symbol: "?",
    name: "Maybe",
    description: "Leaves the step out at random, half of the time. A number after it sets how often, from 0 to 1.",
    examples: [
      ["hh*8?", "about half of the hats play"],
      ["hh*8?0.2", "about one in five is left out"],
    ],
  },
  ":": {
    symbol: ":",
    name: "Variation or extra value",
    description:
      "In a sound, picks a variation by number, counted from 0. Some other functions take more values after it, such as the resonance in lpf.",
    examples: [["hh:2", "the third hh sound"]],
  },
  ",": {
    symbol: ",",
    name: "At the same time",
    description: "Plays the parts on both sides of it together.",
    examples: [["bd sd, hh*4", "a beat with hats over it"]],
  },
  "|": {
    symbol: "|",
    name: "Random choice",
    description: "Picks one of the parts at random each cycle.",
    examples: [["bd*2 | sd*4", "one or the other"]],
  },
  "%": {
    symbol: "%",
    name: "Steps per cycle",
    description: "Sets how many steps of a { } fit in a cycle.",
    examples: [["{c e g}%4", "four steps a cycle, going round the three notes"]],
  },
  ".": {
    symbol: ".",
    name: "Group divider",
    description: "With spaces around it, splits the steps into groups of equal length, like [ ] without the brackets.",
    examples: [["bd sd . hh hh hh", "the same as [bd sd] [hh hh hh]"]],
  },
  "..": {
    symbol: "..",
    name: "Range",
    description: "Counts from one number to the other, inside one step. It needs a space before it.",
    examples: [["0 .. 3", "the same as [0 1 2 3]"]],
  },
}));

export const SYMBOL_DOCS = [...new Set(SYMBOLS.values())];

// A name or number, an operator with the number after it, or a single character.
// Names can contain some of the symbols, as in RolandTR808_bd or -3.
const TOKEN = /\.\.(?=[\s\d<[{-])|[\p{L}\p{Nl}\d~\-#.^_]+|[*/!@?%:](?:-?\d+(?:\.\d+)?)?|[^]/gu;
const CLOSING: Record<string, string> = { ")": "(", "]": "[", ">": "<", "}": "{" };

/** The symbol at a character of a pattern string, and where it starts and ends */
export function symbolIn(pattern: string, index: number): { from: number; to: number; doc: SymbolDoc } | null {
  const open: string[] = [];
  for (const { 0: token, index: from } of pattern.matchAll(TOKEN)) {
    const to = from + token.length;
    const inEuclid = open[open.length - 1] === "(";
    if (index < to) {
      // The numbers and commas in (3,8) belong to the rhythm
      if (inEuclid && /^[\d,]/.test(token)) return { from, to, doc: EUCLID };
      const key = /^[*/!@?%:]/.test(token) ? token[0] : token;
      const doc = SYMBOLS.get(key);
      return doc ? { from, to, doc } : null;
    }
    if ("([<{".includes(token)) open.push(token);
    else if (CLOSING[token] && open[open.length - 1] === CLOSING[token]) open.pop();
  }
  return null;
}

/** Where samples() loads from, which is no pattern though it reads like one */
const SAMPLE_SOURCE = /^\s*(github|bubo|shabda|shabda\/speech|local):/;

function isPattern(text: string) {
  if (SAMPLE_SOURCE.test(text)) return false;
  try {
    mini2ast(`"${text}"`);
    return true;
  } catch {
    return false;
  }
}

/** The pattern symbol at a position in the code. Strudel reads strings in double quotes and backticks as patterns. */
export function symbolAt(state: EditorState, pos: number, side: -1 | 1) {
  const node = syntaxTree(state).resolveInner(pos, side);
  if (node.name !== "String" && node.name !== "TemplateString") return null;
  if (node.parent?.name === "TaggedTemplateExpression") return null;
  const source = state.sliceDoc(node.from, node.to);
  const quote = source[0];
  if ((quote !== '"' && quote !== "`") || source.length < 2 || !source.endsWith(quote)) return null;
  const text = source.slice(1, -1);
  const index = (side < 0 ? pos - 1 : pos) - node.from - 1;
  if (index < 0 || index >= text.length) return null;
  const found = symbolIn(text, index);
  if (!found || !isPattern(text)) return null;
  const start = node.from + 1;
  return { from: start + found.from, to: start + found.to, doc: found.doc };
}

function element(tag: string, className: string, text = "") {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
}

/** Built with the class names of Strudel's function descriptions, which app.css styles */
export function describeSymbol({ symbol, name, description, examples }: SymbolDoc): HTMLElement {
  const root = element("div", "autocomplete-info-tooltip");
  root.append(
    element("h3", "autocomplete-info-function-name", symbol),
    element("div", "autocomplete-info-function-synonyms", name),
    element("div", "autocomplete-info-function-description", description),
    element("h4", "autocomplete-info-section-title", examples.length > 1 ? "Examples" : "Example")
  );
  for (const [code, meaning] of examples) {
    root.append(
      element("pre", "autocomplete-info-example-code", `"${code}"`),
      element("div", "autocomplete-info-param-desc", meaning)
    );
  }
  return root;
}
