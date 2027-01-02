// Plays one sound so it can be heard before it goes into a pattern. The sound
// is triggered directly: no code is run, and neither the playing pattern nor
// its effects are touched.
import { isNote, noteToMidi } from "@strudel/core";
import { getAudioContext, getLoadedBuffer, getSampleInfo, getSound } from "@strudel/webaudio";
import { initAudio } from "./setup";
import type { SoundEntry } from "./sounds";
import { getSpeakers } from "./volume";

/** Middle C, or the nearest note an instrument has a recording of */
const PREVIEW_NOTE = 60;
const NOTE_SECONDS = 0.8;
/** Enough to recognise a loop or a long recording by */
const MAX_SECONDS = 5;
/** Strudel's own level for a sound without .gain() */
const LEVEL = 0.8;
/** Synthesized drums, which are tuned low unless they are given a note */
const DRUM_SYNTHS = new Set(["sbd", "goabd"]);
/** Parts for building other sounds, which are silent by themselves */
const SILENT: Record<string, string> = {
  one: "one is a constant signal for modulating other sounds. It is silent by itself.",
  bus: "bus plays what patterns send to it with .bus(). It is silent by itself.",
};
const CPS = 0.5;

/** Files known to load, by URL */
const loadable = new Set<string>();
/** Counts previews, so that one which finishes loading late knows it has been replaced */
let latest = 0;
let stopCurrent: (() => void) | null = null;

/** Cuts off the sound being previewed, and drops one that is still loading */
export function stopPreview(): void {
  latest++;
  stopCurrent?.();
  stopCurrent = null;
}

/** Of the notes there are recordings of, the one nearest middle C that has variation `n` */
function nearestNote(notes: Record<string, string[]>, n: number): number {
  const usable = Object.keys(notes).filter((note) => isNote(note));
  const withVariation = usable.filter((note) => notes[note].length > n);
  const distances = (withVariation.length ? withVariation : usable).map((note): number => noteToMidi(note));
  return distances.reduce(
    (best, note) => (Math.abs(note - PREVIEW_NOTE) < Math.abs(best - PREVIEW_NOTE) ? note : best),
    distances[0] ?? PREVIEW_NOTE
  );
}

/** What a pattern would pass along for the sound */
export function previewValue(name: string, n: number, { data }: SoundEntry): Record<string, unknown> {
  const value: Record<string, unknown> = { s: name, duration: NOTE_SECONDS };
  const files = data.samples ?? data.tables;
  // To a plain synth, n means something else: how many partials it has
  if (files) value.n = n;
  if (data.type === "sample") {
    // A single recording plays as it is, to its end. Held notes would go on for
    // as long as they were recorded, so they get a length.
    if (files && !Array.isArray(files)) Object.assign(value, { note: nearestNote(files, n), clip: 1, release: 0.3 });
  } else if (!DRUM_SYNTHS.has(name)) {
    Object.assign(value, { note: PREVIEW_NOTE, release: 0.2 });
  }
  return value;
}

// Strudel remembers a file that failed to load and never asks for it again, so
// a preview while offline would leave the sound broken for patterns as well.
// This finds out first. It goes through the sample library, which keeps the file.
async function checkLoads(url: string) {
  if (loadable.has(url) || getLoadedBuffer(url)) return;
  const response = await fetch(url.replace("#", "%23"));
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  await response.arrayBuffer();
  loadable.add(url);
}

/**
 * Plays a sound, replacing the previous preview. Resolves once it is heard, or
 * has been replaced by another one, and rejects with the reason if it cannot play.
 */
export async function previewSound(key: string, n: number): Promise<void> {
  stopPreview();
  const turn = latest;
  const entry: SoundEntry | undefined = getSound(key);
  if (!entry) throw new Error(`${key} is no longer loaded.`);
  const files = entry.data.samples ?? entry.data.tables;
  if (!files && SILENT[key]) throw new Error(SILENT[key]);

  await initAudio();
  const ctx: AudioContext = getAudioContext();
  if (ctx.state === "suspended") await ctx.resume();

  const value = previewValue(key, n, entry);
  if (files) {
    try {
      await checkLoads(getSampleInfo(value, files).url);
    } catch (err) {
      if (turn !== latest) return;
      console.error(`Could not load ${key}:`, err);
      throw new Error("Could not load this sound. Check your internet connection and try again.");
    }
  }

  // Past Strudel's own output, straight to the app's volume. That output is
  // what gets recorded, and it puts the effects of the playing pattern on
  // everything that shares a channel.
  const output = ctx.createGain();
  output.gain.value = LEVEL;
  output.connect(getSpeakers());
  let cut: (() => void) | null = null;
  const onEnded = () => {
    output.disconnect();
    if (stopCurrent === cut) stopCurrent = null;
  };

  // A sound has to be started a little ahead of time, and Strudel drops one
  // that was still being decoded when its time came. By then it is decoded.
  for (let lead = 0.03; turn === latest; lead *= 2) {
    if (lead > 1) throw new Error("This sound took too long to load. Try again.");
    const start = ctx.currentTime + lead;
    let handle: { node: AudioNode; stop?: (time: number) => void } | undefined;
    try {
      handle = (await entry.onTrigger(start, { ...value }, onEnded, CPS)) as typeof handle;
    } catch (err) {
      if (turn !== latest) break;
      output.disconnect();
      console.error(`Could not play ${key}:`, err);
      throw new Error("Strudel could not play this sound. If you were offline earlier, restart the app and try again.");
    }
    if (!handle) continue;

    const { node, stop } = handle;
    const end = (time: number) => {
      output.gain.setTargetAtTime(0, time, 0.01);
      stop?.(time + 0.1);
    };
    if (turn !== latest) {
      // It was replaced while it was being decoded, so it must not be heard
      stop?.(ctx.currentTime);
      break;
    }
    node.connect(output);
    if (files && value.clip === undefined) end(start + MAX_SECONDS);
    stopCurrent = cut = () => {
      output.gain.cancelScheduledValues(ctx.currentTime);
      end(ctx.currentTime);
    };
    return;
  }
  output.disconnect();
}
