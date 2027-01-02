// Turns what a pattern plays into notation: staves, bars, voices, and notes
// with written durations. One cycle is one 4/4 bar, as in the tempo field of the
// top bar. engrave.ts draws the result.
import { noteToMidi } from "@strudel/core";
import { soundMap } from "@strudel/webaudio";

export type Clef = "treble-8va" | "treble" | "bass" | "bass-8vb" | "percussion";

export interface Pitch {
  /** As VexFlow writes it: "eb/4", or "g/5/x2" for a cross on a drum stave */
  key: string;
  /** The same note goes on from the previous bar, or into the next one */
  tieIn: boolean;
  tieOut: boolean;
}

export interface ScoreNote {
  /** Where it starts in the bar, from 0 to 1 */
  at: number;
  /** The written length without its dot: 1 is a whole note, 0.25 a quarter */
  duration: number;
  dotted: boolean;
  /** Empty for a rest */
  pitches: Pitch[];
  /** Tied to the next note in the bar */
  tied: boolean;
}

/** `count` notes in the time of `inTimeOf` */
export interface ScoreTuplet {
  count: number;
  inTimeOf: number;
  notes: ScoreNote[];
}

export type ScoreItem = ScoreNote | ScoreTuplet;

export interface ScoreStave {
  name: string;
  clef: Clef;
  /** For each bar its voices, the higher one first. There are one or two. */
  bars: ScoreItem[][][];
}

export interface Score {
  /** The major key with the same signature, such as "Eb" */
  key: string;
  staves: ScoreStave[];
}

/** Divides by every number up to 16, so that positions in a bar are whole numbers */
const BEAT = 720720;
const BAR = BEAT * 4;
const SHORTEST = 1 / 64;
/** How far back to look for notes that are still sounding, in cycles */
const LOOK_BACK = 8;
/** How many cycles the key is worked out from */
const KEY_CYCLES = 8;

/** Where each drum goes on the stave */
const DRUM_KEYS: Record<string, string> = {
  bd: "f/4",
  sbd: "f/4",
  kick: "f/4",
  sd: "c/5",
  sn: "c/5",
  snare: "c/5",
  rim: "c/5/x2",
  rs: "c/5/x2",
  cp: "d/5/x2",
  clap: "d/5/x2",
  lt: "a/4",
  mt: "d/5",
  ht: "e/5",
  hh: "g/5/x2",
  ch: "g/5/x2",
  hat: "g/5/x2",
  oh: "g/5/cx",
  cr: "a/5/x2",
  crash: "a/5/x2",
  rd: "f/5/x2",
  ride: "f/5/x2",
  cb: "e/5/x2",
};
const OTHER_DRUM = "b/4/x2";
const NOISES = ["white", "pink", "brown", "crackle"];

/** What superdough plays when a sound has no note */
const DEFAULT_MIDI = 36;
const DEFAULT_SOUND = "triangle";

interface PlayedNote {
  /** In cycles */
  start: number;
  end: number;
  stave: string;
  /** Null on the drum stave */
  midi: number | null;
  /** The note as the code spells it, if it does */
  written: string | null;
  drum: string;
}

const DRUMS = "Drums";

function readHap(hap: any): PlayedNote | null {
  const { value, whole } = hap;
  // Continuous signals have no whole, and only onsets are played
  if (!whole || !hap.hasOnset() || typeof value !== "object" || value === null) return null;
  const { note, freq } = value;
  if (value.s === undefined && note === undefined && freq === undefined) return null;
  const sound = String(value.s ?? DEFAULT_SOUND);
  if (["", "~", "-", "_"].includes(sound)) return null;

  let midi: number | null = null;
  let written: string | null = null;
  if (freq !== undefined) midi = 69 + 12 * Math.log2(Number(freq) / 440);
  else if (typeof note === "number") midi = note;
  else if (note !== undefined) {
    const numeral = Number(note);
    if (String(note).trim() !== "" && !Number.isNaN(numeral)) midi = numeral;
    else {
      try {
        midi = noteToMidi(note);
        written = String(note);
      } catch {
        return null;
      }
    }
  } else if (soundMap.get()[sound.toLowerCase()]?.data?.type === "synth" && !NOISES.includes(sound) && sound !== "sbd") {
    midi = DEFAULT_MIDI;
  }
  if (midi !== null) {
    midi = Math.round(midi);
    if (!(midi >= 0 && midi <= 127)) return null;
  }

  // "RolandTR808_bd", "808bd" and "bd" are all a kick
  const drum = sound.toLowerCase().split("_").pop()!.replace(/\d/g, "");
  return {
    start: Number(whole.begin),
    end: Number(whole.end),
    stave: midi === null ? DRUMS : sound,
    midi,
    written,
    drum: DRUM_KEYS[drum] ?? OTHER_DRUM,
  };
}

