// How loud the app is. The volume sits between everything that makes sound and
// the speakers, after the output that gets recorded, so turning it down while
// recording does not make the recording any quieter.
import { useSyncExternalStore } from "react";
import { getAudioContext, getSuperdoughAudioController } from "@strudel/webaudio";

const VOLUME_KEY = "strudel-desktop.volume";
const MUTED_KEY = "strudel-desktop.muted";
/** Long enough that a change does not click */
const FADE_SECONDS = 0.015;

interface Volume {
  /** From 0 to 1, as shown on the slider */
  level: number;
  muted: boolean;
}

function load(): Volume {
  const level = Number.parseFloat(localStorage.getItem(VOLUME_KEY) ?? "1");
  return { level: level >= 0 && level <= 1 ? level : 1, muted: localStorage.getItem(MUTED_KEY) === "1" };
}

let volume = load();
let speakers: GainNode | null = null;
let routed: AudioNode | null = null;
const listeners = new Set<() => void>();

/** Squared, since loudness is not heard in proportion to gain */
const toGain = ({ level, muted }: Volume) => (muted ? 0 : level ** 2);

/** What to connect to in place of the audio context's own destination */
export function getSpeakers(): GainNode {
  const ctx: AudioContext = getAudioContext();
  if (speakers?.context !== ctx) {
    speakers = new GainNode(ctx);
    speakers.gain.value = toGain(volume);
    speakers.connect(ctx.destination);
  }
  return speakers;
}

/** Puts the volume between Strudel's output and the speakers. Safe to call repeatedly. */
export function routeThroughVolume(): void {
  const master: AudioNode = getSuperdoughAudioController().output.destinationGain;
  if (routed === master) return;
  master.disconnect(getAudioContext().destination);
  master.connect(getSpeakers());
  routed = master;
}

function update(next: Volume) {
  volume = next;
  localStorage.setItem(VOLUME_KEY, String(next.level));
  localStorage.setItem(MUTED_KEY, next.muted ? "1" : "0");
  // Before anything has played there is nothing to turn down yet
  speakers?.gain.setTargetAtTime(toGain(next), speakers.context.currentTime, FADE_SECONDS);
  listeners.forEach((listener) => listener());
}

/** Moving the slider also unmutes */
export const setVolume = (level: number) => update({ level, muted: false });

/** Unmuting at zero would stay silent, so it goes back to full volume */
export function toggleMuted(): void {
  const silent = volume.muted || volume.level === 0;
  update(silent ? { level: volume.level || 1, muted: false } : { ...volume, muted: true });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const useVolume = () => useSyncExternalStore(subscribe, () => volume);
