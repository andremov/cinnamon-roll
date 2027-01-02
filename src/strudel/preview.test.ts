import "../test/webAudio";
import {
  getAudioContext,
  getSuperdoughAudioController,
  registerSynthSounds,
  resetLoadedSounds,
  samples,
} from "@strudel/webaudio";
import { beforeEach, expect, it, vi } from "vitest";
import type { FakeAudioContext, FakeNode } from "../test/webAudio";
import { previewSound, previewValue, stopPreview } from "./preview";
import { getSpeakers } from "./volume";

const fetchMock = vi.fn();
const ctx = getAudioContext() as unknown as FakeAudioContext;
const sources = () => ctx.createBufferSource.mock.results.map(({ value }) => value as FakeNode);
/** The gains connected to the app's volume, one for each preview */
const outputs = () =>
  ctx.createGain.mock.results.map(({ value }) => value as FakeNode).filter((node) => node.outputs.includes(getSpeakers()));

let nextFile = 0;
/** Registers a sound under a new URL, since Strudel remembers every file it has loaded */
async function addSound(name: string, files = 1) {
  const urls = Array.from({ length: files }, () => `${nextFile++}.wav`);
  await samples({ [name]: urls }, "https://x.test/");
  return urls.map((url) => `https://x.test/${url}`);
}

beforeEach(() => {
  stopPreview();
  resetLoadedSounds();
  ctx.createGain.mockClear();
  ctx.createBufferSource.mockClear();
  fetchMock.mockReset().mockImplementation(async () => new Response(new ArrayBuffer(8)));
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

it("plays the chosen variation to the speakers, past the output that is recorded", async () => {
  const urls = await addSound("hit", 3);
  await previewSound("hit", 2);
  expect(new Set(fetchMock.mock.calls.map(([url]) => url))).toEqual(new Set([urls[2]]));
  expect(sources()).toHaveLength(1);
  expect(sources()[0].start).toHaveBeenCalledOnce();
  expect(outputs()).toHaveLength(1);
  const master = getSuperdoughAudioController().output;
  expect(outputs()[0].outputs).not.toContain(master.destinationGain);
  expect(getSuperdoughAudioController().nodes).toEqual({});
});

it("cuts off the previous preview", async () => {
  await addSound("first");
  await addSound("second");
  await previewSound("first", 0);
  const [first] = outputs();
  expect(first.gain.setTargetAtTime).toHaveBeenCalledTimes(1); // the limit on its length
  await previewSound("second", 0);
  expect(first.gain.setTargetAtTime).toHaveBeenCalledTimes(2);
  expect(first.gain.setTargetAtTime.mock.lastCall).toEqual([0, expect.any(Number), 0.01]);
});

it("never plays a sound that was replaced while it loaded", async () => {
  await addSound("slow");
  await addSound("quick");
  let finish!: (response: Response) => void;
  fetchMock.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
  const slow = previewSound("slow", 0);
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
  await previewSound("quick", 0);
  finish(new Response(new ArrayBuffer(8)));
  await slow;
  expect(sources()).toHaveLength(1);
});

it("says so when a file cannot be loaded, and can try it again", async () => {
  await addSound("remote");
  fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await expect(previewSound("remote", 0)).rejects.toThrow("Could not load this sound");
  fetchMock.mockResolvedValueOnce(new Response("", { status: 404 }));
  await expect(previewSound("remote", 0)).rejects.toThrow("Could not load this sound");
  await previewSound("remote", 0);
  expect(sources()).toHaveLength(1);
});

it("plays synths, and explains the ones that are silent", async () => {
  registerSynthSounds();
  await previewSound("sawtooth", 0);
  expect(outputs()).toHaveLength(1);
  await expect(previewSound("bus", 0)).rejects.toThrow("silent by itself");
  await expect(previewSound("nothing", 0)).rejects.toThrow("no longer loaded");
});

it("picks a note that suits the sound", () => {
  const entry = (data: object) => ({ onTrigger: () => {}, data });
  const piano = { A0: ["a"], C3: ["b", "c"], Ds4: ["d"], C6: ["e"] };
  expect(previewValue("piano", 0, entry({ type: "sample", samples: piano }))).toMatchObject({ note: 63, clip: 1 });
  expect(previewValue("piano", 1, entry({ type: "sample", samples: piano }))).toMatchObject({ note: 48, n: 1 });
  expect(previewValue("bd", 1, entry({ type: "sample", samples: ["a", "b"] }))).not.toHaveProperty("note");
  // To a synth, n is the number of partials
  expect(previewValue("sine", 1, entry({ type: "synth" }))).toMatchObject({ note: 60 });
  expect(previewValue("sine", 1, entry({ type: "synth" }))).not.toHaveProperty("n");
});
