// Works out what the right-click menu can add to the pattern under the pointer,
// and where it goes in the code (see hooks/useMenus.ts).
import { ensureSyntaxTree } from "@codemirror/language";
import type { EditorState, TransactionSpec } from "@codemirror/state";

type SyntaxNode = NonNullable<ReturnType<typeof ensureSyntaxTree>>["topNode"];

export interface PatternAction {
  label: string;
  edit: TransactionSpec;
}

/** What can be done at one place in the code. Each list is empty if nothing can. */
export interface PatternActions {
  visuals: PatternAction[];
  effects: PatternAction[];
  slider: PatternAction | null;
}

interface Addition {
  label: string;
  /** The function to add, then other names for the same thing */
  names: string[];
  value: string;
}

const EFFECTS: Addition[] = [
  { label: "Low-pass Filter", names: ["lpf", "cutoff", "ctf", "lp"], value: "800" },
  { label: "High-pass Filter", names: ["hpf", "hcutoff", "hp"], value: "400" },
  { label: "Reverb", names: ["room"], value: "0.4" },
  { label: "Delay", names: ["delay"], value: "0.4" },
  { label: "Distortion", names: ["distort", "dist"], value: "1" },
];

// The names with an underscore draw inside the code, below the pattern
const PIANO_ROLL: Addition = { label: "Piano Roll", names: ["_pianoroll", "pianoroll"], value: "" };
const PITCH_WHEEL: Addition = { label: "Pitch Wheel", names: ["_pitchwheel", "pitchwheel"], value: "" };
const SCOPE: Addition = { label: "Scope", names: ["_scope", "scope", "tscope"], value: "" };
const SPECTRUM: Addition = { label: "Spectrum", names: ["_spectrum", "spectrum"], value: "" };

/** Controls that make sense as a slider, and how far it goes. It starts at 0. */
const SLIDER_MAX = new Map<string, number>(Object.entries({
  ...Object.fromEntries(["lpf", "cutoff", "ctf", "lp", "hpf", "hcutoff", "hp", "bpf", "bandf", "bp"].map((name) => [name, 5000])),
  ...Object.fromEntries(["lpq", "resonance", "hpq", "hresonance", "bpq", "bandq"].map((name) => [name, 50])),
  ...Object.fromEntries(
    ["gain", "postgain", "velocity", "pan", "room", "delay", "delaytime", "shape", "attack", "decay", "sustain", "release", "noise"].map(
      (name) => [name, 1]
    )
  ),
  // At 1 the echoes never fade
  delayfeedback: 0.9,
  delayfb: 0.9,
  roomsize: 10,
  distort: 5,
  dist: 5,
  fm: 20,
  vib: 20,
  phaser: 10,
}));

/** Functions whose arguments are patterns in their own right, which can have effects of their own */
const COMBINES =
  /^(stack|cat|slowcat|fastcat|seq|sequence|randcat|wrandcat|chooseCycles|arrange|polymeter|overlay|layer|pick\w*|inhabit\w*|squeeze)$/;
/** Functions that set something up and do not return a pattern */
const SETUP =
  /^(samples|setcp[ms]|setCp[ms]|all|each|register|hush|initHydra|aliasBank|soundAlias|setGainCurve|useRNG|require|fetch|console|Math|window|document)$/;
/** Patterns of numbers that move other values, and have no sound */
const SIGNALS =
  /^(sine|cosine|saw|isaw|tri|itri|square|rand|brand|irand|perlin|berlin|time|run|binary\w*|choose|slider|signal|envL|silence|mouse[xyXY]|mousex|mousey)2?$/;
const SOUNDS = /^(s|sound|note|n|freq|chord|voicings?)$/;
const PITCHES = /^(note|freq|chord|voicings?|scale)$/;

/** Calls that go last: what comes after them is not heard */
const ENDS = /^(p|q|[dpq]\d+|play|hush|log|midi|osc|mqtt|serial|csound)$/;
const VISUALS = /^_?(pianoroll|punchcard|wordfall|spiral|pitchwheel|t?scope|fscope|spectrum|print|markcss)$/;

/** One `.name(...)` in a row of them. `args` is null for one like `.d1`. */
interface Link {
  name: string;
  dot: number;
  to: number;
  args: SyntaxNode | null;
}

