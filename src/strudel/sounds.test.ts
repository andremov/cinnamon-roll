import "../test/webAudio";
import { EditorState } from "@codemirror/state";
import { javascript } from "@codemirror/lang-javascript";
import { aliasBank, registerSynthSounds, resetLoadedSounds, samples, soundMap } from "@strudel/webaudio";
import { evaluate } from "@strudel/transpiler";
import { evalScope } from "@strudel/core";
import * as core from "@strudel/core";
import * as mini from "@strudel/mini";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { insertSound } from "../lib/insertSound";
import { DRUM_MACHINES_TAG, registerSampleFolder } from "./samples";
import { buildSounds, filterSounds, soundExpression, type Sound, type SoundCode } from "./sounds";

vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (path: string) => path, invoke: vi.fn() }));

const MACHINES = {
  _base: "https://example.com/machines/",
  RolandTR808_bd: ["RolandTR808/rolandtr808-bd/a.wav", "RolandTR808/rolandtr808-bd/b.wav"],
  RolandTR808_hh: ["RolandTR808/rolandtr808-hh/a.wav"],
  LinnDrum_sd: ["LinnDrum/linndrum-sd/a.wav"],
};

/** Registers sounds with Strudel itself, as the app does, and lists them */
async function load(): Promise<Sound[]> {
  await samples(MACHINES, undefined, { tag: DRUM_MACHINES_TAG });
  await samples({ snare_hi: ["a.wav", "b.wav"], harp: { C4: ["c.wav"], C5: ["d.wav", "e.wav"] } }, "https://x.test/", {
    tag: "vcsl",
  });
  await samples({ mine: ["a.wav"] }, "https://x.test/");
  registerSampleFolder({ path: "C:\\Music\\Field Recordings", sounds: { "Door Slam": ["C:/a.wav"] } });
  registerSynthSounds();
  return buildSounds(soundMap.get());
}
const names = (sounds: Sound[]) => sounds.map(({ name }) => name);
const find = (sounds: Sound[], name: string) => sounds.find((sound) => sound.name === name)!;

beforeEach(() => resetLoadedSounds());

describe("the list of sounds", () => {
  it("groups sounds by drum machine, pack and folder", async () => {
    const sounds = await load();
    expect(find(sounds, "RolandTR808_bd")).toMatchObject({
      key: "rolandtr808_bd",
      kind: "machine",
      group: "RolandTR808",
      label: "bd",
      hint: "Kick drum",
      machine: { bank: "RolandTR808", part: "bd" },
      variations: 2,
    });
    // An underscore alone does not make a drum machine
    expect(find(sounds, "snare_hi")).toMatchObject({ kind: "sample", group: "VCSL", variations: 2 });
    expect(find(sounds, "harp").variations).toBe(2);
    expect(find(sounds, "mine").group).toBe("Loaded by a pattern");
    expect(find(sounds, "door_slam")).toMatchObject({ kind: "folder", group: "Field Recordings" });
    expect(find(sounds, "sawtooth")).toMatchObject({ kind: "synth", variations: 1, aliases: ["saw"] });
    expect([...new Set(sounds.map(({ kind }) => kind))]).toEqual(["folder", "sample", "synth", "machine"]);
  });

  it("lists a sound with an alias once, and finds it by either name", async () => {
    await load();
    await aliasBank("RolandTR808", "TR808");
    const sounds = buildSounds(soundMap.get());
    expect(names(sounds).filter((name) => name.toLowerCase().includes("tr808"))).toEqual([
      "RolandTR808_bd",
      "RolandTR808_hh",
    ]);
    expect(names(filterSounds(sounds, "all", "tr808_bd"))).toEqual(["RolandTR808_bd"]);
  });

  it("filters by kind and by every word of the search", async () => {
    const sounds = await load();
    expect(names(filterSounds(sounds, "machine", ""))).toHaveLength(3);
    expect(names(filterSounds(sounds, "all", "808 kick"))).toEqual(["RolandTR808_bd"]);
    expect(names(filterSounds(sounds, "all", "  SNARE "))).toEqual(["snare_hi", "LinnDrum_sd"]);
    expect(names(filterSounds(sounds, "sample", "808"))).toEqual([]);
  });
});

const KICK: SoundCode = { name: "RolandTR808_bd", machine: { bank: "RolandTR808", part: "bd" } };
const PIANO: SoundCode = { name: "piano" };