function readNotes(pattern: any, from: number, to: number): PlayedNote[] {
  return pattern
    .queryArc(from, to, { _cps: 0.5 })
    .map(readHap)
    .filter((note: PlayedNote | null) => note !== null);
}

// ---- Keys and spelling ----

const LETTERS = ["c", "d", "e", "f", "g", "a", "b"];
const NATURALS = [0, 2, 4, 5, 7, 9, 11];
const SHARP_ORDER = ["f", "c", "g", "d", "a", "e", "b"];
/** By number of sharps, or of flats below zero, starting at 7 flats */
const KEYS = ["Cb", "Gb", "Db", "Ab", "Eb", "Bb", "F", "C", "G", "D", "A", "E", "B", "F#", "C#"];

const mod12 = (value: number) => ((value % 12) + 12) % 12;

/** What the signature does to a letter: 1 for a sharp, -1 for a flat */
function signatureOf(letter: string, sharps: number): number {
  const index = SHARP_ORDER.indexOf(letter);
  if (sharps > 0) return index < sharps ? 1 : 0;
  return 6 - index < -sharps ? -1 : 0;
}

/** The letter and accidental for a pitch, and whether the key has it */
function spell(midi: number, sharps: number): { letter: string; shift: number; inKey: boolean } {
  const pitchClass = mod12(midi);
  for (const [index, letter] of LETTERS.entries()) {
    const shift = signatureOf(letter, sharps);
    if (mod12(NATURALS[index] + shift) === pitchClass) return { letter, shift, inKey: true };
  }
  const natural = NATURALS.indexOf(pitchClass);
  if (natural >= 0) return { letter: LETTERS[natural], shift: 0, inKey: false };
  const shift = sharps >= 0 ? 1 : -1;
  return { letter: LETTERS[NATURALS.indexOf(mod12(pitchClass - shift))], shift, inKey: false };
}

const accidental = (shift: number) => (shift > 0 ? "#" : shift < 0 ? "b" : "");

function pitchKey(midi: number, sharps: number): string {
  const { letter, shift } = spell(midi, sharps);
  // Without its accidental, since B# and Cb are in the octave of their letter
  const octave = Math.floor((midi - shift) / 12) - 1;
  return `${letter}${accidental(shift)}/${octave}`;
}

/** The signature that needs the fewest accidentals, then the one closest to how the code spells its notes */
function findKey(notes: PlayedNote[]): number {
  const pitched = notes.filter((note) => note.midi !== null);
  let best = 0;
  let bestCost = [Infinity];
  for (let sharps = -7; sharps <= 7; sharps++) {
    let outside = 0;
    let respelled = 0;
    for (const { midi, written } of pitched) {
      const { letter, inKey } = spell(midi!, sharps);
      if (!inKey) outside++;
      if (written && written[0].toLowerCase() !== letter) respelled++;
    }
    const cost = [outside, respelled, Math.abs(sharps)];
    const differs = cost.findIndex((part, index) => part !== bestCost[index]);
    if (differs >= 0 && cost[differs] < bestCost[differs]) {
      best = sharps;
      bestCost = cost;
    }
  }
  return best;
}

const keys = new WeakMap<object, number>();

/** From the start of the pattern, so that it stays the same while it plays */
function keyOf(pattern: any): number {
  let key = keys.get(pattern);
  if (key === undefined) keys.set(pattern, (key = findKey(readNotes(pattern, 0, KEY_CYCLES))));
  return key;
}

function clefFor(notes: PlayedNote[]): Clef {
  const mean = notes.reduce((sum, note) => sum + note.midi!, 0) / notes.length;
  if (mean < 40) return "bass-8vb";
  if (mean < 59) return "bass";
  return mean < 86 ? "treble" : "treble-8va";
}

// ---- Rhythm ----

const nearest = (value: number, grid: number) => Math.round(value * grid) / grid;
const fits = (times: number[], grid: number, tolerance: number) =>
  times.every((time) => Math.abs(time - nearest(time, grid)) <= tolerance);

