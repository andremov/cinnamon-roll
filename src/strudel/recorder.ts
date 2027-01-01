// Records everything Strudel plays as 16-bit stereo.
// A small audio worklet copies the raw samples from the master output, so the
// recording is lossless and independent of the output device. The audio is
// handed on in batches as it comes in, so a long recording takes no memory.
import { getAudioContext, getSuperdoughAudioController } from "@strudel/webaudio";

/** Runs on the audio thread, so it only copies samples and passes them on */
const PROCESSOR = `
const BLOCK = 4096;
class StrudelRecorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.stopped = false;
    this.clear();
    this.port.onmessage = () => {
      this.send();
      this.port.postMessage(null);
      this.stopped = true;
    };
  }
  clear() {
    this.left = new Float32Array(BLOCK);
    this.right = new Float32Array(BLOCK);
    this.length = 0;
  }
  send() {
    if (!this.length) return;
    const block = [this.left.subarray(0, this.length), this.right.subarray(0, this.length)];
    this.port.postMessage(block, [this.left.buffer, this.right.buffer]);
    this.clear();
  }
  process(inputs) {
    if (this.stopped) return false;
    const [left, right = left] = inputs[0];
    if (left) {
      if (this.length + left.length > BLOCK) this.send();
      this.left.set(left, this.length);
      this.right.set(right, this.length);
      this.length += left.length;
    }
    return true;
  }
}
registerProcessor("strudel-recorder", StrudelRecorder);
`;

/** Left and right samples, from -1 to 1 */
type Block = [Float32Array, Float32Array];

/** How much audio goes to the disk at once. A crash loses at most this much. */
const BATCH_SECONDS = 0.5;
/** How long to wait for the audio thread, which does not answer while suspended */
const FLUSH_TIMEOUT_MS = 1000;
const FRAME_BYTES = 4;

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

export const recordingSampleRate = (): number => Math.round((getAudioContext() as AudioContext).sampleRate);

export interface Recording {
  /** Stops recording, once the audio up to now has been passed on */
  stop(): Promise<void>;
}

/**
 * Starts recording. `append` gets each batch of 16-bit audio, one at a time and
 * in order, and returns false when there is no room for more. After that, or
 * after an error from it, no more audio is passed on and `onCutShort` is called
 * with the error, if there was one. The recording still has to be stopped.
 */
export async function startRecording(
  append: (pcm: Uint8Array<ArrayBuffer>) => Promise<boolean>,
  onCutShort: (error?: unknown) => void
): Promise<Recording> {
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

  let blocks: Block[] = [];
  let frames = 0;
  let cutShort = false;
  // Each append waits for the one before, as they could overtake each other
  // on the way to the native side
  let queue = Promise.resolve();
  const sendBatch = () => {
    if (!frames) return;
    const pcm = toPcm16(blocks);
    blocks = [];
    frames = 0;
    queue = queue.then(async () => {
      if (cutShort) return;
      try {
        if (await append(pcm)) return;
        cutShort = true;
        onCutShort();
      } catch (err) {
        cutShort = true;
        onCutShort(err);
      }
    });
  };

  let flushed = () => {};
  tap.port.onmessage = ({ data }: MessageEvent<Block | null>) => {
    if (!data) return flushed();
    if (cutShort) return;
    blocks.push(data);
    frames += data[0].length;
    if (frames >= ctx.sampleRate * BATCH_SECONDS) sendBatch();
  };
  master.connect(tap);
  tap.connect(silent).connect(ctx.destination);

  return {
    async stop() {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, FLUSH_TIMEOUT_MS);
        flushed = () => {
          clearTimeout(timer);
          resolve();
        };
        tap.port.postMessage("stop");
      });
      tap.port.onmessage = null;
      try {
        master.disconnect(tap);
      } catch {
        // Strudel replaced its output while this was recording
      }
      tap.disconnect();
      silent.disconnect();
      sendBatch();
      await queue;
    },
  };
}

/** Interleaves the channels as little-endian 16-bit samples */
export function toPcm16(blocks: Block[]): Uint8Array<ArrayBuffer> {
  const frames = blocks.reduce((sum, [left]) => sum + left.length, 0);
  const view = new DataView(new ArrayBuffer(frames * FRAME_BYTES));
  let offset = 0;
  const write = (sample: number) => {
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  };
  for (const [left, right] of blocks) {
    for (let i = 0; i < left.length; i++) {
      write(left[i]);
      write(right[i]);
    }
  }
  return new Uint8Array(view.buffer);
}

/** The header of a WAV file. In the app, the native side writes it instead. */
export function wavHeader(audioBytes: number, sampleRate: number): Uint8Array<ArrayBuffer> {
  const view = new DataView(new ArrayBuffer(44));
  const text = (offset: number, value: string) =>
    [...value].forEach((char, i) => view.setUint8(offset + i, char.charCodeAt(0)));

  text(0, "RIFF");
  view.setUint32(4, 36 + audioBytes, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true); // PCM header size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 2, true); // channels
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * FRAME_BYTES, true); // bytes per second
  view.setUint16(32, FRAME_BYTES, true);
  view.setUint16(34, 16, true); // bits per sample
  text(36, "data");
  view.setUint32(40, audioBytes, true);
  return new Uint8Array(view.buffer);
}
