// Plays the code that comes out of an import, and compares it with what the file says
import "../test/webAudio";
import { deflateRawSync } from "node:zlib";
import * as core from "@strudel/core";
import * as mini from "@strudel/mini";
import * as webaudio from "@strudel/webaudio";
import { transpiler } from "@strudel/transpiler";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { importMusic, pickFiles } from "./index";
import { readMidi } from "./midi";
import { readMusicXml } from "./musicxml";
import { readAbc } from "./abc";
import { playOrder, QUARTER, type Score } from "./score";
import { toStrudel } from "./toStrudel";

beforeAll(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  await core.evalScope(core, mini, webaudio);
});

const bytes = (text: string) => new TextEncoder().encode(text);
const cycleOf = (code: string) => Number(/setcpm\([\d.]+\/([\d.]+)\)/.exec(code)![1]);

/** Every note the code plays, as "start-end name" in quarter notes */
async function play(code: string, quarters: number) {
  let failed: unknown;
  const onEvalError = (err: unknown) => (failed = err);
  const repl = core.repl({ onSchedule: () => {}, getTime: () => 0, transpiler, onEvalError });
  const pattern = await repl.evaluate(code, false);
  if (failed) throw failed;
  const cycle = cycleOf(code);
  return pattern
    .queryArc(0, quarters / cycle)
    .filter((hap: any) => hap.hasOnset())
    .map(({ whole, value }: any) => {
      const round = (time: any) => Number((time.valueOf() * cycle).toFixed(4));
      return value.note === undefined
        ? `${round(whole.begin)} ${value.s}`
        : `${round(whole.begin)}-${round(whole.end)} ${core.noteToMidi(value.note)}`;
    })
    .sort();
}
const written = (score: Score) =>
  score.tracks
    .flatMap(({ notes }) => notes)
    .map(({ start, end, pitch }) => {
      const round = (time: number) => Number((time / QUARTER).toFixed(4));
      return `${round(start)}-${round(end)} ${pitch}`;
    })
    .sort();
const total = ({ bars }: Score) => bars.reduce((sum, bar) => sum + bar, 0) / QUARTER;
const melody = (score: Score) => score.tracks[0].notes.map(({ pitch }) => pitch);

// A MIDI file, with times in ticks of a 480th of a quarter note
const variable = (value: number) => (value < 128 ? [value] : [(value >> 7) | 0x80, value & 0x7f]);
type Event = [time: number, ...data: number[]];
function midi(...tracks: Event[][]) {
  const chunk = (tag: string, data: number[]) => [
    ...bytes(tag),
    ...[24, 16, 8, 0].map((shift) => (data.length >> shift) & 0xff),
    ...data,
  ];
  const body = tracks.map((events) => {
    let now = 0;
    const data = [...events]
      .sort((a, b) => a[0] - b[0])
      .flatMap(([time, ...rest]) => {
        const delta = time - now;
        now = time;
        return [...variable(delta), ...rest];
      });
    return chunk("MTrk", [...data, 0, 0xff, 0x2f, 0]);
  });
  return new Uint8Array([...chunk("MThd", [0, 1, 0, tracks.length, 480 >> 8, 480 & 0xff]), ...body.flat()]);
}
const note = (start: number, end: number, pitch: number, channel = 0): Event[] => [
  [start, 0x90 | channel, pitch, 100],
  [end, 0x80 | channel, pitch, 0],
];
const meta = (time: number, type: number, data: number[]): Event => [time, 0xff, type, data.length, ...data];

