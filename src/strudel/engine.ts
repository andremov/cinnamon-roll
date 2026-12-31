import * as core from "@strudel/core";
import * as miniModule from "@strudel/mini";
import * as tonalModule from "@strudel/tonal";
import * as webaudioModule from "@strudel/webaudio";
import { transpiler } from "@strudel/transpiler";
import { installSampleCache } from "./sampleCache";

// Must run before Strudel fetches anything so every sample request is cached
installSampleCache();

const {
  webaudioOutput,
  getAudioContext,
  initAudio,
  getAnalyserById,
  registerSynthSounds,
  registerZZFXSounds,
  samples,
} = webaudioModule;

// Same sample maps the upstream REPL preloads. They are fetched over the
// network, so drum and instrument samples need a connection on first use.
const SAMPLE_BASE = "https://raw.githubusercontent.com/felixroos/dough-samples/main";
const SAMPLE_MAPS = [
  "tidal-drum-machines.json",
  "piano.json",
  "Dirt-Samples.json",
  "EmuSP12.json",
  "vcsl.json",
  "mridangam.json",
];

// Every pattern is routed through this analyser so the waveform view has input
const ANALYSER_ID = 1;
const ANALYSER_FFT = 6; // superdough sizes the analyser as 2 ** (fft + 5) = 2048

export interface Hap {
  whole: { begin: number; end: number } | null;
  part: { begin: number; end: number };
  value: Record<string, any>;
  context: { locations?: Array<{ start: number | { offset: number }; end: number | { offset: number } }> };
  hasOnset: () => boolean;
}

export interface StrudelEngine {
  isPlaying: boolean;
  audioContext: AudioContext | null;
  analyserNode: AnalyserNode | null;
  cps: number;
  currentCycle: number;

  init(): Promise<void>;
  evaluate(code: string): Promise<void>;
  hush(): void;
  setCps(cps: number): void;
  dispose(): void;

  onToggle: (playing: boolean) => void;
  onError: (err: string) => void;
  onTrigger: (hap: Hap, deadline: number, duration: number, cps: number) => void;
  onLog: (msg: string) => void;
}

export function createEngine(): StrudelEngine {
  let strudelRepl: any = null;
  let initializing: Promise<void> | null = null;
  let lastEvalError: Error | null = null;

  const engine: StrudelEngine = {
    isPlaying: false,
    audioContext: null,
    analyserNode: null,
    cps: 0.5, // 120 BPM default (0.5 cps * 60 * 4 = 120)
    currentCycle: 0,

    onToggle: () => {},
    onError: () => {},
    onTrigger: () => {},
    onLog: () => {},

    init() {
      if (!initializing) {
        initializing = doInit().catch((err) => {
          initializing = null;
          engine.onError(`Failed to initialize audio: ${err.message}`);
          throw err;
        });
      }
      return initializing;
    },

    async evaluate(code: string) {
      await engine.init();

      lastEvalError = null;
      await strudelRepl.evaluate(code);
      if (lastEvalError) {
        const err: Error = lastEvalError;
        engine.onError(err.message || String(err));
        throw err;
      }
    },

    hush() {
      if (strudelRepl) {
        strudelRepl.stop();
        engine.currentCycle = 0;
      }
    },

    setCps(cps: number) {
      engine.cps = cps;
      strudelRepl?.setCps(cps);
    },

    dispose() {
      strudelRepl?.stop();
      engine.isPlaying = false;
    },
  };

  async function doInit() {
    const ctx = getAudioContext();
    if (ctx.state === "suspended") {
      await ctx.resume();
    }
    await initAudio();

    // Expose every Strudel function (stack, s, note, m, ...) to user code
    await core.evalScope(core, miniModule, tonalModule, webaudioModule);

    registerSynthSounds();
    registerZZFXSounds();
    const sampleResults = await Promise.allSettled(
      SAMPLE_MAPS.map((file) => samples(`${SAMPLE_BASE}/${file}`))
    );
    const failed = sampleResults.filter((r) => r.status === "rejected").length;
    if (failed > 0) {
      engine.onError(
        `Could not load ${failed} of ${SAMPLE_MAPS.length} sample maps (offline?). Synth sounds still work.`
      );
    }

    engine.audioContext = ctx;
    engine.analyserNode = getAnalyserById(ANALYSER_ID, 2 ** (ANALYSER_FFT + 5));

    strudelRepl = core.repl({
      defaultOutput: (hap: Hap, deadline: number, duration: number, cps: number, t: number) => {
        engine.onTrigger(hap, deadline, duration, cps);
        if (hap.whole) {
          engine.currentCycle = Math.floor(Number(hap.whole.begin));
        }
        return webaudioOutput(hap, deadline, duration, cps, t);
      },
      getTime: () => ctx.currentTime,
      transpiler,
      editPattern: (pattern: any) => pattern.analyze(ANALYSER_ID).fft(ANALYSER_FFT),
      onToggle: (playing: boolean) => {
        engine.isPlaying = playing;
        engine.onToggle(playing);
      },
      onEvalError: (err: Error) => {
        lastEvalError = err;
      },
    });
    strudelRepl.setCps(engine.cps);

    engine.onLog("Engine initialized");
  }

  return engine;
}
