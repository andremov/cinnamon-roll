// Draws a score with VexFlow. Loaded only when the sheet music is opened, since
// VexFlow brings its own music fonts.
import {
  Accidental,
  Beam,
  Dot,
  Formatter,
  Fraction,
  Renderer,
  Stave,
  StaveConnector,
  StaveNote,
  StaveTie,
  Stem,
  Tuplet,
  Voice,
} from "vexflow/bravura";
import type { Clef, Score, ScoreItem, ScoreNote } from "./score";

/** A line of music, and where in it each moment is */
export interface ScoreSystem {
  top: number;
  height: number;
  /** In playing order, `time` in bars from the start of the score */
  points: { time: number; x: number }[];
}

const SCALE = 0.85;
/** Room for the instrument names */
const LABEL_WIDTH = 92;
const LABEL_LENGTH = 14;
const MARGIN = 10;
const MIN_BAR_WIDTH = 110;
const LINE_GAP = 10;
/** From the top line of a stave to its bottom line */
const STAVE_HEIGHT = LINE_GAP * 4;
/** Room above and below a stave for stems and tuplet numbers */
const STAVE_ROOM = 34;
const SYSTEM_GAP = 12;
/** From the left of a note to the middle of its head */
const HEAD_MIDDLE = 6;

const CLEFS: Record<Clef, { type: string; annotation?: string; octaves: number }> = {
  "treble-8va": { type: "treble", annotation: "8va", octaves: -1 },
  treble: { type: "treble", octaves: 0 },
  bass: { type: "bass", octaves: 0 },
  "bass-8vb": { type: "bass", annotation: "8vb", octaves: 1 },
  percussion: { type: "percussion", octaves: 0 },
};

const DURATIONS: Record<number, string> = { 1: "w", 2: "h", 4: "q", 8: "8", 16: "16", 32: "32", 64: "64" };

interface DrawnNote {
  /** In bars from the start of the score */
  time: number;
  source: ScoreNote;
  note: StaveNote;
}

interface DrawnBar {
  voices: Voice[];
  notes: DrawnNote[][];
  beams: Beam[];
  tuplets: Tuplet[];
}

function restKey(clef: Clef, voice: number, voices: number): string {
  const [upper, middle, lower] = CLEFS[clef].type === "bass" ? ["a/3", "d/3", "g/2"] : ["g/5", "b/4", "d/4"];
  return voices === 1 ? middle : voice === 0 ? upper : lower;
}

function drawNote(source: ScoreNote, clef: Clef, rest: string, stemDirection: number | undefined): StaveNote {
  const { type, octaves } = CLEFS[clef];
  const isRest = source.pitches.length === 0;
  const keys = source.pitches.map(({ key }) => {
    const [name, octave, head] = key.split("/");
    return [name, Number(octave) + octaves, ...(head ? [head] : [])].join("/");
  });
  const note = new StaveNote({
    keys: isRest ? [rest] : keys,
    duration: DURATIONS[1 / source.duration] + (isRest ? "r" : ""),
    dots: source.dotted ? 1 : 0,
    clef: type,
    ...(stemDirection === undefined ? { autoStem: true } : { stemDirection }),
  });
  if (source.dotted) Dot.buildAndAttach([note], { all: true });
  return note;
}

function buildBar(voices: ScoreItem[][], bar: number, clef: Clef, key: string): DrawnBar {
  const drawn: DrawnBar = { voices: [], notes: [], beams: [], tuplets: [] };
  voices.forEach((items, index) => {
    const stemDirection =
      voices.length > 1 ? (index === 0 ? Stem.UP : Stem.DOWN) : clef === "percussion" ? Stem.UP : undefined;
    const rest = restKey(clef, index, voices.length);
    const notes: DrawnNote[] = [];
    for (const item of items) {
      const sources = "count" in item ? item.notes : [item];
      const made = sources.map((source) => ({
        time: bar + source.at,
        source,
        note: drawNote(source, clef, rest, stemDirection),
      }));
      notes.push(...made);
      if ("count" in item) {
        drawn.tuplets.push(
          new Tuplet(
            made.map(({ note }) => note),
            {
              numNotes: item.count,
              notesOccupied: item.inTimeOf,
              ratioed: false,
              location: stemDirection === Stem.DOWN ? Tuplet.LOCATION_BOTTOM : Tuplet.LOCATION_TOP,
            }
          )
        );
      }
    }
    const staveNotes = notes.map(({ note }) => note);
    drawn.beams.push(...Beam.generateBeams(staveNotes, { groups: [new Fraction(1, 4)], stemDirection }));
    // Soft, since rounding in tuplets must not stop the whole page
    drawn.voices.push(new Voice({ numBeats: 4, beatValue: 4 }).setMode(Voice.Mode.SOFT).addTickables(staveNotes));
    drawn.notes.push(notes);
  });
  if (clef !== "percussion") Accidental.applyAccidentals(drawn.voices, key);
  return drawn;
}

