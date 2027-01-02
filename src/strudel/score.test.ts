import "../test/webAudio";
import * as core from "@strudel/core";
import * as mini from "@strudel/mini";
import * as tonal from "@strudel/tonal";
import { evaluate } from "@strudel/transpiler";
import * as webaudio from "@strudel/webaudio";
import { beforeAll, expect, it, vi } from "vitest";
import { buildScore, type ScoreItem, type ScoreNote } from "./score";

beforeAll(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  await core.evalScope(core, mini, tonal, webaudio);
  webaudio.registerSynthSounds();
});

const NAMES: Record<number, string> = { 1: "w", 2: "h", 4: "q", 8: "8", 16: "16", 32: "32", 64: "64" };

// "q. c/4" is a dotted quarter, "~" ties to the next note, "^" into or out of the bar
function writeNote({ pitches, duration, dotted, tied }: ScoreNote): string {
  const length = NAMES[1 / duration] + (dotted ? "." : "");
  if (pitches.length === 0) return `${length} -`;
  const keys = pitches.map(({ key, tieIn, tieOut }) => (tieIn ? "^" : "") + key + (tieOut ? "^" : ""));
  return `${length} ${keys.join("+")}${tied ? "~" : ""}`;
}
const write = (items: ScoreItem[]) =>
  items
    .map((item) => ("count" in item ? `${item.count}:${item.inTimeOf}(${item.notes.map(writeNote).join(", ")})` : writeNote(item)))
    .join(", ");

async function score(code: string, from = 0, bars = 1) {
  const { pattern } = await evaluate(code);
  const { key, staves } = buildScore(pattern, from, bars);
  return { key, staves: staves.map(({ bars, ...stave }) => ({ ...stave, bars: bars.map((voices) => voices.map(write)) })) };
}
const firstVoice = async (code: string) => (await score(code)).staves[0].bars[0][0];

it.each([
  ['"c4 e4 g4 e4"', "q c/4, q e/4, q g/4, q e/4"],
  ['"c4 ~ ~ e4"', "q c/4, q -, q -, q e/4"],
  ['"c4@3 e4"', "h. c/4, q e/4"],
  ['"c4 e4@3"', "q c/4, h. e/4"],
  ['"c4@3 d4@3 e4@2"', "q. c/4, 8 d/4~, q d/4, q e/4"],
  ['"[c4 e4@2 g4] c4"', "8 c/4, q e/4, 8 g/4, h c/4"],
  ['"c4 e4 g4"', "3:2(h c/4, h e/4, h g/4)"],
  ['"c4@2 e4"', "3:2(w c/4, h e/4)"],
  ['"c4 [e4 f4 g4]"', "h c/4, 3:2(q e/4, q f/4, q g/4)"],
  ['"c4@3 [e4 f4 g4]"', "h. c/4, 3:2(8 e/4, 8 f/4, 8 g/4)"],
  ['"c4 d4 e4 f4 g4"', "5:4(q c/4, q d/4, q e/4, q f/4, q g/4)"],
])("writes the rhythm of %s", async (notes, expected) => {
  expect(await firstVoice(`note(${notes})`)).toBe(expected);
});

it("writes every even division of a bar up to 16", async () => {
  for (let count = 1; count <= 16; count++) {
    const { pattern } = await evaluate(`note("c4*${count}")`);
    const items = buildScore(pattern, 0, 1).staves[0].bars[0][0];
    const notes = items.flatMap((item) => ("count" in item ? item.notes : [item]));
    expect(notes).toHaveLength(count);
    const total = items.reduce((sum, item) => {
      const length = (note: ScoreNote) => note.duration * (note.dotted ? 1.5 : 1);
      if (!("count" in item)) return sum + length(item);
      return sum + (item.notes.reduce((inside, note) => inside + length(note), 0) * item.inTimeOf) / item.count;
    }, 0);
    expect(total).toBeCloseTo(1);
  }
});

it("writes notes that are slightly off as if they were not", async () => {
  expect(await firstVoice('note("c4 e4 g4 e4").late("0 0.001")')).toBe("q c/4, q e/4, q g/4, q e/4");
  expect(await firstVoice('note("c4*8").late(rand.range(0, 0.02))')).toMatch(/c\/4/);
});

it("ties notes over the bar line, and into a page that starts in the middle of one", async () => {
  expect((await score('note("<c4 e4>/2")', 0, 2)).staves[0].bars).toEqual([["w c/4^"], ["w ^c/4"]]);
  expect((await score('note("<c4 e4>/2")', 1, 1)).staves[0].bars).toEqual([["w ^c/4"]]);
});

it("writes chords, and lines that overlap as two voices", async () => {
  expect(await firstVoice('note("[c4,e4,g4] e4")')).toBe("h c/4+e/4+g/4, h e/4");
  expect((await score('note("c4, e5 f5")')).staves[0].bars[0]).toEqual(["h e/5, h f/5", "w c/4"]);
  // No onset is lost when there are more
  const voices = (await score('note("c4, e4 f4, g4 a4 b4 c5")')).staves[0].bars[0];
  expect(voices).toHaveLength(2);
  for (const key of ["c/4", "e/4", "f/4", "g/4", "a/4", "b/4", "c/5"]) expect(voices.join()).toContain(key);
});

it("picks a key signature and spells notes in it", async () => {
  const minor = await score('n("0 1 2 3 4 5 6 7").scale("C4:minor")');
  expect(minor.key).toBe("Eb");
  expect(minor.staves[0].bars[0][0]).toBe("8 c/4, 8 d/4, 8 eb/4, 8 f/4, 8 g/4, 8 ab/4, 8 bb/4, 8 c/5");
  expect((await score('note("d4 e4 f#4 g4 a4 b4 c#5 d5")')).key).toBe("D");
  // Cb belongs to the octave of its letter
  expect(await firstVoice('note("gb4 ab4 bb4 cb5 db5 eb5 f5 gb5")')).toContain("8 cb/5");
});

it("reads notes as numbers and as frequencies", async () => {
  expect(await firstVoice('note("60 64")')).toBe("h c/4, h e/4");
  expect(await firstVoice("freq(440)")).toBe("w a/4");
  expect(await firstVoice('s("sawtooth")')).toBe("w c/2");
});

it("gives each instrument a stave, with the drums together at the bottom", async () => {
  const { staves } = await score(
    'stack(s("bd ~ bd ~, ~ sd ~ sd").bank("RolandTR808"), s("hh*8"), note("c2").s("sawtooth"), note("c5").s("sine"))'
  );
  expect(staves.map(({ name, clef }) => [name, clef])).toEqual([
    ["sine", "treble"],
    ["sawtooth", "bass-8vb"],
    ["Drums", "percussion"],
  ]);
  expect(staves[2].bars[0]).toEqual([
    "8 f/4+g/5/x2, 8 g/5/x2, 8 c/5+g/5/x2, 8 g/5/x2, 8 f/4+g/5/x2, 8 g/5/x2, 8 c/5+g/5/x2, 8 g/5/x2",
  ]);
});

it("leaves out what makes no sound of its own", async () => {
  expect((await score("silence")).staves).toEqual([]);
  expect((await score("gain(0.5)")).staves).toEqual([]);
  expect((await score('note("c4").mask("<0 1>")', 0, 1)).staves).toEqual([]);
});
