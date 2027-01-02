// Reads MusicXML, which notation programs such as MuseScore, Sibelius, Finale
// and Dorico export, as plain .musicxml or zipped .mxl
import { QUARTER, toScore, type Score, type Sheet, type WrittenBar, type WrittenNote } from "./score";

const STEPS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const QUARTERS_IN: Record<string, number> = { whole: 4, half: 2, quarter: 1, eighth: 0.5, "16th": 0.25 };
const SNARE = 38;

/** The text of the first element at `path` below another */
const text = (element: Element, path: string) => element.querySelector(`:scope > ${path}`)?.textContent?.trim();
/** The same as a number, or undefined if there is none */
function number(element: Element, path: string): number | undefined {
  const value = text(element, path);
  return value && Number.isFinite(Number(value)) ? Number(value) : undefined;
}

export function parseXml(source: string): Document {
  const doc = new DOMParser().parseFromString(source, "application/xml");
  if (doc.querySelector("parsererror")) throw new Error("This file is not valid XML");
  return doc;
}

function readPartInfo(info: Element | undefined) {
  const instruments = [...(info?.querySelectorAll(":scope > midi-instrument") ?? [])];
  return {
    name: info && (text(info, "part-name") || text(info, "part-abbreviation")),
    program: ((instruments[0] && number(instruments[0], "midi-program")) ?? 1) - 1,
    drums: instruments.some((instrument) => number(instrument, "midi-channel") === 10),
    /** The drum that each instrument of a percussion part stands for */
    drumPitches: new Map(
      instruments.map((instrument) => [
        instrument.getAttribute("id"),
        (number(instrument, "midi-unpitched") ?? SNARE + 1) - 1,
      ])
    ),
  };
}

/** The bars that do not add up in a scan, in the person's words */
function describeDoubtful(numbers: string[]): string {
  const shown = numbers.slice(0, 30).join(", ");
  const more = numbers.length > 30 ? ` and ${numbers.length - 30} more` : "";
  return `The rhythm did not add up in bar ${shown}${more}, so check those first.`;
}

/**
 * Reads a score. One that was `scanned` can have misread rhythms, so there every
 * bar is held to its time signature, which keeps a mistake from moving the rest.
 */