/** Room that notes need above and below the lines of their stave */
function roomFor(bars: DrawnBar[]): { above: number; below: number } {
  const lines = bars.flatMap(({ notes }) => notes.flat().flatMap(({ note }) => note.getKeyProps().map(({ line }) => line)));
  return {
    above: STAVE_ROOM + Math.max(0, ...lines.map((line) => line - 5)) * LINE_GAP,
    below: STAVE_ROOM + Math.max(0, ...lines.map((line) => 1 - line)) * LINE_GAP,
  };
}

/** Ties between the notes of one stave. `lines` says which line of music each bar is on. */
function findTies(bars: DrawnBar[], lines: number[]): StaveTie[] {
  const ties: StaveTie[] = [];
  const all = bars.map(({ notes }) => notes.flat());
  bars.forEach(({ notes }, bar) => {
    notes.forEach((voice, voiceIndex) => {
      const add = (tied: ConstructorParameters<typeof StaveTie>[0]) => {
        const tie = new StaveTie(tied);
        // Where there are two voices, ties curve away from the other one
        if (notes.length > 1) tie.setDirection(voiceIndex === 0 ? -1 : 1);
        ties.push(tie);
      };
      voice.forEach(({ source, note }, index) => {
        if (source.tied) {
          const indexes = source.pitches.map((_, pitch) => pitch);
          add({ firstNote: note, lastNote: voice[index + 1].note, firstIndexes: indexes, lastIndexes: indexes });
        }
        source.pitches.forEach(({ key, tieIn, tieOut }, pitch) => {
          const isSame = (other: ScoreNote["pitches"][number]) => other.key === key && other.tieIn;
          const sameLine = lines[bar + 1] === lines[bar];
          const next = tieOut && all[bar + 1]?.find((other) => other.source.pitches.some(isSame));
          if (next && sameLine) {
            add({
              firstNote: note,
              lastNote: next.note,
              firstIndexes: [pitch],
              lastIndexes: [next.source.pitches.findIndex(isSame)],
            });
          } else if (tieOut) {
            add({ firstNote: note, firstIndexes: [pitch] });
          }
          if (tieIn && (bar === 0 || lines[bar - 1] !== lines[bar])) {
            add({ lastNote: note, lastIndexes: [pitch] });
          }
        });
      });
    });
  });
  return ties;
}

/** Shares out the bars evenly over lines of music: all on one, or half as many on each until they fit */
function breakLines(widths: number[], width: number): number[][] {
  let perLine = widths.length;
  const split = () => {
    const lines: number[][] = [];
    for (let bar = 0; bar < widths.length; bar += perLine) {
      lines.push(widths.slice(bar, bar + perLine).map((_, index) => bar + index));
    }
    return lines;
  };
  const tooWide = (line: number[]) => line.reduce((sum, bar) => sum + widths[bar], 0) > width;
  while (perLine > 1 && split().some(tooWide)) perLine = Math.ceil(perLine / 2);
  return split();
}

/** VexFlow measures its glyphs, which goes wrong before its fonts are in */
export const fontsReady = (): Promise<unknown> =>
  Promise.all(["Bravura", "Academico"].map((font) => document.fonts.load(`30px ${font}`)));