describe("MIDI", () => {
  it("plays back what is in the file", async () => {
    const score = readMidi(
      midi(
        [meta(0, 0x51, [0x07, 0xa1, 0x20]), meta(0, 0x58, [3, 2, 24, 8]), meta(1440, 0x58, [4, 2, 24, 8])],
        [
          [0, 0xc0, 32],
          ...note(0, 480, 48),
          ...note(480, 640, 50),
          ...note(640, 800, 52),
          ...note(800, 960, 53),
          // Held over the change of time signature, under another note
          ...note(960, 2400, 55),
          ...note(1440, 1560, 64),
          ...note(1440, 1560, 67),
        ]
      )
    );
    expect(score.bpm).toBe(120);
    expect(score.bars.map((bar) => bar / QUARTER)).toEqual([3, 4]);
    const code = toStrudel(score, "a.mid");
    expect(code).toContain(".gain(0.79)");
    expect(await play(code, 7)).toEqual(written(score));
    expect(written(score)).toContain("2-5 55");
  });

  it("straightens out notes that were played by hand", () => {
    const score = readMidi(
      midi([...note(9, 200, 60), ...note(251, 430, 62), ...note(470, 700, 64), ...note(968, 1110, 65), ...note(1112, 1270, 67), ...note(1290, 1430, 69)])
    );
    expect(written(score)).toEqual(
      ["0-0.5 60", "0.5-1 62", "1-1.5 64", "2-2.3333 65", "2.3333-2.6667 67", "2.6667-3 69"].sort()
    );
  });

  it("writes drums by name, a line for each", async () => {
    const hats = Array.from({ length: 8 }, (_, i) => note(i * 240, i * 240 + 30, 42, 9)).flat();
    const code = await importMusic("beat.mid", midi([...hats, ...note(0, 30, 36, 9), ...note(960, 990, 36, 9)]));
    expect(code).toContain('$: s("<hh*8>,\n  <[bd ~ bd ~]>")'.replace('"<', "`\n  <").replace('>"', ">\n`"));
    expect(await play(code, 4)).toHaveLength(10);
  });

  it("copes with running status and a file that was cut off", () => {
    const file = midi([[0, 0x90, 60, 100], [480, 60, 0], [480, 62, 100], [960, 62, 0]]);
    expect(melody(readMidi(file))).toEqual([60, 62]);
    expect(melody(readMidi(file.slice(0, file.length - 7)))).toEqual([60, 62]);
  });
});

/** MusicXML, with two divisions to a quarter */
const xml = (measures: string, part = '<score-part id="P1"><part-name>Flute</part-name></score-part>') =>
  `<?xml version="1.0"?><score-partwise><work><work-title>Tune</work-title></work><part-list>${part}</part-list><part id="P1">${measures}</part></score-partwise>`;
const START = "<attributes><divisions>2</divisions><key><fifths>-3</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time></attributes>";
const pitched = (step: string, octave: number, duration: number, extra = "") =>
  `<note>${extra.includes("chord") ? "<chord/>" : ""}<pitch><step>${step[0]}</step><alter>${step.includes("b") ? -1 : 0}</alter><octave>${octave}</octave></pitch><duration>${duration}</duration>${extra.replace("<chord/>", "")}</note>`;

