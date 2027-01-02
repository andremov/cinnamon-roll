// Reads Standard MIDI Files. These hold performances more than sheet music, so
// the notes are moved onto a grid that can be written down.
import { QUARTER, type Note, type Score, type Track } from "./score";

const FAMILIES = [
  "Piano",
  "Chromatic percussion",
  "Organ",
  "Guitar",
  "Bass",
  "Strings",
  "Ensemble",
  "Brass",
  "Reed",
  "Pipe",
  "Synth lead",
  "Synth pad",
  "Synth effects",
  "World",
  "Percussion",
  "Sound effects",
];
const DRUM_CHANNEL = 9;

/** Ways to divide a quarter note, plainest first */
const DIVISIONS = [1, 2, 3, 4, 6, 8, 5, 7, 12, 16, 24];
/** The ones to consider for notes that are not exactly on any of them */
const LOOSE_DIVISIONS = [1, 2, 3, 4, 6, 8];

/** The division of a beat that suits these positions, which are from 0 to 1 */
function divisionFor(positions: number[]): number {
  const error = (at: number, division: number) => Math.abs(at * division - Math.round(at * division)) / division;
  const exact = DIVISIONS.find((division) => positions.every((at) => error(at, division) < 0.01));
  if (exact) return exact;
  // Finer divisions always fit better, so they have to be worth it
  const cost = (division: number) =>
    positions.reduce((sum, at) => sum + error(at, division), 0) / positions.length + division * 0.005;
  return LOOSE_DIVISIONS.reduce((best, division) => (cost(division) < cost(best) ? division : best));
}

/** Moves notes, timed in quarters, onto a grid in ticks */
export function quantize(notes: Note[]): Note[] {
  const beats = new Map<number, number[]>();
  for (const { start } of notes) {
    const beat = Math.floor(start);
    beats.set(beat, [...(beats.get(beat) ?? []), start - beat]);
  }
  const divisions = new Map([...beats].map(([beat, positions]) => [beat, divisionFor(positions)]));
  const snap = (time: number, division: number) => Math.round(Math.round(time * division) * (QUARTER / division));

  const taken = new Set<string>();
  return notes.flatMap((note) => {
    const start = snap(note.start, divisions.get(Math.floor(note.start))!);
    const key = `${start} ${note.pitch}`;
    if (taken.has(key)) return [];
    taken.add(key);
    // Notes are let go early more often than they are written short
    const near = divisions.get(Math.floor(note.end)) ?? divisions.get(Math.floor(note.start))!;
    const division = near === 3 ? 6 : Math.max(near, 4);
    const end = snap(note.end, division);
    return [{ ...note, start, end: end > start ? end : start + Math.round(QUARTER / division) }];
  });
}

interface Change<T> {
  time: number;
  value: T;
}

/** The tempo that most of the piece is played at, or else its average */
function mainTempo(tempos: Change<number>[], end: number): number {
  const minutes = new Map<number, number>();
  let total = 0;
  tempos.forEach(({ time, value }, i) => {
    const quarters = Math.max(0, Math.min(tempos[i + 1]?.time ?? end, end) - time);
    minutes.set(value, (minutes.get(value) ?? 0) + quarters / value);
    total += quarters / value;
  });
  const [main] = [...minutes].sort((a, b) => b[1] - a[1]);
  return main[1] * 2 >= total ? main[0] : end / total;
}

/** Bar lengths in ticks that reach at least `end` */
function barsUntil(end: number, signatures: Change<number>[]): number[] {
  const bars: number[] = [];
  let time = 0;
  let current = 0;
  while (time < end || bars.length === 0) {
    while (signatures[current + 1]?.time <= time) current++;
    // A new time signature starts a new bar
    const next = signatures[current + 1]?.time ?? Infinity;
    bars.push(Math.min(signatures[current].value, next - time));
    time += bars[bars.length - 1];
  }
  return bars;
}

/** Changes in order, starting at 0. Of several at the same time the last one counts. */
function timeline<T>(changes: Change<T>[], initial: T): Change<T>[] {
  const byTime = new Map<number, T>([[0, initial]]);
  for (const { time, value } of changes) byTime.set(time, value);
  return [...byTime].map(([time, value]) => ({ time, value })).sort((a, b) => a.time - b.time);
}