/** `s("bd").gain(1)` is the root `s("bd")` and the link `.gain(1)` */
interface Chain {
  node: SyntaxNode;
  root: SyntaxNode;
  /** The name of the variable or function at the root. Empty if it is not one. */
  rootName: string;
  links: Link[];
}

const textOf = (state: EditorState, node: SyntaxNode | null | undefined) =>
  node ? state.sliceDoc(node.from, node.to) : "";

function readChain(state: EditorState, node: SyntaxNode): Chain {
  const links: Link[] = [];
  let root = node;
  for (;;) {
    const call = root.name === "CallExpression";
    const member = call ? root.firstChild : root;
    const property = member?.name === "MemberExpression" ? member.lastChild : null;
    const dot = property?.prevSibling;
    if (!member?.firstChild || property?.name !== "PropertyName" || !dot) break;
    links.unshift({ name: textOf(state, property), dot: dot.from, to: root.to, args: call ? root.lastChild : null });
    root = member.firstChild;
  }
  const named = root.name === "CallExpression" ? root.firstChild : root;
  return { node, root, rootName: named?.name === "VariableName" ? textOf(state, named) : "", links };
}

/** Whether a node is only the start of a longer chain, or the name of what is called */
function continues({ from, parent }: SyntaxNode) {
  return (parent?.name === "MemberExpression" || parent?.name === "CallExpression") && parent.from === from;
}

function chainAt(state: EditorState, node: SyntaxNode): Chain | null {
  const isChain = ["CallExpression", "MemberExpression", "VariableName", "String", "TemplateString", "ParenthesizedExpression"];
  return isChain.includes(node.name) && !continues(node) ? readChain(state, node) : null;
}

/** Whether a chain is something that is played, and not a value for some function */
function isPlayed(state: EditorState, { node, root, rootName, links }: Chain): boolean {
  const makesSound = [rootName, ...links.map((link) => link.name)].some((name) => SOUNDS.test(name));
  if (SETUP.test(rootName) || (SIGNALS.test(rootName) && !makesSound)) return false;

  let holder = node.parent;
  if (holder?.name === "ExpressionStatement" || holder?.name === "ReturnStatement") {
    // Strudel takes text in single quotes as plain text
    return !(root.name === "String" && textOf(state, root).startsWith("'") && !makesSound);
  }
  // `const bass = note("c")`, but not `const notes = "c e"`
  const isCall = root.name === "CallExpression" && !!rootName;
  if (holder?.name === "VariableDeclaration") return makesSound || isCall;
  if (!makesSound && !rootName) return false;

  // In stack(a, b), arrange([4, a]) and pick({ x: a }), each part is played if the whole is
  while (holder && ["ArrayExpression", "ObjectExpression", "Property"].includes(holder.name)) holder = holder.parent;
  if (holder?.name !== "ArgList" || !holder.parent) return false;
  let whole = holder.parent;
  const callee = whole.firstChild;
  const name = textOf(state, callee?.name === "MemberExpression" ? callee.lastChild : callee);
  if (!COMBINES.test(name)) return false;
  while (whole.parent && continues(whole)) whole = whole.parent;
  return isPlayed(state, readChain(state, whole));
}

/** The smallest pattern around a node that is played as it is */
function playedAround(state: EditorState, start: SyntaxNode): Chain | null {
  for (let node: SyntaxNode | null = start; node; node = node.parent) {
    // From a label such as `$:`, or from `const`, to the code it is about
    let inside: SyntaxNode | null = node;
    if (inside.name === "LabeledStatement") inside = inside.lastChild;
    if (inside?.name === "ExpressionStatement") inside = inside.firstChild;
    if (inside?.name === "VariableDeclaration") {
      inside = inside.lastChild?.name === ";" ? inside.lastChild.prevSibling : inside.lastChild;
    }
    const chain = inside && chainAt(state, inside);
    if (chain && isPlayed(state, chain)) return chain;
  }
  return null;
}

/** Whether the code of a node is unfinished */
function hasError(node: SyntaxNode) {
  let found = false;
  node.cursor().iterate((inner) => {
    if (inner.type.isError) found = true;
  });
  return found;
}

