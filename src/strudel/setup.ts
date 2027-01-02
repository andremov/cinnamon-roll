// One-time Strudel setup shared by the whole app: exposes Strudel's functions
// to pattern code, registers sounds, and prepares audio.
import * as core from "@strudel/core";
import * as mini from "@strudel/mini";
import * as tonal from "@strudel/tonal";
import * as webaudio from "@strudel/webaudio";
import * as draw from "@strudel/draw";
import * as midi from "@strudel/midi";
import * as codemirror from "@strudel/codemirror";
import { createOscScope } from "./osc";
import { installSampleCache } from "./sampleCache";
import { registerSampleFolders, registerSamplePacks, SAMPLE_PACKS } from "./samples";
import { isSoundName } from "./sounds";
import { routeThroughVolume } from "./volume";

// Must run before Strudel fetches anything so every sample request is cached
installSampleCache();

const AUDIO_DEVICE_KEY = "strudel-desktop.audioDevice";

let prebaked: Promise<void> | null = null;
let audioReady: Promise<void> | null = null;

/** Makes every Strudel function available to pattern code and loads sounds */
export function prebake(): Promise<void> {
  prebaked ??= (async () => {
    await core.evalScope(core, mini, tonal, webaudio, draw, midi, codemirror, createOscScope());
    webaudio.registerSynthSounds();
    webaudio.registerZZFXSounds();
    const [failed] = await Promise.all([
      registerSamplePacks(),
      registerSampleFolders().catch((err) => core.logger(`[samples] ${err}`, "error")),
    ]);
    if (failed > 0) {
      core.logger(
        `[samples] ${failed} of ${SAMPLE_PACKS.length} sample maps could not be loaded. Synth sounds still work.`,
        "warning"
      );
    }
  })();
  return prebaked;
}

/** Starts the audio engine on the saved output device. Safe to call repeatedly. */
export async function initAudio(): Promise<void> {
  await (audioReady ??= webaudio.initAudio({
    audioDeviceName: getAudioDeviceName() ?? undefined,
  }));
  routeThroughVolume();
}

export function getAudioDeviceName(): string | null {
  return localStorage.getItem(AUDIO_DEVICE_KEY);
}

/** Lists output devices by name. Asks for microphone permission, which the
 * browser requires before it reveals device names. */
export async function listAudioDevices(): Promise<string[]> {
  const devices: Map<string, string> = await webaudio.getAudioDevices();
  return [...devices.keys()];
}

export async function setAudioDevice(name: string): Promise<void> {
  const devices: Map<string, string> = await webaudio.getAudioDevices();
  const id = devices.get(name);
  if (id === undefined) throw new Error(`Unknown audio device: ${name}`);
  await initAudio();
  await webaudio.getAudioContext().setSinkId(id);
  localStorage.setItem(AUDIO_DEVICE_KEY, name);
}

/** Lists MIDI outputs. Triggers the MIDI permission prompt on first use. */
export async function listMidiOutputs(): Promise<string[]> {
  await midi.enableWebMidi();
  return midi.WebMidi.outputs.map((output: { name: string }) => output.name);
}

/** Names usable with s("..."), optionally only those containing `filter` */
export function listSounds(filter = ""): string[] {
  const needle = filter.toLowerCase();
  return Object.keys(webaudio.soundMap.get())
    .filter((name) => isSoundName(name) && name.toLowerCase().includes(needle))
    .sort();
}