export function readMidi(bytes: Uint8Array): Score {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (tag(0) !== "MThd" || bytes.length < 14) throw new Error("This is not a MIDI file");
  if (view.getUint16(8) === 2) throw new Error("This MIDI file holds separate patterns (format 2), which cannot be imported");
  const division = view.getUint16(12);
  // Files timed in seconds have no beats, so a quarter is half a second, as at 120 bpm
  const perQuarter = division & 0x8000 ? ((256 - (division >> 8)) * (division & 0xff)) / 2 : division;
  if (!perQuarter) throw new Error("This MIDI file does not say how long a beat is");

  const tempos: Change<number>[] = [];
  const signatures: Change<number>[] = [];
  let flats = false;
  let title: string | undefined;
  const tracks: Track[] = [];

  let trackIndex = 0;
  for (let at = 8 + view.getUint32(4); at + 8 <= bytes.length; ) {
    const body = at + 8;
    const end = Math.min(body + view.getUint32(at + 4), bytes.length);
    if (tag(at) === "MTrk") readTrack(body, end, trackIndex++);
    at = end;
  }

  function readTrack(at: number, end: number, index: number) {
    const byte = () => (at < end ? bytes[at++] : 0);
    const variableLength = () => {
      let value = 0;
      for (let i = 0; i < 4; i++) {
        const next = byte();
        value = value * 128 + (next & 0x7f);
        if (next < 0x80) break;
      }
      return value;
    };
    let ticks = 0;
    let status = 0;
    let name = "";
    const channels = new Map<number, Track>();
    const programs = new Map<number, number>();
    /** Notes that are held down, by channel and pitch, oldest first */
    const held = new Map<number, Note[]>();

    while (at < end) {
      ticks += variableLength();
      const time = ticks / perQuarter;
      // Without a status byte, the last one still counts
      if (bytes[at] >= 0x80) status = byte();
      if (status === 0xff) {
        const type = byte();
        const length = variableLength();
        const data = bytes.subarray(at, Math.min(at + length, end));
        at += length;
        if (type === 0x2f) break;
        if (type === 0x03 && !name) name = new TextDecoder().decode(data).trim();
        if (type === 0x51 && data.length >= 3) {
          const micros = (data[0] << 16) | (data[1] << 8) | data[2];
          if (micros) tempos.push({ time, value: Math.round(6e9 / micros) / 100 });
        }
        if (type === 0x58 && data.length >= 2 && data[0]) {
          signatures.push({
            time: Math.round(time * QUARTER),
            value: Math.max(1, Math.round((data[0] * 4 * QUARTER) / 2 ** data[1])),
          });
        }
        if (type === 0x59 && data.length >= 1) flats = data[0] > 127;
        continue;
      }
      if (status === 0xf0 || status === 0xf7) {
        const length = variableLength();
        at += length;
        continue;
      }
      if (status < 0x80 || status > 0xef) throw new Error("This MIDI file is damaged");
      const channel = status & 0xf;
      const kind = status & 0xf0;
      const first = byte();
      const second = kind === 0xc0 || kind === 0xd0 ? 0 : byte();
      const key = channel * 128 + first;
      if (kind === 0xc0) {
        programs.set(channel, first);
      } else if (kind === 0x90 && second > 0) {
        let track = channels.get(channel);
        if (!track) {
          track = { name: "", program: programs.get(channel) ?? 0, drums: channel === DRUM_CHANNEL, notes: [] };
          channels.set(channel, track);
        }
        const note = { start: time, end: -1, pitch: first, velocity: second / 127 };
        track.notes.push(note);
        held.set(key, [...(held.get(key) ?? []), note]);
      } else if (kind === 0x80 || kind === 0x90) {
        const note = held.get(key)?.shift();
        if (note) note.end = time;
      }
    }
    for (const note of [...held.values()].flat()) note.end = ticks / perQuarter;
    if (index === 0 && name && channels.size === 0) title = name;
    for (const [channel, track] of channels) {
      const family = track.drums ? "Drums" : FAMILIES[track.program >> 3];
      track.name = channels.size === 1 && name ? name : `${family} (channel ${channel + 1})`;
      tracks.push(track);
    }
  }

  const length = Math.max(0, ...tracks.map(({ notes }) => notes.reduce((last, note) => Math.max(last, note.end), 0)));
  const tempoMap = timeline(tempos, 120).filter(({ time }) => time === 0 || time < length);
  const notices = [];
  if (new Set(tempoMap.map(({ value }) => value)).size > 1) {
    notices.push("The tempo changes during this piece. Here it stays the same throughout.");
  }
  for (const track of tracks) track.notes = quantize(track.notes);
  const end = tracks.reduce((last, { notes }) => notes.reduce((max, note) => Math.max(max, note.end), last), 0);
  return {
    title,
    bpm: length > 0 ? mainTempo(tempoMap, length) : 120,
    bars: barsUntil(end, timeline(signatures, 4 * QUARTER)),
    tracks,
    flats,
    notices,
  };
}
