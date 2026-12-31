// Records everything Strudel plays to a 16-bit stereo WAV file.
// A small audio worklet copies the raw samples from the master output, so the
// recording is lossless and independent of the output device.
import { getAudioContext, getSuperdoughAudioController } from "@strudel/webaudio";

const PROCESSOR = `
class StrudelRecorder extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (input.length) this.port.postMessage(input.map((channel) => channel.slice()));
    return true;
  }
}
registerProcessor("strudel-recorder", StrudelRecorder);
`;

const moduleLoaded = new WeakMap<AudioContext, Promise<void>>();

function loadModule(ctx: AudioContext): Promise<void> {
  let loaded = moduleLoaded.get(ctx);
  if (!loaded) {
    const url = URL.createObjectURL(new Blob([PROCESSOR], { type: "application/javascript" }));
    loaded = ctx.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
    moduleLoaded.set(ctx, loaded);
  }
  return loaded;
}

export interface Recording {
  /** Stops recording and returns the WAV file contents */
  stop(): Uint8Array<ArrayBuffer>;
}

export async function startRecording(): Promise<Recording> {
  const ctx: AudioContext = getAudioContext();
  await loadModule(ctx);

  const master: AudioNode = getSuperdoughAudioController().output.destinationGain;
  const tap = new AudioWorkletNode(ctx, "strudel-recorder", {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    channelCount: 2,
    channelCountMode: "explicit",
  });
  // The worklet only runs while it leads to the destination, so route it
  // there through a silent gain.
  const silent = new GainNode(ctx, { gain: 0 });
  const chunks: Float32Array[][] = [];
  tap.port.onmessage = (event) => chunks.push(event.data);
  master.connect(tap);
  tap.connect(silent).connect(ctx.destination);

  return {
    stop() {
      master.disconnect(tap);
      tap.disconnect();
      silent.disconnect();
      tap.port.onmessage = null;
      return encodeWav(chunks, ctx.sampleRate);
    },
  };
}

function encodeWav(chunks: Float32Array[][], sampleRate: number): Uint8Array<ArrayBuffer> {
  const channels = 2;
  const frames = chunks.reduce((sum, chunk) => sum + chunk[0].length, 0);
  const dataBytes = frames * channels * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const text = (offset: number, value: string) =>
    [...value].forEach((char, i) => view.setUint8(offset + i, char.charCodeAt(0)));

  text(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true); // PCM header size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * 2, true); // bytes per second
  view.setUint16(32, channels * 2, true); // bytes per frame
  view.setUint16(34, 16, true); // bits per sample
  text(36, "data");
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (const chunk of chunks) {
    const left = chunk[0];
    const right = chunk[1] ?? left;
    for (let i = 0; i < left.length; i++) {
      for (const sample of [left[i], right[i]]) {
        const clamped = Math.max(-1, Math.min(1, sample));
        view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
        offset += 2;
      }
    }
  }
  return new Uint8Array(buffer);
}
