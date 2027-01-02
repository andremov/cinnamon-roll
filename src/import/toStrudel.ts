// Writes an imported piece as Strudel code that is meant to be read and edited:
// one cycle is one bar, and each instrument is a pattern of its own.
import { QUARTER, type Note, type Score, type Track } from "./score";

const SHARPS = ["c", "c#", "d", "d#", "e", "f", "f#", "g", "g#", "a", "a#", "b"];
const FLATS = ["c", "db", "d", "eb", "e", "f", "gb", "g", "ab", "a", "bb", "b"];
const LINE_WIDTH = 96;
/** Strudel would take too long to play more than this */
const MAX_NOTES = 30000;

const SAMPLED = ".clip(1)";
const sampled = (name: string) => `.s("${name}")${SAMPLED}`;
/** A sound for each family of eight General MIDI instruments */
const FAMILY_SOUNDS = [
  sampled("piano"),
  sampled("vibraphone"),
  sampled("organ_full"),
  sampled("folkharp"),
  '.s("sawtooth").lpf(600)',
  '.s("sawtooth").lpf(1800).attack(0.05).release(0.2)',
  '.s("sawtooth").lpf(1800).attack(0.05).release(0.2)',
  '.s("sawtooth").lpf(2500).attack(0.02)',
  sampled("sax"),
  sampled("recorder_tenor_sus"),
  '.s("square").lpf(3000)',
  '.s("sawtooth").lpf(1200).attack(0.2).release(0.5)',
  '.s("triangle").release(0.3)',
  sampled("folkharp"),
  sampled("kalimba"),
  '.s("triangle")',
];
/** Instruments that have a closer sound than the rest of their family */
const PROGRAM_SOUNDS: Record<number, string> = {
  6: sampled("clavisynth"),
  7: sampled("clavisynth"),
  9: sampled("glockenspiel"),
  12: sampled("marimba"),
  13: sampled("xylophone_medium_ff"),
  14: sampled("tubularbells"),
  19: sampled("pipeorgan_quiet"),
  22: sampled("harmonica"),
  46: sampled("harp"),
  47: sampled("timpani"),
  79: sampled("ocarina"),
};

const KIT = "RolandTR909";
/** Has the percussion that the 909 lacks */
const PERCUSSION = "LinnDrum";
/** General MIDI drums, from note 35 */
const DRUMS =
  "bd bd rim sd cp sd lt hh lt hh lt oh mt mt cr ht rd cr rd tb cr cb cr cb rd ht lt ht mt lt ht lt cb cb sh sh sh sh sh sh rim rim rim cb cb sh oh".split(
    " "
  );
const drumName = (pitch: number) => DRUMS[pitch - 35] ?? "perc";
const drumBank = (name: string) => (["tb", "cb", "sh", "perc"].includes(name) ? PERCUSSION : KIT);