describe("MusicXML", () => {
  const source = xml(
    `<measure number="1">${START}<sound tempo="90"/>${pitched("Eb", 4, 6)}${pitched("G", 4, 2, '<tie type="start"/>')}` +
      `<backup><duration>8</duration></backup>${pitched("C", 3, 8)}${pitched("Eb", 3, 8, "<chord/>")}</measure>` +
      `<measure number="2">${pitched("G", 4, 4, '<tie type="stop"/>')}<note><rest/><duration>4</duration></note></measure>`
  );

  it("plays back what is in the file, with ties joined", async () => {
    const score = readMusicXml(source);
    expect(written(score)).toEqual(["0-3 63", "3-6 67", "0-4 48", "0-4 51"].sort());
    const code = toStrudel(score, "tune.musicxml");
    expect(code).toContain("// Tune\n// Imported from tune.musicxml\n\nsetcpm(90/4)");
    expect(code).toContain("eb4");
    expect(await play(code, 8)).toEqual(written(score));
  });

  it("is read from a zipped file", async () => {
    const files: [string, string][] = [
      ["META-INF/container.xml", '<container><rootfiles><rootfile full-path="score.xml"/></rootfiles></container>'],
      ["score.xml", source],
    ];
    const u16 = (value: number) => [value & 0xff, value >> 8];
    const u32 = (value: number) => [...u16(value & 0xffff), ...u16(value >>> 16)];
    const out: number[] = [];
    const list: number[] = [];
    for (const [name, content] of files) {
      const data = [...deflateRawSync(content)];
      const common = [...u16(20), ...u16(0), ...u16(8), ...u32(0), ...u32(0), ...u32(data.length), ...u32(content.length), ...u16(name.length), ...u16(0)];
      list.push(...u32(0x02014b50), ...u16(20), ...common, ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(out.length), ...bytes(name));
      out.push(...u32(0x04034b50), ...common, ...bytes(name), ...data);
    }
    const end = [...u32(0x06054b50), ...u32(0), ...u16(2), ...u16(2), ...u32(list.length), ...u32(out.length), ...u16(0)];
    const code = await importMusic("tune.mxl", new Uint8Array([...out, ...list, ...end]));
    expect(code).toBe(toStrudel(readMusicXml(source), "tune.mxl"));
  });

  it("joins the last bar of a repeat to the pickup", () => {
    const score = readMusicXml(
      xml(
        `<measure number="0">${START}${pitched("C", 4, 2)}</measure>` +
          `<measure number="1">${pitched("D", 4, 6)}<barline><repeat direction="backward"/></barline></measure>`
      )
    );
    expect(written(score)).toEqual(["3-4 60", "4-7 62", "7-8 60", "8-11 62"].sort());
    expect(score.bars.map((bar) => bar / QUARTER)).toEqual([4, 4, 4]);
  });

  it("holds the bars of a scan to their length, and says which ones were off", () => {
    const source = xml(
      `<measure number="1">${START}${pitched("C", 4, 6)}${pitched("D", 4, 4)}${pitched("E", 4, 2)}</measure>` +
        `<measure number="2">${pitched("F", 4, 8)}</measure><measure number="3">${pitched("G", 4, 6)}</measure>`
    );
    const score = readMusicXml(source, { scanned: true });
    expect(written(score)).toEqual(["0-3 60", "3-4 62", "4-8 65", "8-11 67"].sort());
    expect(score.notices).toContain("The rhythm did not add up in bar 1, 3, so check those first.");
    expect(readMusicXml(source).notices).toEqual([]);
  });

  it("puts a pickup at the end of a bar", () => {
    const score = readMusicXml(
      xml(`<measure number="0" implicit="yes">${START}${pitched("C", 4, 2)}</measure><measure number="1">${pitched("D", 4, 8)}</measure>`)
    );
    expect(written(score)).toEqual(["3-4 60", "4-8 62"]);
  });
});

describe("ABC", () => {
  const abc = (body: string, header = "M:4/4\nL:1/4\nK:C") => readAbc(`X:1\nT:Tune\n${header}\n${body}\n`);

  it("reads keys, accidentals, octaves and lengths", () => {
    expect(melody(abc("F c ^G G | G, c' _B =F", "M:4/4\nL:1/4\nK:D"))).toEqual([66, 73, 68, 68, 55, 85, 70, 65]);
    expect(written(abc("C2 D/ E/ F3/2 G//"))).toEqual(["0-2 60", "2-2.5 62", "2.5-3 64", "3-4.5 65", "4.5-4.75 67"]);
  });

  it("reads triplets, dotted pairs, chords and ties", () => {
    expect(written(abc("(3CDE F>G | [CE]2- [CE]2"))).toEqual(
      ["0-0.6667 60", "0.6667-1.3333 62", "1.3333-2 64", "2-3.5 65", "3.5-4 67", "4-8 60", "4-8 64"].sort()
    );
    expect(melody(abc("^C4- | C2 C2"))).toEqual([61, 60]);
  });

  it("skips chord names, ornaments, grace notes, lyrics and comments", () => {
    expect(melody(abc('"Am"C !trill!D {ef}E ~F | % G A\nw: la la la\nG4 |]'))).toEqual([60, 62, 64, 65, 67]);
  });

  it("plays repeats, with a pickup and numbered endings", async () => {
    const score = abc("G | C4 |1 D3 :|2 E4 |]");
    expect(melody(score)).toEqual([67, 60, 62, 67, 60, 64]);
    expect(score.bars.map((bar) => bar / QUARTER)).toEqual([4, 4, 4, 4, 4]);
    expect(await play(toStrudel(score, "a.abc"), total(score))).toEqual(written(score));
    expect(melody(abc("C4 :: D4 :| E4"))).toEqual([60, 60, 62, 62, 64]);
  });

  it("keeps voices apart", () => {
    const score = abc('V:1 name="Top"\nC4 | D4 |\nV:2\nE4 | F4 |\n[V:1] G4 |');
    expect(score.tracks.map(({ name, notes }) => [name, notes.map(({ pitch }) => pitch)])).toEqual([
      ["Top", [60, 62, 67]],
      ["Voice 2", [64, 65]],
    ]);
  });
});