describe("the code for a sound", () => {
  it("is played by Strudel as the sound that was picked", async () => {
    await evalScope(core, mini);
    const played = async (sound: SoundCode, n: number) => {
      const { pattern } = await evaluate(soundExpression(sound, n));
      const { s, n: number, bank } = pattern.firstCycle()[0].value;
      return [bank ? `${bank}_${s}` : s, number ?? 0];
    };
    expect(await played(KICK, 0)).toEqual(["RolandTR808_bd", 0]);
    expect(await played(KICK, 3)).toEqual(["RolandTR808_bd", 3]);
    expect(await played(PIANO, 2)).toEqual(["piano", 2]);
    // Names that mean something else in mini-notation
    expect(await played({ name: "kick_(1)" }, 2)).toEqual(["kick_(1)", 2]);
    expect(await played({ name: "it's" }, 0)).toEqual(["it's", 0]);
    expect(await played({ name: "909" }, 1)).toEqual(["909", 1]);
  });

  /** Inserts at the | in the code, or over what is between two of them, and shows the cursor as a | */
  const insertAt = (marked: string, sound: SoundCode, n = 0) => {
    const [before, middle, end] = marked.split("|");
    const doc = before + middle + (end ?? "");
    const anchor = before.length;
    const head = end === undefined ? anchor : anchor + middle.length;
    const state = EditorState.create({ doc, selection: { anchor, head }, extensions: javascript() });
    const next = state.update(insertSound(state, sound, n)).state;
    const cursor = next.selection.main.head;
    return `${next.sliceDoc(0, cursor)}|${next.sliceDoc(cursor)}`;
  };

  it("is only the name inside a string", () => {
    expect(insertAt('s("|")', PIANO)).toBe('s("piano|")');
    expect(insertAt('s("bd |")', PIANO, 2)).toBe('s("bd piano:2|")');
    expect(insertAt('s("bd|")', PIANO)).toBe('s("bd piano|")');
    expect(insertAt('s("|bd")', PIANO)).toBe('s("piano| bd")');
    expect(insertAt('s("[|]*2")', PIANO)).toBe('s("[piano|]*2")');
    expect(insertAt('s("bd |sd| hh")', PIANO)).toBe('s("bd piano| hh")');
    expect(insertAt("s(`bd\n|`)", PIANO)).toBe("s(`bd\npiano|`)");
    expect(insertAt('s("bd |', PIANO)).toBe('s("bd piano|');
    expect(insertAt('s("|")', KICK)).toBe('s("RolandTR808_bd|")');
  });

  it("leaves the machine out where .bank() already names it", () => {
    expect(insertAt('s("hh |").bank("RolandTR808")', KICK, 1)).toBe('s("hh bd:1|").bank("RolandTR808")');
    expect(insertAt('stack(s("|"), s("hh")).gain(0.5).bank("x")', KICK)).toBe(
      'stack(s("bd|"), s("hh")).gain(0.5).bank("x")'
    );
    expect(insertAt('s("bd").bank("|")', KICK)).toBe('s("bd").bank("RolandTR808|")');
    expect(insertAt('stack(s("|"), s("hh").bank("x"))', KICK)).toBe('stack(s("RolandTR808_bd|"), s("hh").bank("x"))');
  });

  it("is a whole expression outside a string", () => {
    expect(insertAt("|", KICK, 1)).toBe('s("bd:1").bank("RolandTR808")|');
    expect(insertAt("$: |", PIANO)).toBe('$: s("piano")|');
    expect(insertAt("stack(\n  |\n)", PIANO)).toBe('stack(\n  s("piano")|\n)');
    expect(insertAt('stack(|s("bd"))', PIANO)).toBe('stack(s("piano")|, s("bd"))');
    expect(insertAt('|s("bd")', PIANO)).toBe('s("piano")|\ns("bd")');
  });

  it("goes on a line of its own where an expression cannot start", () => {
    expect(insertAt('s("bd")|.fast(2)\n// end', PIANO)).toBe('s("bd").fast(2)\ns("piano")|\n// end');
    expect(insertAt("// drums, |", PIANO)).toBe('// drums, \ns("piano")|');
    expect(insertAt('s("bd"|)', PIANO)).toBe('s("bd")\ns("piano")|');
  });
});
