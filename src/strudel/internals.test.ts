// The app leans on parts of Strudel that are not documented and have no types,
// so an upgrade could remove one without the type check noticing. These run
// against the installed packages. The code editor has its own test, in
// components/Editor.test.tsx.
import "../test/webAudio";
import type { FakeAudioContext, FakeNode } from "../test/webAudio";
import * as codemirror from "@strudel/codemirror";
import * as core from "@strudel/core";
import * as draw from "@strudel/draw";
import * as midi from "@strudel/midi";
import * as mini from "@strudel/mini";
import * as tonal from "@strudel/tonal";
import { getWidgetID, evaluate, transpiler } from "@strudel/transpiler";
import * as webaudio from "@strudel/webaudio";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({ sendOsc: vi.fn(async (_message: Record<string, unknown>) => {}) }));
vi.mock("../native", async (original) => ({
  ...(await original<typeof import("../native")>()),
  isTauri: true,
  sendOsc: native.sendOsc,
}));
import { createOscScope } from "./osc";

beforeAll(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  await core.evalScope(core, mini, tonal, webaudio, draw, midi, codemirror, createOscScope());
  webaudio.registerSynthSounds();
});
beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("what the app imports", () => {
  const functions: [string, Record<string, unknown>, string[]][] = [
    ["codemirror", codemirror, ["StrudelMirror", "updateMiniLocations", "updateWidgets", "updateSliderWidgets", "BlockWidget"]],
    ["core", core, ["evalScope", "logger", "register", "parseNumeral", "isNote", "noteToMidi"]],
    ["midi", midi, ["enableWebMidi"]],
    ["transpiler", { transpiler, getWidgetID }, ["transpiler", "getWidgetID"]],
    [
      "webaudio",
      webaudio,
      [
        "ensureMinimalOutput",
        "getAudioContext",
        "getAudioDevices",
        "getClockBridge",
        "getLoadedBuffer",
        "getSampleInfo",
        "getSound",
        "getSuperdoughAudioController",
        "initAudio",
        "registerSynthSounds",
        "registerZZFXSounds",
        "samples",
        "webaudioOutput",
      ],
    ],
  ];
  it.each(functions)("is in @strudel/%s", (_, module, names) => {
    expect(names.filter((name) => typeof module[name] !== "function")).toEqual([]);
  });

  it("includes the stores and the MIDI outputs", () => {
    for (const store of [codemirror.codemirrorSettings, webaudio.soundMap]) {
      expect(store).toMatchObject({ get: expect.any(Function), set: expect.any(Function), listen: expect.any(Function) });
    }
    expect(Array.isArray(midi.WebMidi.outputs)).toBe(true);
  });
});

describe("the transpiler", () => {
  it("says where the notes, visuals and sliders are", () => {
    const code = 's("bd sd").gain(slider(0.5, 0, 1))._punchcard()';
    const result = transpiler(code, { id: "test" });
    expect(result.output).toContain("_punchcard");
    expect(result.miniLocations.map(([from, to]: [number, number]) => code.slice(from, to))).toEqual(["bd", "sd"]);
    expect(result.widgets).toHaveLength(2);
    expect(result.widgets).toContainEqual(expect.objectContaining({ type: "slider", value: "0.5", min: 0, max: 1 }));
    expect(result.widgets).toContainEqual(expect.objectContaining({ type: "_punchcard", to: code.length }));
  });

  it("throws on code that cannot be parsed, which live update relies on", () => {
    expect(() => transpiler('s("bd"', { id: "test" })).toThrow();
  });
});

