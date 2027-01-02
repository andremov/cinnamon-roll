// Reads ABC notation, the text format that most folk tune collections use.
// Covers what affects the notes; lyrics, chord names and ornaments are skipped.
import { QUARTER, toScore, type Score, type Sheet, type WrittenBar, type WrittenNote } from "./score";

const WHOLE = 4 * QUARTER;
const STEPS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const ACCIDENTALS: Record<string, number> = { "^": 1, "^^": 2, _: -1, __: -2, "=": 0 };
/** Sharps in the major key of each letter */
const MAJOR: Record<string, number> = { C: 0, D: 2, E: 4, F: -1, G: 1, A: 3, B: 5 };
/** How many sharps fewer each mode has than major */
const MODES: Record<string, number> = { maj: 0, ion: 0, mix: 1, dor: 2, min: 3, m: 3, aeo: 3, phr: 4, loc: 5, lyd: -1 };
/** How many notes' time a tuplet takes */
const TUPLET_TIME: Record<number, number> = { 2: 3, 3: 2, 4: 3, 6: 2, 8: 3 };

/** The number of sharps in a key such as "Am" or "Bb dorian", or minus the number of flats. Null if it names no key. */
function readKey(field: string): number | null {
  if (/^H[Pp]/.test(field)) return 2; // Highland pipes
  if (/^none/.test(field)) return 0;
  const match = /^([A-G])([#b]?)\s*([A-Za-z]{3}|m)?/.exec(field);
  if (!match) return null;
  const [, letter, accidental, mode = "maj"] = match;
  const shift = accidental === "#" ? 7 : accidental === "b" ? -7 : 0;
  return MAJOR[letter] + shift - (MODES[mode.toLowerCase()] ?? 0);
}

/** What a key does to a letter: 1 for sharp, -1 for flat */
function keyAccidental(sharps: number, letter: string): number {
  if (sharps > 0) return "FCGDAEB".indexOf(letter) < sharps ? 1 : 0;
  return "BEADGCF".indexOf(letter) < -sharps ? -1 : 0;
}

function readMeter(field: string): number | null {
  if (/^C/.test(field)) return WHOLE;
  const match = /^\(?([\d+]+)\)?\/(\d+)/.exec(field);
  if (!match) return null;
  const beats = match[1].split("+").reduce((sum, beat) => sum + Number(beat), 0);
  return beats && Number(match[2]) ? Math.round((beats * WHOLE) / Number(match[2])) : null;
}

/** Whether a meter counts in threes */
const isCompound = (field: string) => /^(6|9|12)\/8/.test(field);

function readFraction(field: string): number | null {
  const match = /(\d+)\/(\d+)/.exec(field);
  return match && Number(match[1]) && Number(match[2]) ? (WHOLE * Number(match[1])) / Number(match[2]) : null;
}

/** Quarter notes per minute from a tempo such as "1/4=120", "3/8=80" or "120" */
function readTempo(field: string, unit: number): number | null {
  const plain = field.replace(/"[^"]*"/g, "");
  const speed = /=\s*(\d+)/.exec(plain);
  if (speed) return (Number(speed[1]) * (readFraction(plain) ?? unit)) / QUARTER;
  const bare = /^\s*(\d+)\s*$/.exec(plain);
  return bare ? (Number(bare[1]) * unit) / QUARTER : null;
}

/** What a length such as "3", "/", "//" or "3/2" multiplies by */
function readLength(source: string): number {
  const [, count, slashes, divisor] = /^(\d*)(\/*)(\d*)$/.exec(source)!;
  const by = divisor ? Number(divisor) : 2 ** slashes.length;
  return (count ? Number(count) : 1) / (by || 1);
}

interface Settings {
  sharps: number;
  meter: number;
  /** Whether the meter counts in threes, as 6/8, 9/8 and 12/8 do */
  compound: boolean;
  /** The length of a note without a number */
  unit: number;
  program: number;
}

const NOTE = /^(\^{1,2}|_{1,2}|=)?([A-Ga-g])([,']*)(\d*\/*\d*)/;

/** One voice, which keeps its place while the others are read */
class Voice {
  bars: WrittenBar[] = [];
  notes: WrittenNote[][] = [];
  name = "";
  private current: WrittenNote[] = [];
  private at = 0;
  private length = 0;
  /** Accidentals so far in this bar, by letter */
  private accidentals = new Map<string, number>();
  /** Pitches tied into the next note, by letter and octave, as a tie carries its accidental over a bar line */
  private ties = new Map<string, number>();
  private tuplet = { left: 0, factor: 1 };
  /** The last note or chord, whose length a following > or < changes */
  private last: { notes: WrittenNote[]; length: number } | null = null;
  private nextFactor = 1;
  private repeatStart = false;
  private endings: number[] | undefined;

  constructor(private settings: Settings) {}

  field(name: string, value: string) {
    if (name === "K") this.settings.sharps = readKey(value) ?? this.settings.sharps;
    if (name === "M") {
      this.settings.meter = readMeter(value) ?? this.settings.meter;
      this.settings.compound = isCompound(value);
    }
    if (name === "L") this.settings.unit = readFraction(value) ?? this.settings.unit;
    if (name === "program") this.settings.program = Number(value);
  }

  private endBar(repeatEnd?: number) {
    if (this.length > 0) {
      const { length, endings, repeatStart } = this;
      this.bars.push({ length, nominal: this.settings.meter, endings, repeatStart, repeatEnd });
      this.notes.push(this.current);
      this.repeatStart = false;
    } else if (repeatEnd && this.bars.length) this.bars[this.bars.length - 1].repeatEnd = repeatEnd;
    this.current = [];
    this.at = this.length = 0;
    this.accidentals.clear();
    this.last = null;
  }

  get program() {
    return this.settings.program;
  }

  finish() {
    this.endBar();
    return this;
  }

  private place(pitches: { pitch: number; tied: boolean }[], length: number) {
    const factor = this.nextFactor * (this.tuplet.left > 0 ? this.tuplet.factor : 1);
    if (this.tuplet.left > 0) this.tuplet.left--;
    this.nextFactor = 1;
    const lasts = Math.round(length * factor);
    const notes = pitches.map((note) => ({ ...note, start: this.at, length: lasts }));
    this.current.push(...notes);
    this.last = { notes, length: lasts };
    this.move(lasts);
  }

  private move(by: number) {
    this.at += by;
    this.length = Math.max(this.length, this.at);
  }

  private pitchOf(match: RegExpExecArray, tied: boolean) {
    const [, accidental, name, marks] = match;
    const letter = name.toUpperCase();
    let octave = name === letter ? 5 : 6;
    for (const mark of marks) octave += mark === "'" ? 1 : -1;
    const key = letter + octave;
    if (accidental) this.accidentals.set(letter, ACCIDENTALS[accidental]);
    const shift = this.accidentals.get(letter) ?? keyAccidental(this.settings.sharps, letter);
    const pitch = (!accidental && this.ties.get(key)) || octave * 12 + STEPS[letter] + shift;
    return { key, pitch, tied };
  }

  private setTies(notes: { key: string; pitch: number; tied: boolean }[]) {
    this.ties = new Map(notes.filter(({ tied }) => tied).map(({ key, pitch }) => [key, pitch]));
  }

  /** Reads a line of music. `onVoice` is told about a change of voice within it, and gets the rest of the line. */
  read(line: string, onVoice: (voice: string, rest: string) => void, onField: (name: string, value: string) => void) {
    let rest = line;
    /** Takes what matches off the front of the line */
    const take = (pattern: RegExp) => {
      const match = pattern.exec(rest);
      if (match) rest = rest.slice(match[0].length);
      return match;
    };
    let match: RegExpExecArray | null;
    while (rest) {
      if (take(/^(?:"[^"]*"|![^!]*!|\+[^+\s]+\+|\{[^}]*\})/)) continue; // Chord names, ornaments and grace notes
      if ((match = take(/^\[([A-Za-z]):([^\]]*)\]/))) {
        if (match[1] === "V") return onVoice(match[2].trim(), rest);
        onField(match[1], match[2].trim());
      } else if ((match = take(/^(?:\[\|\]?:*|:+\|*\]?:*|\|+\]?:*)/))) {
        const bar = match[0];
        this.endBar(bar.startsWith(":") ? Math.max(2, /^:+/.exec(bar)![0].length + (bar === "::" ? 0 : 1)) : undefined);
        if (/:|\|\||\]/.test(bar)) this.endings = undefined;
        if (bar.endsWith(":") && bar.length > 1) this.repeatStart = true;
        if ((match = take(/^\s*(?:\[\s*"?)?(\d[\d,-]*)"?/))) this.startEnding(match[1]);
      } else if ((match = take(/^\[(\d[\d,-]*)/))) {
        this.endBar();
        this.startEnding(match[1]);
      } else if ((match = take(/^\[([^\]]*)\](\d*\/*\d*)(\s*-)?/))) {
        this.readChord(match[1], readLength(match[2]), match[3] !== undefined);
      } else if ((match = take(NOTE))) {
        const note = this.pitchOf(match, take(/^\s*-/) !== null);
        this.setTies([note]);
        this.place([{ pitch: note.pitch, tied: note.tied }], readLength(match[4]) * this.settings.unit);
      } else if ((match = take(/^[zx](\d*\/*\d*)/))) {
        this.ties.clear();
        this.place([], readLength(match[1]) * this.settings.unit);
      } else if ((match = take(/^[ZX](\d*)/))) {
        // Rests for whole bars
        for (let left = Math.min(Number(match[1] || 1), 1000); left > 0; left--) {
          this.move(this.settings.meter);
          if (left > 1) this.endBar();
        }
      } else if ((match = take(/^\((\d)(?::(\d*))?(?::(\d*))?/))) {
        const count = Number(match[1]);
        const time = Number(match[2]) || (TUPLET_TIME[count] ?? (this.settings.compound ? 3 : 2));
        if (count) this.tuplet = { left: Number(match[3]) || count, factor: time / count };
      } else if ((match = take(/^(>+|<+)/))) {
        const short = 1 / 2 ** match[1].length;
        const [before, after] = match[1][0] === ">" ? [2 - short, short] : [short, 2 - short];
        if (this.last) {
          const length = Math.round(this.last.length * before);
          for (const note of this.last.notes) note.length = length;
          // Nothing after it has been placed yet
          if (this.length === this.at) this.length += length - this.last.length;
          this.at += length - this.last.length;
          this.nextFactor = after;
        }
      } else if (take(/^&/)) {
        this.at = 0; // Another line of notes over the same bar
      } else rest = rest.slice(1);
    }
  }

  private startEnding(numbers: string) {
    this.endings = numbers.split(",").flatMap((part) => {
      const [from, to = from] = part.split("-").map(Number);
      return from ? Array.from({ length: Math.min(16, Math.max(1, (to || from) - from + 1)) }, (_, i) => from + i) : [];
    });
  }

  private readChord(source: string, factor: number, tied: boolean) {
    const notes: (ReturnType<Voice["pitchOf"]> & { length: number })[] = [];
    for (let rest = source; rest; ) {
      const match = NOTE.exec(rest);
      rest = rest.slice(match ? match[0].length : 1);
      if (match) notes.push({ ...this.pitchOf(match, tied || rest.startsWith("-")), length: readLength(match[4]) });
    }
    if (notes.length === 0) return;
    this.setTies(notes);
    this.place(
      notes.map(({ pitch, tied }) => ({ pitch, tied })),
      // The first note says how long the whole chord is
      notes[0].length * factor * this.settings.unit
    );
  }
}

export function readAbc(source: string): Score {
  const notices: string[] = [];
  let title: string | undefined;
  let bpm: number | undefined;
  let tempoField: string | undefined;
  let unitSet = false;
  let inBody = false;
  const settings: Settings = { sharps: 0, meter: WHOLE, compound: false, unit: WHOLE / 8, program: 0 };
  const voices = new Map<string, Voice>();
  const names = new Map<string, string>();
  let current: string | null = null;

  const voice = () => {
    // Music before any voice is named belongs to the first one
    current ??= voices.keys().next().value ?? "1";
    let found = voices.get(current);
    if (!found) voices.set(current, (found = new Voice({ ...settings })));
    return found;
  };
  const selectVoice = (field: string) => {
    current = field.split(/\s/)[0];
    const name = /(?:name|nm)\s*=\s*"([^"]*)"/.exec(field)?.[1];
    if (name) names.set(current, name);
    if (inBody) voice();
  };
  const onField = (name: string, value: string) => {
    if (name === "Q") {
      if (bpm === undefined) bpm = readTempo(value, settings.unit) ?? undefined;
      else notices[0] ??= "The tempo changes during this piece. Here it stays the same throughout.";
    } else if (name === "V") selectVoice(value);
    else voice().field(name, value);
  };
  const readMusic = (line: string) =>
    voice().read(line, (field, rest) => {
      selectVoice(field);
      readMusic(rest);
    }, onField);

  for (const raw of source.split(/\r\n?|\n/)) {
    const program = /^%%MIDI\s+program\s+(?:\d+\s+)?(\d+)/.exec(raw)?.[1];
    if (program && Number(program) < 128) {
      if (inBody) voice().field("program", program);
      else settings.program = Number(program);
    }
    const line = raw.replace(/(^|[^\\])%.*$/, "$1").trim();
    // A note can come right before a repeat sign, as in "D:|"
    const field = /^([A-Za-z]):(?![|:])\s*(.*)$/.exec(line);
    if (!field) {
      if (inBody) readMusic(line);
      continue;
    }
    const [, name, value] = field;
    if (name === "X" && inBody) {
      notices.push("This file holds more than one tune. Only the first was imported.");
      break;
    }
    if (inBody) {
      if (/[KMLQV]/.test(name)) onField(name, value);
      continue;
    }
    if (name === "T") title ??= value;
    if (name === "Q") tempoField = value;
    if (name === "V") selectVoice(value);
    if (name === "M") {
      settings.meter = readMeter(value) ?? settings.meter;
      settings.compound = isCompound(value);
      if (!unitSet) settings.unit = settings.meter < WHOLE * 0.75 ? WHOLE / 16 : WHOLE / 8;
    }
    if (name === "L") {
      unitSet = true;
      settings.unit = readFraction(value) ?? settings.unit;
    }
    if (name === "K") {
      settings.sharps = readKey(value) ?? 0;
      if (tempoField !== undefined) bpm = readTempo(tempoField, settings.unit) ?? undefined;
      inBody = true;
      current = null;
    }
  }
  if (!inBody) throw new Error("This is not ABC notation: it has no K: line");

  const bars: WrittenBar[] = [];
  const parts: Sheet["parts"] = [];
  for (const [id, each] of voices) {
    each.finish();
    each.bars.forEach((bar, i) => {
      if (!bars[i]) bars[i] = bar;
      else bars[i].length = Math.max(bars[i].length, bar.length);
    });
    const name = names.get(id) ?? (voices.size > 1 ? `Voice ${id}` : "Melody");
    parts.push({ name, program: each.program, drums: false, bars: each.notes });
  }
  return toScore({ title, bpm: bpm ?? 120, bars, parts, flats: settings.sharps < 0, notices });
}