it("keeps the file input in the page for as long as the picker is open", async () => {
  vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
  const picking = pickFiles(".mid");
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  expect(input.accept).toBe(".mid");
  input.dispatchEvent(new Event("cancel"));
  expect(await picking).toEqual([]);
  expect(document.querySelector('input[type="file"]')).toBeNull();
});

it("plays a third ending, and a repeat without a start after numbered endings", () => {
  const bar = (more = {}) => ({ length: 4, nominal: 4, ...more });
  expect(
    playOrder([
      bar(),
      bar({ endings: [1], repeatEnd: 2 }),
      bar({ endings: [2], repeatEnd: 2 }),
      bar({ endings: [3] }),
      bar(),
      bar({ repeatEnd: 2 }),
    ])
  ).toEqual([0, 1, 0, 2, 0, 3, 4, 5, 4, 5]);
});

describe("the code", () => {
  const random = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  it("plays any mixture of notes and bars exactly", async () => {
    const next = random(7);
    for (let round = 0; round < 25; round++) {
      const pick = <T,>(from: T[]) => from[Math.floor(next() * from.length)];
      const bars = Array.from({ length: 12 }, () => pick(round % 2 ? [4] : [4, 4, 3, 3.5, 1.5]) * QUARTER);
      const end = bars.reduce((sum, bar) => sum + bar, 0);
      const notes = new Map<string, { start: number; end: number; pitch: number }>();
      for (let i = 0; i < 60; i++) {
        const start = Math.floor((next() * end) / 840) * 840;
        const pitch = 40 + Math.floor(next() * 40);
        notes.set(`${start} ${pitch}`, { start, end: Math.min(end, start + pick([1, 2, 3, 4, 6, 12, 24, 48]) * 840), pitch });
      }
      const track = { name: "", program: 0, drums: false, notes: [...notes.values()] };
      const score: Score = { bpm: 120, bars, tracks: [track], flats: round % 3 === 0, notices: [] };
      expect(await play(toStrudel(score, "a"), end / QUARTER)).toEqual(written(score));
    }
  });

  it("does not let text from a file out of its comment", () => {
    const code = toStrudel(readMidi(midi([meta(0, 0x03, [...bytes("a\nalert(1)\u2028alert(2)")]), ...note(0, 480, 60)])), "x\ry.mid");
    expect(code.split(/[\n\r\u2028\u2029]/).filter((line) => line.includes("alert"))).toEqual(["// a alert(1) alert(2)"]);
    expect(code).toContain("// Imported from x y.mid");
  });

  it("says why a file cannot be imported", async () => {
    const importText = (name: string, text: string) => importMusic(name, bytes(text));
    await expect(importText("a.xml", "<html/>")).rejects.toThrow("not MusicXML");
    await expect(importText("a.txt", "hello")).rejects.toThrow("not a MIDI, MusicXML or ABC file");
    await expect(importMusic("a.mid", midi([]))).rejects.toThrow("no notes");
  });
});
