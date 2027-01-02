// What every kind of imported file is read into, before toStrudel.ts writes it
// as code. Times are whole numbers of ticks.

/** Ticks in a quarter note. Divides evenly into 128th notes, and into 3, 5, 7 and 9. */
export const QUARTER = 10080;

export interface Note {
  start: number;
  end: number;
  /** MIDI note number. For drums, the General MIDI drum. */
  pitch: number;
  /** 0 to 1, if the file says */
  velocity?: number;
}

export interface Track {
  name: string;
  /** General MIDI instrument, from 0 */
  program: number;
  drums: boolean;
  notes: Note[];
}

export interface Score {
  title?: string;
  /** Quarter notes per minute */
  bpm: number;
  /** How long each bar is, in order. Together they cover every note. */
  bars: number[];
  tracks: Track[];
  /** Whether the black keys are flats in this key */
  flats: boolean;
  /** What could not be carried over, in sentences for the person */
  notices: string[];
}

/** A note as written in a bar, before repeats are played out and ties joined */
export interface WrittenNote {
  /** From the start of the bar */
  start: number;
  length: number;
  pitch: number;
  /** Tied to the next note of the same pitch */
  tied: boolean;
}

export interface WrittenBar {
  /** How long the bar lasts, which a pickup makes shorter than its time signature */
  length: number;
  /** How long its time signature says it is */
  nominal: number;
  repeatStart?: boolean;
  /** Set where a repeat ends, to how many times it is played in all */
  repeatEnd?: number;
  /** The passes that play this bar, if it is under a numbered ending */
  endings?: number[];
}

export interface Sheet extends Omit<Score, "bars" | "tracks"> {
  bars: WrittenBar[];
  parts: (Omit<Track, "notes"> & { bars: WrittenNote[][] })[];
}

/** The bars in the order they are played */
export function playOrder(bars: WrittenBar[]): number[] {
  const order: number[] = [];
  let sectionStart = 0;
  let pass = 1;
  let inEnding = false;
  for (let i = 0; i < bars.length; ) {
    const { repeatStart, repeatEnd, endings } = bars[i];
    if ((repeatStart && i !== sectionStart) || (inEnding && !endings)) {
      sectionStart = i;
      pass = 1;
    }
    inEnding = endings !== undefined;
    if (endings && !endings.includes(pass)) {
      i++;
      continue;
    }
    order.push(i);
    if (repeatEnd) {
      let another = pass < repeatEnd;
      for (let j = i; !another && bars[j]?.endings; j++) another = bars[j].endings!.includes(pass + 1);
      if (another) {
        pass++;
        inEnding = false;
        i = sectionStart;
        continue;
      }
      sectionStart = i + 1;
      pass = 1;
    }
    i++;
  }
  return order;
}

/** Plays out the repeats and joins tied notes */
export function toScore({ bars, parts, ...rest }: Sheet): Score {
  const order = playOrder(bars);
  const lengths: number[] = [];
  const starts: number[] = [];
  let time = 0;
  /** How much of a bar that was cut short, by a repeat or a pickup, is still to come */
  let missing = 0;
  order.forEach((index, i) => {
    const { length, nominal } = bars[index];
    const short = nominal - length;
    if (i === 0 && short > 0) {
      // A pickup goes at the end of a whole bar
      time = short;
      lengths.push(nominal);
    } else if (missing > 0 && length === missing) {
      lengths[lengths.length - 1] += length;
      missing = 0;
    } else {
      lengths.push(length);
      missing = Math.max(0, short);
    }
    starts.push(time);
    time += length;
  });
  if (missing > 0) lengths[lengths.length - 1] += missing;

  const tracks = parts.map(({ bars: written, ...part }) => {
    const notes: Note[] = [];
    /** Notes waiting for the one they are tied to, by pitch */
    const open = new Map<number, Note>();
    order.forEach((index, i) => {
      for (const { start, length, pitch, tied } of [...(written[index] ?? [])].sort((a, b) => a.start - b.start)) {
        const from = starts[i] + start;
        const before = open.get(pitch);
        open.delete(pitch);
        let note: Note;
        if (before?.end === from) {
          note = before;
          note.end += length;
        } else {
          note = { start: from, end: from + length, pitch };
          notes.push(note);
        }
        if (tied) open.set(pitch, note);
      }
    });
    return { ...part, notes };
  });
  return { ...rest, bars: lengths, tracks };
}