/** The coarsest grid that the times, from 0 to 1 in a beat or half a beat, are on */
function gridFor(times: number[], finest: number): number | null {
  for (let grid = 1; grid <= finest; grid++) if (fits(times, grid, 1e-6)) return grid;
  // Nudged a little, as by .late()
  return [1, 2, 3, 4, 6, 8].find((grid) => fits(times, grid, 0.012)) ?? null;
}

/** Moves times in cycles to positions that can be written down */
function createSnap(times: number[]): (time: number) => number {
  const beats = new Map<number, number[]>();
  for (const time of times) {
    const beat = Math.floor(time * 4);
    beats.set(beat, [...(beats.get(beat) ?? []), time * 4 - beat]);
  }
  const grids = new Map<number, { whole: number | null; halves: number[] }>();
  for (const [beat, inBeat] of beats) {
    const whole = gridFor(inBeat, 16);
    const halves = [0, 1].map((half) => {
      const inHalf = inBeat.map((time) => time * 2 - half).filter((time) => time >= 0 && time < 1);
      // Too irregular to write exactly
      return gridFor(inHalf, 15) ?? 4;
    });
    grids.set(beat, { whole, halves });
  }
  return (time) => {
    const beat = Math.floor(time * 4);
    const inBeat = time * 4 - beat;
    const { whole, halves } = grids.get(beat)!;
    if (whole !== null) return beat * BEAT + Math.round(nearest(inBeat, whole) * BEAT);
    const half = inBeat < 0.5 ? 0 : 1;
    return beat * BEAT + Math.round(((half + nearest(inBeat * 2 - half, halves[half])) / 2) * BEAT);
  };
}

/** Notes that start and end together, at positions in the bar */
interface Chord {
  start: number;
  end: number;
  pitches: Map<string, { midi: number; tieIn: boolean; tieOut: boolean }>;
}

const pitchOf = (chord: Chord) => {
  const midis = [...chord.pitches.values()].map(({ midi }) => midi);
  return midis.reduce((sum, midi) => sum + midi, 0) / midis.length;
};

function cutShort(chord: Chord, end: number) {
  if (chord.end <= end) return;
  chord.end = end;
  chord.pitches.forEach((pitch) => (pitch.tieOut = false));
}

/** Spreads chords that overlap over two voices. Where that is not enough, a note is cut short. */
function splitVoices(chords: Chord[]): Chord[][] {
  const voices: Chord[][] = [[], []];
  const sorted = [...chords].sort((a, b) => a.start - b.start || pitchOf(b) - pitchOf(a));
  for (const chord of sorted) {
    const last = voices.map((voice): Chord | undefined => voice[voice.length - 1]);
    const free = [0, 1].filter((index) => !last[index] || last[index]!.end <= chord.start);
    const distance = (index: number) => (last[index] ? Math.abs(pitchOf(last[index]!) - pitchOf(chord)) : Infinity);
    if (free.length > 0) {
      // A line stays in one voice for as long as it can
      const index = free.length < 2 || distance(0) <= distance(1) ? free[0] : free[1];
      voices[index].push(chord);
      continue;
    }
    const together = last.find((other) => other!.start === chord.start);
    if (together) {
      chord.pitches.forEach((pitch, key) => {
        if (!together.pitches.has(key)) {
          together.pitches.set(key, { ...pitch, tieOut: pitch.tieOut && together.end === chord.end });
        }
      });
      continue;
    }
    const index = last[0]!.end <= last[1]!.end ? 0 : 1;
    cutShort(last[index]!, chord.start);
    voices[index].push(chord);
  }
  const used = voices.filter((voice) => voice.length > 0);
  const mean = (voice: Chord[]) => voice.reduce((sum, chord) => sum + pitchOf(chord), 0) / voice.length;
  return used.sort((a, b) => mean(b) - mean(a));
}

interface Leaf {
  start: number;
  /** In whole notes, including a dot */
  length: number;
  chord: Chord | null;
}
type Node = Leaf | { count: number; inTimeOf: number; leaves: Leaf[] };
interface Solution {
  cost: number;
  nodes: Node[];
}

const isTuplet = (node: Node) => "count" in node;
const TUPLETS = [3, 5, 7, 9, 11, 13, 15];
/** Tuplets are easiest to read within a beat */
const tupletCost = (length: number) => (length > 0.5 ? 2.5 : length > 0.25 ? 1 : 0.3);