export function readMusicXml(source: string, { scanned = false } = {}): Score {
  const root = parseXml(source).documentElement;
  if (root.localName === "score-timewise") {
    throw new Error("This MusicXML file is ordered by bar (score-timewise). Export it again as score-partwise.");
  }
  if (root.localName !== "score-partwise") throw new Error("This XML file is not MusicXML");

  const partInfo = new Map([...root.querySelectorAll("part-list > score-part")].map((info) => [info.id, info]));
  const tempos: number[] = [];
  const bars: WrittenBar[] = [];
  const parts: Sheet["parts"] = [];
  const notices: string[] = [];
  const doubtful = new Set<string>();
  let fifths: number | undefined;

  root.querySelectorAll(":scope > part").forEach((part, partIndex) => {
    const info = readPartInfo(partInfo.get(part.id));
    const name = info.name || `Part ${partIndex + 1}`;
    /** The notes of each staff, by bar */
    const staves = new Map<number, WrittenNote[][]>();
    let divisions = 1;
    let transpose = 0;
    let nominal = 4 * QUARTER;
    let endings: number[] | undefined;
    let unpitched = false;

    part.querySelectorAll(":scope > measure").forEach((measure, barIndex) => {
      let at = 0;
      let length = 0;
      let chordStart = 0;
      let repeatStart = false;
      let repeatEnd: number | undefined;
      let endingStops = false;
      const ticks = (element: Element) => Math.round(((number(element, "duration") ?? 0) / divisions) * QUARTER);

      for (const item of measure.children) {
        switch (item.localName) {
          case "attributes": {
            divisions = number(item, "divisions") || divisions;
            fifths ??= number(item, "key > fifths");
            const shift = item.querySelector(":scope > transpose");
            if (shift) transpose = (number(shift, "chromatic") ?? 0) + 12 * (number(shift, "octave-change") ?? 0);
            const beats = text(item, "time > beats");
            const beatType = number(item, "time > beat-type");
            if (beats && beatType) {
              // Can be a sum, such as 3+2
              const count = beats.split("+").reduce((sum, beat) => sum + Number(beat), 0);
              if (count > 0) nominal = Math.round((count * 4 * QUARTER) / beatType);
            }
            break;
          }
          case "backup":
            at = Math.max(0, at - ticks(item));
            break;
          case "forward":
            at += ticks(item);
            break;
          case "direction":
          case "sound": {
            const sound = item.localName === "sound" ? item : item.querySelector("sound[tempo]");
            const metronome = item.querySelector("metronome");
            const marked = metronome && Number(text(metronome, "per-minute"));
            const unit = metronome && QUARTERS_IN[text(metronome, "beat-unit") ?? ""];
            const dotted = metronome?.querySelector("beat-unit-dot") ? 1.5 : 1;
            const tempo = Number(sound?.getAttribute("tempo")) || (marked && unit ? marked * unit * dotted : 0);
            if (tempo > 0) tempos.push(tempo);
            const jump = sound && ["dacapo", "dalsegno", "tocoda"].some((name) => sound.hasAttribute(name));
            if (jump && notices.length === 0) {
              notices.push("Jumps such as D.C., D.S. and Coda were left out. Plain repeats are played out.");
            }
            break;
          }
          case "barline": {
            const ending = item.querySelector(":scope > ending");
            if (ending?.getAttribute("type") === "start") {
              endings = (ending.getAttribute("number") ?? "1").split(/[\s,]+/).map(Number).filter(Boolean);
            } else if (ending) endingStops = true;
            const repeat = item.querySelector(":scope > repeat");
            if (repeat?.getAttribute("direction") === "forward") repeatStart = true;
            else if (repeat) repeatEnd = Math.min(16, Number(repeat.getAttribute("times")) || 2);
            break;
          }
          case "note": {
            // Neither takes up any time
            if (item.querySelector(":scope > grace, :scope > cue")) break;
            const duration = ticks(item);
            const start = item.querySelector(":scope > chord") ? chordStart : at;
            chordStart = start;
            at = Math.max(at, start + duration);
            const step = text(item, "pitch > step");
            const drum = item.querySelector(":scope > unpitched");
            if ((step || drum) && duration > 0) {
              const instrument = item.querySelector(":scope > instrument")?.getAttribute("id") ?? null;
              const written = () =>
                12 * ((number(item, "pitch > octave") ?? 4) + 1) +
                STEPS[step!] +
                Math.round(number(item, "pitch > alter") ?? 0) +
                transpose;
              if (drum) unpitched = true;
              const pitch = drum ? (info.drumPitches.get(instrument) ?? SNARE) : written();
              const staff = number(item, "staff") ?? 1;
              if (!staves.has(staff)) staves.set(staff, []);
              (staves.get(staff)![barIndex] ??= []).push({
                start,
                length: duration,
                pitch,
                tied: item.querySelector(':scope > tie[type="start"]') !== null,
              });
            }
          }
        }
        length = Math.max(length, at);
      }

      // Pickups are short, and so is the bar before one is repeated. Elsewhere rests may have been left out.
      const mayBeShort = barIndex === 0 || repeatEnd !== undefined || measure.getAttribute("implicit") === "yes";
      const shortened = mayBeShort && length > 0 && length < nominal;
      if (scanned && length !== nominal && !shortened && length > 0) {
        doubtful.add(measure.getAttribute("number") || String(barIndex + 1));
      }
      if (scanned && length > nominal) {
        for (const [staff, staffBars] of staves) {
          const fitting = (staffBars[barIndex] ?? []).filter(({ start }) => start < nominal);
          for (const note of fitting) note.length = Math.min(note.length, nominal - note.start);
          staves.get(staff)![barIndex] = fitting;
        }
        length = nominal;
      }
      const lasts = length > nominal || shortened ? length : nominal;
      const bar = (bars[barIndex] ??= { length: 0, nominal });
      // A part can leave out its rests, so the fullest one decides
      bar.length = Math.max(bar.length, lasts);
      bar.repeatStart ||= repeatStart;
      bar.repeatEnd ??= repeatEnd;
      bar.endings ??= endings;
      if (endingStops) endings = undefined;
    });

    const sorted = [...staves].sort(([a], [b]) => a - b);
    for (const [staff, notes] of sorted) {
      parts.push({
        name: sorted.length > 1 ? `${name}, staff ${staff}` : name,
        program: info.program,
        drums: info.drums || unpitched,
        bars: notes,
      });
    }
  });

  if (new Set(tempos).size > 1) notices.push("The tempo changes during this piece. Here it stays the same throughout.");
  if (scanned) {
    notices.unshift("Read from a scan by Audiveris, which makes mistakes. Compare it with the original.");
    if (doubtful.size > 0) notices.push(describeDoubtful([...doubtful]));
  }
  return toScore({
    title: text(root, "work > work-title") || text(root, "movement-title"),
    bpm: tempos[0] ?? 120,
    bars,
    parts,
    flats: (fifths ?? 0) < 0,
    notices,
  });
}
