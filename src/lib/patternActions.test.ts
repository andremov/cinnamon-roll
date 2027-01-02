import { javascript } from "@codemirror/lang-javascript";
import { EditorState } from "@codemirror/state";
import { expect, it } from "vitest";
import { patternActionsAt } from "./patternActions";

/** The code with `|` where the pointer is */
function at(marked: string) {
  const pos = marked.indexOf("|");
  const state = EditorState.create({ doc: marked.replace("|", ""), extensions: javascript() });
  return { state, actions: patternActionsAt(state, pos) };
}

/** The code after choosing an item, with what is then selected in « » */
function choose(marked: string, label: string) {
  const { state, actions } = at(marked);
  const all = [...actions.visuals, ...actions.effects, ...(actions.slider ? [actions.slider] : [])];
  const action = all.find((one) => one.label === label);
  if (!action) return null;
  const next = state.update(action.edit).state;
  const { from, to } = next.selection.main;
  return `${next.sliceDoc(0, from)}«${next.sliceDoc(from, to)}»${next.sliceDoc(to)}`;
}

it.each([
  ['s("b|d sd")', 's("bd sd").room(«0.4»)'],
  ['$|: s("bd").gain(1);', '$: s("bd").gain(1).room(«0.4»);'],
  ['s("bd") // ki|ck', 's("bd").room(«0.4») // kick'],
  ['const a = no|te("c")', 'const a = note("c").room(«0.4»)'],
  ['$: dr|ums', '$: drums.room(«0.4»)'],
  // The part of a stack that was clicked, or all of it
  ['stack(s("b|d"), note("c"))', 'stack(s("bd").room(«0.4»), note("c"))'],
  ['st|ack(s("bd"), note("c"))', 'stack(s("bd"), note("c")).room(«0.4»)'],
  ['arrange([4, s("b|d")]).gain(1)', 'arrange([4, s("bd").room(«0.4»)]).gain(1)'],
  ['stack("c|", "e").note()', 'stack("c", "e").note().room(«0.4»)'],
  // Values for other functions are not patterns to add to
  ['s("bd").lpf(si|ne.range(1, 2).slow(4))', 's("bd").lpf(sine.range(1, 2).slow(4)).room(«0.4»)'],
  ['s("bd").struct(cat("x|", "~"))', 's("bd").struct(cat("x", "~")).room(«0.4»)'],
  ['note("c").off(1/8, x => x.ad|d(7))', 'note("c").off(1/8, x => x.add(7)).room(«0.4»)'],
  // Before what has to stay last
  ['s("b|d").gain(1)._scope()', 's("bd").gain(1).room(«0.4»)._scope()'],
  ['s("b|d").p("drums")', 's("bd").room(«0.4»).p("drums")'],
  ['s("b|d").d1', 's("bd").room(«0.4»).d1'],
  // In the layout that is there
  ['note("c|")\n  .s("saw")\n  .gain(1)\ns("bd")', 'note("c")\n  .s("saw")\n  .gain(1)\n  .room(«0.4»)\ns("bd")'],
  ['$: stack(\n  s("bd"),|\n)', '$: stack(\n  s("bd"),\n).room(«0.4»)'],
])("adds reverb to %s", (code, expected) => {
  expect(choose(code, "Reverb")).toBe(expected);
});

it.each(["|", 's("bd")\n|\ns("sd")', "setcpm(3|0)", 'samples("git|hub:x/y")', "const bpm = 12|0", "// s(|1)", 'const lfo = si|ne.slow(4)', 's("bd").roo|m('])(
  "has nothing to add at %j",
  (code) => {
    expect(at(code).actions).toEqual({ visuals: [], effects: [], slider: null });
  }
);

it("selects the value of an effect that is there already", () => {
  expect(choose('s("b|d").cutoff(900).gain(1)', "Edit Low-pass Filter")).toBe('s("bd").cutoff(«900»).gain(1)');
  expect(choose('s("b|d").lpf("<400 800>")', "Edit Low-pass Filter")).toBe('s("bd").lpf("«<400 800>»")');
  expect(choose('s("b|d").lpf(900)', "Low-pass Filter")).toBeNull();
});

it("adds visuals after the effects, and offers the ones that suit the sound first", () => {
  expect(choose('s("b|d").p("x")', "Scope")).toBe('s("bd")._scope(«»).p("x")');
  const visuals = (code: string) => at(code).actions.visuals.map((visual) => visual.label);
  expect(visuals('note("c|").s("saw")')).toEqual(["Piano Roll", "Scope", "Spectrum", "Pitch Wheel"]);
  expect(visuals('s("b|d")')).toEqual(["Scope", "Spectrum", "Piano Roll"]);
});

it("turns a number into a slider where that makes sense", () => {
  expect(choose('s("bd").lpf(8|00)', "Turn 800 into a Slider")).toBe('s("bd").lpf(slider(800, 0, 5000)«»)');
  expect(choose('s("bd").lpf(8000|)', "Turn 8000 into a Slider")).toBe('s("bd").lpf(slider(8000, 0, 16000)«»)');
  expect(choose('s("bd").gain(|.5)', "Turn .5 into a Slider")).toBe('s("bd").gain(slider(.5, 0, 1)«»)');
  for (const code of ['s("bd").gain(slider(0.|5, 0, 1))', 's("bd").fast(|2)', 's("bd").pan(-|1)', 's("bd").toString(|2)']) {
    expect(at(code).actions.slider).toBeNull();
  }
});