/**
 * Finds the simplest way to write a stretch of the bar, by halving it or
 * dividing it into a tuplet until no piece has a note starting or ending
 * inside. Null if there is none.
 */
function divide(chords: Chord[], start: number, end: number, length: number, inTuplet: boolean): Solution | null {
  const size = end - start;
  const cuts = chords.flatMap((chord) => [chord.start, chord.end]).filter((cut) => cut > start && cut < end);
  if (cuts.length === 0) {
    const chord = chords.find((other) => other.start <= start && other.end >= end) ?? null;
    return { cost: 1, nodes: [{ start, length, chord }] };
  }
  if (length <= SHORTEST) return null;

  const pieces = (count: number, pieceLength: number, tuplet: boolean): Solution | null => {
    const result: Solution = { cost: 0, nodes: [] };
    for (let index = 0; index < count; index++) {
      const from = start + (size * index) / count;
      const piece = divide(chords, from, start + (size * (index + 1)) / count, pieceLength, tuplet);
      if (!piece) return null;
      result.cost += piece.cost;
      result.nodes.push(...piece.nodes);
    }
    return result;
  };

  let best = pieces(2, length / 2, inTuplet);
  // Only a tuplet can reach a cut that halving never does
  const uneven = cuts.some((cut) => !Number.isInteger(((cut - start) * 64) / size));
  if (inTuplet || !uneven || length < 1 / 16) return best;
  const middle = start + size / 2;
  // A note tied into a tuplet is harder to read
  if (best?.nodes.some(isTuplet) && chords.some((chord) => chord.start < middle && chord.end > middle)) best.cost += 1;
  for (const count of TUPLETS) {
    const inTimeOf = 2 ** Math.floor(Math.log2(count));
    if (length / inTimeOf < SHORTEST) break;
    const inside = pieces(count, length / inTimeOf, true);
    if (!inside) continue;
    const cost = inside.cost + tupletCost(length);
    if (!best || cost < best.cost) best = { cost, nodes: [{ count, inTimeOf, leaves: inside.nodes as Leaf[] }] };
  }
  return best;
}

const isPowerOfTwo = (value: number) => Number.isInteger(Math.log2(value));

/** Whether one note of this length may be written at this place, both in whole notes */
function writable(position: number, length: number, inTuplet: boolean): boolean {
  const dotted = isPowerOfTwo(length / 3);
  if (!dotted && !isPowerOfTwo(length)) return false;
  if (inTuplet) return true;
  // The note may not hide the middle of the stretch that it is in
  const unit = dotted ? length / 3 : length / 2;
  const offset = position % (unit * 4);
  return offset === unit || (dotted && offset === 0);
}

/** Joins the pieces of each note into as few written notes as possible */
function joinLeaves(leaves: Leaf[], position: number, inTuplet: boolean): Leaf[] {
  const joined: (Leaf & { position: number })[] = [];
  for (const leaf of leaves) {
    const last = joined[joined.length - 1];
    if (last && leaf.chord && last.chord === leaf.chord && writable(last.position, last.length + leaf.length, inTuplet)) {
      last.length += leaf.length;
    } else {
      joined.push({ ...leaf, position });
    }
    position += leaf.length;
  }
  return joined;
}

