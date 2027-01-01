// Stand-ins for the browser features jsdom lacks, so that the real Strudel
// packages can run in tests. Import this before anything that loads Strudel.
import { vi } from "vitest";

/** A parameter of an audio node. Scheduled changes are accepted and ignored. */
class FakeParam {
  value = 0;
  defaultValue = 0;
  setValueAtTime = vi.fn(() => this);
  linearRampToValueAtTime = vi.fn(() => this);
  exponentialRampToValueAtTime = vi.fn(() => this);
  setTargetAtTime = vi.fn(() => this);
  setValueCurveAtTime = vi.fn(() => this);
  cancelScheduledValues = vi.fn(() => this);
}

export class FakeNode {
  gain = new FakeParam();
  frequency = new FakeParam();
  detune = new FakeParam();
  offset = new FakeParam();
  pan = new FakeParam();
  playbackRate = new FakeParam();
  Q = new FakeParam();
  parameters = { get: () => new FakeParam() };
  port = { postMessage: vi.fn(), onmessage: null };
  channelCount = 2;
  maxChannelCount = 2;
  buffer: unknown = null;
  onended: (() => void) | null = null;
  outputs: unknown[] = [];
  constructor(readonly context?: unknown) {}
  connect = vi.fn((target: unknown) => {
    this.outputs.push(target);
    return target;
  });
  disconnect = vi.fn();
  start = vi.fn();
  stop = vi.fn();
  addEventListener = vi.fn();
  removeEventListener = vi.fn();
}

const createNode = (context: unknown) => new FakeNode(context);

/** How many seconds of sound a decoded file has */
const FILE_SECONDS = 1;

export class FakeAudioContext {
  static created: FakeAudioContext[] = [];
  state = "running";
  sampleRate = 44100;
  sinkId = "";
  destination = new FakeNode(this);
  audioWorklet = { addModule: vi.fn(async () => {}) };
  private readonly startedAt = performance.now();
  constructor() {
    FakeAudioContext.created.push(this);
  }
  get currentTime() {
    return (performance.now() - this.startedAt) / 1000;
  }
  resume = vi.fn(async () => {
    this.state = "running";
  });
  close = vi.fn(async () => {});
  decodeAudioData = vi.fn(async () => this.createBuffer());
  createBuffer = vi.fn(() => ({
    duration: FILE_SECONDS,
    length: 8,
    numberOfChannels: 1,
    sampleRate: 44100,
    getChannelData: () => new Float32Array(8),
    copyToChannel: () => {},
  }));
  createGain = vi.fn(() => createNode(this));
  createOscillator = vi.fn(() => createNode(this));
  createBufferSource = vi.fn(() => createNode(this));
  createBiquadFilter = vi.fn(() => createNode(this));
  createStereoPanner = vi.fn(() => createNode(this));
  createAnalyser = vi.fn(() => createNode(this));
  createConstantSource = vi.fn(() => createNode(this));
  createPeriodicWave = vi.fn(() => ({}));
}

for (const name of ["AudioContext", "OfflineAudioContext", "BaseAudioContext"]) vi.stubGlobal(name, FakeAudioContext);
for (const name of [
  "AudioNode",
  "GainNode",
  "ChannelMergerNode",
  "ChannelSplitterNode",
  "StereoPannerNode",
  "ConstantSourceNode",
  "WaveShaperNode",
  "AudioWorkletNode",
]) {
  vi.stubGlobal(name, FakeNode);
}

vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
);
// Nothing is drawn, so every call on the canvas is accepted and ignored
const canvasContext = new Proxy({}, { get: () => () => undefined, set: () => true });
HTMLCanvasElement.prototype.getContext = (() => canvasContext) as unknown as HTMLCanvasElement["getContext"];

// The code editor measures text
const noBox = () => new DOMRect();
globalThis.DOMRect ??= class {
  x = 0;
  y = 0;
  width = 0;
  height = 0;
  top = 0;
  left = 0;
  right = 0;
  bottom = 0;
} as unknown as typeof DOMRect;
Range.prototype.getBoundingClientRect = noBox;
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