/** Draws the score in `container`, replacing what was there. Says where the music is, for the playhead. */
export function engrave(container: HTMLDivElement, score: Score, fullWidth: number): ScoreSystem[] {
  container.replaceChildren();
  const bars = score.staves[0]?.bars.length ?? 0;
  if (bars === 0) return [];
  const staves = score.staves.map(({ clef, bars, name }) => {
    const drawn = bars.map((voices, bar) => buildBar(voices, bar, clef, score.key));
    return { name, clef, drawn, room: roomFor(drawn) };
  });

  const addHead = (stave: Stave, clef: Clef, first: boolean) => {
    const { type, annotation } = CLEFS[clef];
    stave.addClef(type, "default", annotation);
    if (clef !== "percussion") stave.addKeySignature(score.key);
    if (first) stave.addTimeSignature("4/4");
  };
  // Every bar's voices are laid out together, so that the staves line up
  const formatters = Array.from({ length: bars }, (_, bar) => {
    const formatter = new Formatter();
    staves.forEach(({ drawn }) => formatter.joinVoices(drawn[bar].voices));
    const voices = staves.flatMap(({ drawn }) => drawn[bar].voices);
    const width = Math.max(MIN_BAR_WIDTH, formatter.preCalculateMinTotalWidth(voices) * 1.25 + 30);
    return { formatter, voices, width };
  });
  const headWidth = Math.max(
    ...staves.map(({ clef }) => {
      const stave = new Stave(0, 0, 400);
      addHead(stave, clef, true);
      return stave.getNoteStartX();
    })
  );
  const widths = formatters.map(({ width }) => width);
  const width = fullWidth / SCALE;
  const lineWidth = width - LABEL_WIDTH - MARGIN - headWidth;
  const lines = breakLines(widths, lineWidth);
  const lineOfBar = lines.flatMap((line, index) => line.map(() => index));

  const systemHeight = staves.reduce((sum, { room }) => sum + room.above + STAVE_HEIGHT + room.below, 0);
  // A bar that is too wide for the pane makes the page wider, and the pane scrolls
  const pageWidth = Math.max(width, LABEL_WIDTH + MARGIN + headWidth + Math.max(...widths));
  const renderer = new Renderer(container, Renderer.Backends.SVG);
  renderer.resize(pageWidth * SCALE, (systemHeight + SYSTEM_GAP) * lines.length * SCALE);
  const context = renderer.getContext();
  context.scale(SCALE, SCALE);

  const systems = lines.map((line, index): ScoreSystem => {
    const top = index * (systemHeight + SYSTEM_GAP);
    const natural = line.reduce((sum, bar) => sum + widths[bar], 0);
    const stretch = Math.max(1, lineWidth / natural);
    const points: ScoreSystem["points"] = [];
    let x = LABEL_WIDTH;
    for (const [place, bar] of line.entries()) {
      const isFirst = place === 0;
      const barWidth = widths[bar] * stretch + (isFirst ? headWidth : 0);
      let y = top;
      const made = staves.map(({ clef, room }) => {
        const stave = new Stave(x, y + room.above, barWidth, { spaceAboveStaffLn: 0 });
        if (isFirst) addHead(stave, clef, bar === 0);
        y += room.above + STAVE_HEIGHT + room.below;
        return stave;
      });
      const noteStart = Math.max(...made.map((stave) => stave.getNoteStartX()));
      made.forEach((stave) => stave.setNoteStartX(noteStart).setContext(context).draw());
      if (isFirst) {
        new StaveConnector(made[0], made[made.length - 1]).setType("singleLeft").setContext(context).draw();
        staves.forEach(({ name }, staveIndex) => {
          const label = name.length > LABEL_LENGTH ? `${name.slice(0, LABEL_LENGTH - 1)}…` : name;
          context.setFont("sans-serif", 11);
          context.fillText(label, 0, made[staveIndex].getYForLine(2) + 4);
        });
      }
      const { formatter, voices } = formatters[bar];
      formatter.format(voices, x + barWidth - noteStart - 20);
      const xs = new Map<number, number>();
      staves.forEach(({ drawn }, staveIndex) => {
        const { voices, notes, beams, tuplets } = drawn[bar];
        voices.forEach((voice) => voice.draw(context, made[staveIndex]));
        [...beams, ...tuplets].forEach((element) => element.setContext(context).draw());
        for (const { time, note } of notes.flat()) {
          xs.set(time, Math.min(xs.get(time) ?? Infinity, note.getAbsoluteX() + HEAD_MIDDLE));
        }
      });
      points.push(...[...xs].map(([time, x]) => ({ time, x: x * SCALE })).sort((a, b) => a.time - b.time));
      x += barWidth;
    }
    points.push({ time: line[line.length - 1] + 1, x: x * SCALE });
    return { top: top * SCALE, height: systemHeight * SCALE, points };
  });
  staves.forEach(({ drawn }) => findTies(drawn, lineOfBar).forEach((tie) => tie.setContext(context).draw()));
  return systems;
}

/** Where the playhead goes at a time in bars from the start of the score */
export function locate(systems: ScoreSystem[], time: number): { top: number; height: number; x: number } | null {
  const system = systems.find(({ points }) => time >= points[0].time && time < points[points.length - 1].time);
  if (!system) return null;
  const { points, top, height } = system;
  const next = points.findIndex((point) => point.time > time);
  const [from, to] = [points[next - 1], points[next]];
  return { top, height, x: from.x + ((time - from.time) / (to.time - from.time)) * (to.x - from.x) };
}