function writeVoice(chords: Chord[], keyFor: (key: string, midi: number) => string, drums: boolean): ScoreItem[] {
  const solution = divide(chords, 0, BAR, 1, false);
  const nodes = solution?.nodes ?? [{ start: 0, length: 1, chord: null }];

  // Runs of plain notes are joined between the tuplets
  const groups: { tuplet: { count: number; inTimeOf: number } | null; leaves: Leaf[] }[] = [];
  for (const node of nodes) {
    if ("count" in node) {
      groups.push({ tuplet: node, leaves: joinLeaves(node.leaves, 0, true) });
    } else {
      const last = groups[groups.length - 1];
      if (last && !last.tuplet) last.leaves.push(node);
      else groups.push({ tuplet: null, leaves: [node] });
    }
  }
  for (const group of groups) {
    if (!group.tuplet) group.leaves = joinLeaves(group.leaves, group.leaves[0].start / BAR, false);
  }

  const leaves = groups.flatMap((group) => group.leaves);
  const notes = new Map(
    leaves.map((leaf, index): [Leaf, ScoreNote] => {
      const { chord, length, start } = leaf;
      const first = index === 0 || leaves[index - 1].chord !== chord;
      const last = leaves[index + 1]?.chord !== chord;
      const dotted = !isPowerOfTwo(length);
      return [
        leaf,
        {
          at: start / BAR,
          duration: dotted ? (length * 2) / 3 : length,
          dotted,
          // A drum is written once and then rests, since it is only struck once
          pitches:
            !chord || (drums && !first)
              ? []
              : [...chord.pitches].sort(([, a], [, b]) => a.midi - b.midi).map(([key, { midi, tieIn, tieOut }]) => ({
                  key: keyFor(key, midi),
                  tieIn: first && tieIn,
                  tieOut: last && tieOut,
                })),
          tied: chord !== null && !last && !drums,
        },
      ];
    })
  );
  return groups.flatMap(({ tuplet, leaves }): ScoreItem[] => {
    const written = leaves.map((leaf) => notes.get(leaf)!);
    return tuplet ? [{ count: tuplet.count, inTimeOf: tuplet.inTimeOf, notes: written }] : written;
  });
}

function writeStave(name: string, notes: PlayedNote[], from: number, bars: number, sharps: number): ScoreStave {
  const drums = name === DRUMS;
  const snap = createSnap(notes.flatMap(({ start, end }) => [start, end]));
  const snapped = notes.map((note) => {
    const start = snap(note.start);
    const end = snap(note.end);
    // Too short to write, so it gets the rest of the beat
    return { ...note, start, end: end > start ? end : (Math.floor(start / BEAT) + 1) * BEAT };
  });
  if (drums) {
    // How long a drum rings is not written, so a hit lasts at most until the next
    const onsets = [...new Set(snapped.map(({ start }) => start))].sort((a, b) => a - b);
    const ends = new Map<number, number>();
    for (const { start, end } of snapped) ends.set(start, Math.max(end, ends.get(start) ?? 0));
    for (const note of snapped) {
      const next = onsets[onsets.indexOf(note.start) + 1] ?? Infinity;
      note.end = Math.min(ends.get(note.start)!, next, (Math.floor(note.start / BAR) + 1) * BAR);
    }
  }

  const writeBar = (bar: number): ScoreItem[][] => {
    const barStart = (from + bar) * BAR;
    const chords = new Map<string, Chord>();
    for (const note of snapped) {
      const start = Math.max(0, note.start - barStart);
      const end = Math.min(BAR, note.end - barStart);
      if (end <= start) continue;
      const id = `${start} ${end}`;
      const chord = chords.get(id) ?? { start, end, pitches: new Map() };
      chords.set(id, chord);
      chord.pitches.set(note.midi === null ? note.drum : String(note.midi), {
        midi: note.midi ?? 0,
        tieIn: note.start < barStart,
        tieOut: note.end > barStart + BAR,
      });
    }
    const voices = drums ? [[...chords.values()]] : splitVoices([...chords.values()]);
    const keyFor = (key: string, midi: number) => (drums ? key : pitchKey(midi, sharps));
    return (voices.length > 0 ? voices : [[]]).map((voice) => writeVoice(voice, keyFor, drums));
  };

  return {
    name,
    clef: drums ? "percussion" : clefFor(notes),
    bars: Array.from({ length: bars }, (_, bar) => writeBar(bar)),
  };
}

/** Writes down the cycles of a pattern from `from` on, one cycle to a bar */
export function buildScore(pattern: any, from: number, bars: number): Score {
  const byStave = new Map<string, PlayedNote[]>();
  for (const note of readNotes(pattern, Math.max(0, from - LOOK_BACK), from + bars)) {
    byStave.set(note.stave, [...(byStave.get(note.stave) ?? []), note]);
  }
  const sharps = keyOf(pattern);
  const height = (notes: PlayedNote[]) => notes.reduce((sum, note) => sum + (note.midi ?? -1), 0) / notes.length;
  return {
    key: KEYS[sharps + 7],
    staves: [...byStave]
      .filter(([, notes]) => notes.some((note) => note.end > from))
      // The highest instrument at the top and the drums at the bottom
      .sort(([, a], [, b]) => height(b) - height(a))
      .map(([name, notes]) => writeStave(name, notes, from, bars, sharps)),
  };
}