/** Something to play for a while, as mini-notation */
interface Step {
  start: number;
  end: number;
  token: string;
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** Steps one after the other, with `@` for the longer ones */
function writeSteps(steps: Step[]): string {
  const lengths = steps.map(({ start, end }) => end - start);
  const unit = lengths.reduce(gcd);
  const [{ token }] = steps;
  if (steps.length > 2 && steps.every((step, i) => step.token === token && lengths[i] === lengths[0])) {
    return `${token}*${steps.length}`;
  }
  return steps.map((step, i) => (lengths[i] === unit ? step.token : `${step.token}@${lengths[i] / unit}`)).join(" ");
}

const bracket = (steps: string, count: number) => (count > 1 && !/^\S+\*\d+$/.test(steps) ? `[${steps}]` : steps);

/** The same, grouped by beats of this length */
function writeBeats(steps: Step[], beat: number): string {
  const from = steps[0].start;
  const groups: Step[] = [];
  let group: Step[] = [];
  for (const step of steps) {
    group.push(step);
    if ((step.end - from) % beat) continue;
    groups.push({ start: group[0].start, end: step.end, token: bracket(writeSteps(group), group.length) });
    group = [];
  }
  return writeSteps(groups);
}

/** Steps that fill `from` to `to`, whichever way is shortest, as one element of a sequence */
function writeSpan(events: Step[], from: number, to: number): string {
  const steps: Step[] = [];
  let time = from;
  for (const event of events) {
    if (event.start > time) steps.push({ start: time, end: event.start, token: "~" });
    steps.push(event);
    time = event.end;
  }
  if (time < to) steps.push({ start: time, end: to, token: "~" });
  const ways = [writeSteps(steps)];
  for (const beat of [QUARTER, QUARTER * 1.5]) if ((to - from) % beat === 0) ways.push(writeBeats(steps, beat));
  return bracket(
    ways.reduce((best, way) => (way.length < best.length ? way : best)),
    steps.length
  );
}

/** The bar length that is one cycle. Strudel needs the others to be exact multiples of it. */
function cycleLength(bars: number[]): number {
  const counts = new Map<number, number>();
  for (const bar of bars) counts.set(bar, (counts.get(bar) ?? 0) + 1);
  const [[common]] = [...counts].sort((a, b) => b[1] - a[1]);
  return bars.every((bar) => Number.isInteger((bar * 64) / common)) ? common : 4 * QUARTER;
}

/** One line of events that do not overlap, as a sequence of bars */
function writeLine(events: Step[], bars: number[], cycle: number): string {
  const elements: string[] = [];
  let next = 0;
  let from = 0;
  let to = 0;
  bars.forEach((bar) => {
    to += bar;
    let last = next;
    while (last < events.length && events[last].start < to) last++;
    // A note held over the bar line keeps the bars together, as it would be struck again otherwise
    if (last > next && events[last - 1].end > to) return;
    const weight = (to - from) / cycle;
    elements.push(writeSpan(events.slice(next, last), from, to) + (weight === 1 ? "" : `@${weight}`));
    next = last;
    from = to;
  });

  const repeated: string[] = [];
  for (let i = 0; i < elements.length; ) {
    let count = 1;
    while (elements[i + count] === elements[i]) count++;
    // `!` replaces the weight, so elements that have one are written out
    const weighted = /@[\d.]+$/.test(elements[i]);
    if (count > 1 && !weighted) repeated.push(`${elements[i]}!${count}`);
    else repeated.push(...elements.slice(i, i + count));
    i += count;
  }

  let line = "<";
  let text = "";
  for (const element of repeated) {
    if (line.trim() !== "<" && line.length + element.length > LINE_WIDTH) {
      text += `${line.trimEnd()}\n`;
      line = "    ";
    }
    line += `${element} `;
  }
  return `${text}${line.trimEnd()}>`;
}

/** Spreads notes over as few lines as it takes for none to overlap */
function toVoices(notes: Note[], flats: boolean): Step[][] {
  const names = flats ? FLATS : SHARPS;
  const nameOf = (pitch: number) => names[pitch % 12] + (Math.floor(pitch / 12) - 1);
  const chords = new Map<string, Note[]>();
  for (const note of notes) {
    const key = `${note.start} ${note.end}`;
    chords.set(key, [...(chords.get(key) ?? []), note]);
  }
  const voices: { steps: Step[]; end: number; pitch: number }[] = [];
  const events = [...chords.values()].map((chord) => {
    const pitches = [...new Set(chord.map(({ pitch }) => pitch))].sort((a, b) => a - b);
    return { start: chord[0].start, end: chord[0].end, pitches, top: pitches[pitches.length - 1] };
  });
  events.sort((a, b) => a.start - b.start || b.top - a.top);
  for (const { start, end, pitches, top } of events) {
    // The line that was nearest in pitch, so that a melody stays on one
    const free = voices.filter((voice) => voice.end <= start);
    let voice = free.sort((a, b) => Math.abs(a.pitch - top) - Math.abs(b.pitch - top))[0];
    if (!voice) voices.push((voice = { steps: [], end: 0, pitch: top }));
    const token = pitches.length > 1 ? `[${pitches.map(nameOf).join(",")}]` : nameOf(top);
    voice.steps.push({ start, end, token });
    voice.end = end;
    voice.pitch = top;
  }
  return voices.map(({ steps }) => steps);
}

/** A line for each drum, by the drum machine that has it */
function toDrumLines(notes: Note[], bars: number[]): Map<string, Step[][]> {
  const hits = new Map<string, Set<number>>();
  for (const { start, pitch } of notes) {
    const name = drumName(pitch);
    hits.set(name, (hits.get(name) ?? new Set()).add(start));
  }
  const banks = new Map<string, Step[][]>();
  for (const [name, starts] of hits) {
    let bar = 0;
    let barEnd = bars[0];
    const sorted = [...starts].sort((a, b) => a - b);
    const steps = sorted.map((start, i) => {
      while (start >= barEnd) barEnd += bars[++bar];
      const barStart = barEnd - bars[bar];
      // How long a hit lasts makes no difference to a drum, so it takes up what is left of its beat
      const beatEnd = start + QUARTER - ((start - barStart) % QUARTER);
      return { start, end: Math.min(beatEnd, barEnd, sorted[i + 1] ?? Infinity), token: name };
    });
    const bank = drumBank(name);
    banks.set(bank, [...(banks.get(bank) ?? []), steps]);
  }
  return banks;
}

function gainOf(notes: Note[]): string {
  const velocities = notes.flatMap(({ velocity }) => (velocity === undefined ? [] : [velocity]));
  if (velocities.length === 0) return "";
  return `.gain(${Number((velocities.reduce((sum, each) => sum + each, 0) / velocities.length).toFixed(2))})`;
}

/**
 * Makes text from a file safe in a comment. A line break in it would end the
 * comment, and what follows would run as code.
 */
const comment = (text: string) => `// ${text.replace(/[\s\p{C}\p{Zl}\p{Zp}]+/gu, " ").trim().slice(0, 300)}`;

function writeTrack(track: Track, { bars, flats }: Score, cycle: number): string[] {
  const quote = (lines: Step[][]) => {
    const text = lines.map((line) => writeLine(line, bars, cycle));
    const body = text.join(",\n  ");
    return body.includes("\n") ? `\`\n  ${body}\n\`` : `"${body}"`;
  };
  const gain = gainOf(track.notes);
  if (track.drums) {
    return [...toDrumLines(track.notes, bars)].map(
      ([bank, lines]) => `${comment(track.name)}\n$: s(${quote(lines)})\n  .bank("${bank}")${gain}`
    );
  }
  const sound = PROGRAM_SOUNDS[track.program] ?? FAMILY_SOUNDS[track.program >> 3] ?? FAMILY_SOUNDS[0];
  return [`${comment(track.name)}\n$: note(${quote(toVoices(track.notes, flats))})\n  ${sound}${gain}`];
}

/** The code for a piece that was read from a file called `fileName` */
export function toStrudel(score: Score, fileName: string): string {
  const tracks = score.tracks.filter(({ notes }) => notes.length > 0);
  const count = tracks.reduce((sum, { notes }) => sum + notes.length, 0);
  if (count === 0) throw new Error("There are no notes in this file");
  if (count > MAX_NOTES) throw new Error(`This piece has ${count} notes, which is too many to play as a pattern`);
  const cycle = cycleLength(score.bars);
  const bpm = Number(score.bpm.toFixed(2));
  return [
    [...(score.title ? [score.title] : []), `Imported from ${fileName}`, ...score.notices].map(comment).join("\n"),
    `setcpm(${bpm}/${cycle / QUARTER})`,
    ...tracks.flatMap((track) => writeTrack(track, score, cycle)),
  ].join("\n\n") + "\n";
}