function patternAt(state: EditorState, tree: SyntaxNode, pos: number): Chain | null {
  const line = state.doc.lineAt(pos);
  if (!line.text.trim()) return null;
  let node = tree.resolveInner(pos, -1);
  if (node.name === "Script") node = tree.resolveInner(pos, 1);
  // Beside the code of a line, such as in the comment after it
  if (node.name === "Script" || /Comment$/.test(node.name)) {
    node = tree.resolveInner(line.from + line.text.search(/\S/), 1);
    if (/Comment$/.test(node.name)) return null;
  }
  const chain = playedAround(state, node);
  return chain && !hasError(chain.node) ? chain : null;
}

/** Adds a call to a chain, or selects the value of the one that is there */
function add(state: EditorState, chain: Chain, { label, names, value }: Addition): PatternAction {
  const { links } = chain;
  const existing = links.filter((link) => link.args && names.includes(link.name)).pop();
  if (existing?.args) {
    let from = existing.args.from + 1;
    let to = existing.args.to - 1;
    const only = existing.args.firstChild?.nextSibling;
    if (only?.name === "String" && only.nextSibling?.name === ")") {
      from = only.from + 1;
      to = only.to - 1;
    }
    return { label: `Edit ${label}`, edit: { selection: { anchor: from, head: to }, scrollIntoView: true } };
  }

  const isVisual = VISUALS.test(names[0]);
  let index = links.length;
  while (index > 0 && (ENDS.test(links[index - 1].name) || (!isVisual && VISUALS.test(links[index - 1].name)))) index--;
  const at = index > 0 ? links[index - 1].to : chain.root.to;

  // On a line of its own if the calls around it are
  const beside = links[index - 1] ?? links[index];
  const line = beside && state.doc.lineAt(beside.dot);
  const indent = line ? line.text.slice(0, beside.dot - line.from) : "";
  const lead = line && !indent.trim() && line.from > chain.node.from ? state.lineBreak + indent : "";
  const open = `${lead}.${names[0]}(`;
  // Positions in the document count every line break as one character
  const anchor = at + open.length - (lead ? state.lineBreak.length - 1 : 0);
  return {
    label,
    edit: {
      changes: { from: at, insert: state.toText(`${open}${value})`) },
      selection: { anchor, head: anchor + value.length },
      scrollIntoView: true,
      userEvent: "input",
    },
  };
}

function sliderAt(state: EditorState, tree: SyntaxNode, pos: number): PatternAction | null {
  const number = [tree.resolveInner(pos, -1), tree.resolveInner(pos, 1)].find((node) => node.name === "Number");
  const args = number?.parent;
  // Only where it is the whole value, as in .lpf(800)
  if (!number || args?.name !== "ArgList" || number.prevSibling?.name !== "(" || number.nextSibling?.name !== ")") return null;
  const callee = args.parent?.firstChild;
  const name = textOf(state, callee?.name === "MemberExpression" ? callee.lastChild : callee);
  const text = textOf(state, number);
  const usual = SLIDER_MAX.get(name);
  if (!usual || !/^(\d+\.?\d*|\.\d+)$/.test(text)) return null;
  const max = Number(text) > usual ? Number(text) * 2 : usual;
  const insert = `slider(${text}, 0, ${max})`;
  return {
    label: `Turn ${text} into a Slider`,
    edit: {
      changes: { from: number.from, to: number.to, insert },
      selection: { anchor: number.from + insert.length },
      userEvent: "input",
    },
  };
}

export function patternActionsAt(state: EditorState, pos: number): PatternActions {
  const tree = ensureSyntaxTree(state, state.doc.length, 200)?.topNode;
  if (!tree) return { visuals: [], effects: [], slider: null };
  const slider = sliderAt(state, tree, pos);
  const chain = patternAt(state, tree, pos);
  if (!chain) return { visuals: [], effects: [], slider };

  const names = new Set<string>();
  chain.node.cursor().iterate(({ name, from, to }) => {
    if (name === "VariableName" || name === "PropertyName") names.add(state.sliceDoc(from, to));
  });
  const has = (test: RegExp) => [...names].some((name) => test.test(name));
  // Drums have no pitch to draw. What is in a variable is not known, so it might.
  const pitched = has(PITCHES) || !has(/^(s|sound)$/);
  const visuals = pitched ? [PIANO_ROLL, SCOPE, SPECTRUM, PITCH_WHEEL] : [SCOPE, SPECTRUM, PIANO_ROLL];
  return {
    visuals: visuals.map((visual) => add(state, chain, visual)),
    effects: EFFECTS.map((effect) => add(state, chain, effect)),
    slider,
  };
}