describe("the sound engine", () => {
  const ctx = () => webaudio.getAudioContext() as FakeAudioContext;

  it("keeps the files and the tag of a sample, under a name in lower case", async () => {
    await webaudio.samples({ Kit_BD: ["a.wav", "b.wav"] }, "https://x.test/", { tag: "pack" });
    await webaudio.samples({ keys: { C4: "c.wav" } }, "https://x.test/");
    await webaudio.samples({ wt_saw: ["d.wav"] }, "https://x.test/", { tag: "pack" });
    const sounds = webaudio.soundMap.get();
    expect(sounds.kit_bd).toMatchObject({
      onTrigger: expect.any(Function),
      data: { type: "sample", tag: "pack", samples: ["https://x.test/a.wav", "https://x.test/b.wav"] },
    });
    expect(sounds.keys.data.samples).toEqual({ C4: ["https://x.test/c.wav"] });
    expect(sounds.wt_saw.data).toMatchObject({ type: "wavetable", tag: "pack", tables: ["https://x.test/d.wav"] });
    expect(sounds.sawtooth.data.type).toBe("synth");
    expect(webaudio.getSound("Kit_BD")).toBe(sounds.kit_bd);
    const value = { s: "kit_bd", n: 1 };
    expect(webaudio.getSampleInfo(value, sounds.kit_bd.data.samples).url).toBe("https://x.test/b.wav");
  });

  it("tells listeners when a sound is added", () => {
    const listener = vi.fn();
    const stop = webaudio.soundMap.listen(listener);
    webaudio.registerSound("later", () => {});
    stop();
    webaudio.registerSound("too_late", () => {});
    expect(listener).toHaveBeenCalledOnce();
  });

  it("sends everything a pattern plays through the output that is recorded", async () => {
    const { output } = webaudio.getSuperdoughAudioController();
    const master = output.destinationGain as FakeNode;
    expect(master.outputs).toEqual([ctx().destination]);
    const { pattern } = await evaluate('s("sawtooth")');
    const connectToMaster = vi.spyOn(output.channelMerger as FakeNode, "connect");
    await webaudio.webaudioOutput(pattern.firstCycle()[0], ctx().currentTime + 1, 0.5);
    // The path ends at channelMerger, which was connected to the gain above
    expect((output.channelMerger as FakeNode).outputs).toEqual([master]);
    expect(connectToMaster).not.toHaveBeenCalled();
    const [orbit] = Object.values(webaudio.getSuperdoughAudioController().nodes) as { output: FakeNode }[];
    const panner = orbit.output.outputs[0] as FakeNode;
    const splitter = panner.outputs[0] as FakeNode;
    expect(splitter.outputs).toContain(output.channelMerger);
  });
});

it("lets the editor replace the marks it keeps for later", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const mirror = new codemirror.StrudelMirror({
    root,
    initialCode: 's("sine").gain(slider(0.5))',
    transpiler,
    prebake: async () => {},
    getTime: () => webaudio.getAudioContext().currentTime,
    onSchedule: () => {},
  });
  await mirror.repl.evaluate(mirror.code, false);
  // Editor.tsx sets these two when it shows a pattern that was run unseen
  expect(mirror.miniLocations).toHaveLength(1);
  expect(mirror.widgets).toHaveLength(1);
  expect(mirror.repl.scheduler).toMatchObject({ started: false, cps: expect.any(Number) });
  mirror.repl.setCode("silence");
  expect(mirror.repl.state).toMatchObject({ code: "silence", activeCode: mirror.code });
  await mirror.stop();
  mirror.clear();
  mirror.editor.destroy();
  root.remove();
});

it("gives .osc() the events and the clock it needs", async () => {
  const clock = vi.spyOn(webaudio.getClockBridge(), "getPerformanceTime").mockReturnValue(1000);
  const { pattern } = await evaluate('note("c4").s("superpiano").osc()');
  const [hap] = pattern.firstCycle(true);
  // With this set, Strudel sends the event here and does not play it as well
  expect(hap.context.dominantSchedule).toBe(true);
  await hap.context.onSchedule(hap, 2, 0.5);
  expect(clock).toHaveBeenCalled();
  expect(native.sendOsc).toHaveBeenCalledOnce();
  const { args, address } = native.sendOsc.mock.calls[0][0] as { args: unknown[]; address: string };
  expect(address).toBe("/dirt/play");
  expect(args.slice(args.indexOf("midinote"), args.indexOf("midinote") + 2)).toEqual(["midinote", 60]);
  expect(args).toContain("superpiano");
});
