import { afterEach, beforeEach, expect, it, vi } from "vitest";

const audio = vi.hoisted(() => ({ ctx: null as unknown, output: null as unknown }));
vi.mock("@strudel/webaudio", () => ({
  getAudioContext: () => audio.ctx,
  getSuperdoughAudioController: () => ({ output: { destinationGain: audio.output } }),
}));

import { startRecording, toPcm16, wavHeader } from "./recorder";

interface Processor {
  process(inputs: Float32Array[][]): boolean;
}

let processor: Processor;

// Runs the real worklet code against stand-ins for the audio thread
beforeEach(() => {
  let source: Blob;
  let Processor: new () => Processor;
  const ports = { inside: {} as Record<string, unknown>, outside: {} as Record<string, unknown> };
  const connect = (from: Record<string, unknown>, to: Record<string, unknown>) => {
    from.postMessage = (data: unknown) =>
      queueMicrotask(() => (to.onmessage as ((event: unknown) => void) | null)?.({ data }));
  };
  const node = () => ({ connect: (next: unknown) => next, disconnect: () => {} });

  vi.stubGlobal("URL", { createObjectURL: (blob: Blob) => ((source = blob), "blob:worklet"), revokeObjectURL() {} });
  vi.stubGlobal("GainNode", class { connect = node().connect; disconnect = node().disconnect; });
  vi.stubGlobal(
    "AudioWorkletNode",
    class {
      port = ports.outside;
      connect = node().connect;
      disconnect = node().disconnect;
      constructor() {
        ports.inside = {};
        connect(ports.inside, ports.outside);
        connect(ports.outside, ports.inside);
        processor = new Processor();
      }
    }
  );
  audio.output = node();
  audio.ctx = {
    sampleRate: 48_000,
    destination: {},
    audioWorklet: {
      async addModule() {
        const text = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as string);
          reader.readAsText(source);
        });
        const Base = class {
          port = ports.inside;
        };
        new Function("AudioWorkletProcessor", "registerProcessor", text)(Base, (_: string, made: typeof Processor) => {
          Processor = made;
        });
      },
    },
  };
});

afterEach(() => void vi.unstubAllGlobals());

const samples = (pcm: Uint8Array) => [...new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2)];

/** Plays `count` 128-frame blocks that count up from `from`, in steps a 16-bit sample can tell apart */
function play(count: number, from = 0) {
  for (let block = from; block < from + count; block++) {
    processor.process([[new Float32Array(128).fill(block / 0x7fff), new Float32Array(128).fill(-block / 0x8000)]]);
  }
}

it("converts samples to interleaved 16-bit audio", () => {
  const pcm = toPcm16([
    [new Float32Array([0, 1, 2]), new Float32Array([-1, -2, 0.5])],
    [new Float32Array([-0.5]), new Float32Array([0])],
  ]);
  expect(samples(pcm)).toEqual([0, -32768, 32767, -32768, 32767, 16383, -16384, 0]);
  // Least significant byte first
  expect([...pcm.slice(2, 6)]).toEqual([0x00, 0x80, 0xff, 0x7f]);
});

it("writes a WAV header", () => {
  const view = new DataView(wavHeader(400, 44_100).buffer);
  expect([view.getUint32(4, true), view.getUint32(24, true), view.getUint32(28, true), view.getUint32(40, true)]).toEqual(
    [436, 44_100, 176_400, 400]
  );
});

it("passes on every sample in order, one batch at a time, including the last ones", async () => {
  const written: number[] = [];
  let writing = 0;
  let batches = 0;
  const recording = await startRecording(async (pcm) => {
    expect(++writing).toBe(1);
    // The first batch is the slowest, so a later one would overtake it
    await new Promise((resolve) => setTimeout(resolve, batches++ ? 0 : 30));
    written.push(...samples(pcm));
    writing--;
    return true;
  }, vi.fn());
  const blocks = 401; // a little over a second, and not a whole number of messages
  play(blocks);
  await recording.stop();

  expect(batches).toBeGreaterThan(1);
  expect(written.length).toBe(blocks * 128 * 2);
  const expected = Array.from({ length: blocks }, (_, block) => Array(128).fill([block, -block]).flat()).flat();
  expect(written.every((sample, i) => Math.abs(sample - expected[i]) <= 1)).toBe(true);
});

it("passes nothing on after a batch that could not be written", async () => {
  const append = vi.fn().mockResolvedValueOnce(true).mockRejectedValue("disk full");
  const onCutShort = vi.fn();
  const recording = await startRecording(append, onCutShort);
  play(1000);
  await recording.stop();
  expect(append).toHaveBeenCalledTimes(2);
  expect(onCutShort.mock.calls).toEqual([["disk full"]]);
});
