// The list behind the Sounds view: what Strudel has registered, sorted into
// groups a musician would look under, and the code that plays each sound.
import { useSyncExternalStore } from "react";
import { soundMap } from "@strudel/webaudio";
import { baseName } from "../native";
import { DRUM_MACHINES_TAG, FOLDER_TAG, SAMPLE_PACKS } from "./samples";

export type SoundKind = "folder" | "sample" | "synth" | "machine";

/** What the code for a sound is made from */
export interface SoundCode {
  /** The name that works on its own, such as RolandTR808_bd */
  name: string;
  /** For a drum machine sound, the name to give .bank() and the part that goes in s() */
  machine?: { bank: string; part: string };
}

export interface Sound extends SoundCode {
  /** The name Strudel has it under, which is in lower case */
  key: string;
  kind: SoundKind;
  /** The heading it is listed under */
  group: string;
  /** What is written in its row, since the heading already names the drum machine */
  label: string;
  /** What a short drum name stands for, or an empty string */
  hint: string;
  /** Other names for the same sound */
  aliases: string[];
  /** How many files there are to choose between with n */
  variations: number;
  /** Everything the search looks at, in lower case */
  searchText: string;
}

/** The parts of an entry in Strudel's sound map that are used here */
export interface SoundEntry {
  onTrigger: (...args: any[]) => unknown;
  data: {
    /** "sample", "wavetable", "synth" or "input" */
    type?: string;
    /** File URLs, or file URLs by note for an instrument with a recording per note */
    samples?: string[] | Record<string, string[]>;
    /** The file URLs of a wavetable */
    tables?: string[] | Record<string, string[]>;
    /** Where the sound came from, set in samples.ts */
    tag?: string;
  };
}
type SoundEntries = Record<string, SoundEntry | undefined>;

/** Strudel also registers the settings in a sample map, such as _base, as if they were sounds */
export const isSoundName = (key: string) => !key.startsWith("_");

const KIND_ORDER: SoundKind[] = ["folder", "sample", "synth", "machine"];

// The short names Tidal and Strudel use for drums
const DRUM_NAMES: Record<string, string> = {
  bd: "Kick drum",
  sd: "Snare drum",
  hh: "Closed hi-hat",
  oh: "Open hi-hat",
  cp: "Clap",
  cb: "Cowbell",
  cr: "Crash cymbal",
  rd: "Ride cymbal",
  rim: "Rimshot",
  ht: "High tom",
  mt: "Mid tom",
  lt: "Low tom",
  sh: "Shaker",
  tb: "Tambourine",
  perc: "Percussion",
  misc: "Other sounds",
  fx: "Effects",
};

const filesOf = ({ data }: SoundEntry) => data.samples ?? data.tables;

/** How many variations there are, which for a pitched instrument is the most any note has */
function countVariations(entry: SoundEntry): number {
  const files = filesOf(entry);
  if (!files) return 1;
  const lists = Array.isArray(files) ? [files] : Object.values(files);
  return Math.max(1, ...lists.map((list) => list.length));
}

/**
 * Strudel keeps sound names in lower case, and ignores case when it looks one
 * up. The drum machine folders are named as people write them, so the name
 * comes from there.
 */
function machineName(bank: string, entry: SoundEntry): string {
  const files = filesOf(entry);
  const first = Array.isArray(files) ? files[0] : undefined;
  return first?.split("/").find((part) => part.toLowerCase() === bank) ?? bank;
}

function describe(key: string, entry: SoundEntry): Omit<Sound, "aliases" | "searchText"> {
  const { type, tag } = entry.data;
  const shared = { key, name: key, label: key, hint: DRUM_NAMES[key] ?? "", variations: countVariations(entry) };
  if (tag?.startsWith(FOLDER_TAG)) {
    return { ...shared, kind: "folder", group: baseName(tag.slice(FOLDER_TAG.length)) };
  }
  const split = key.lastIndexOf("_");
  if (tag === DRUM_MACHINES_TAG && split > 0) {
    const part = key.slice(split + 1);
    const bank = machineName(key.slice(0, split), entry);
    return {
      ...shared,
      name: `${bank}_${part}`,
      label: part,
      hint: DRUM_NAMES[part] ?? "",
      machine: { bank, part },
      kind: "machine",
      group: bank,
    };
  }
  if (type === "synth" || type === "input") return { ...shared, kind: "synth", group: "Synths" };
  // Patterns can load samples of their own with samples("...")
  const pack = SAMPLE_PACKS.find(({ id }) => id === tag);
  return { ...shared, kind: "sample", group: pack?.title ?? "Loaded by a pattern" };
}

/** Everything in the sound map, in the order it is listed */
export function buildSounds(entries: SoundEntries): Sound[] {
  const byEntry = new Map<SoundEntry, { key: string; entry: SoundEntry; aliases: string[] }>();
  for (const [key, entry] of Object.entries(entries)) {
    if (!entry || !isSoundName(key)) continue;
    // An alias is a second name for the very same entry
    const known = byEntry.get(entry);
    if (known) known.aliases.push(key);
    else byEntry.set(entry, { key, entry, aliases: [] });
  }

  const packOrder = new Map(SAMPLE_PACKS.map(({ title }, index) => [title, index]));
  const groupRank = ({ kind, group }: Sound) => (kind === "sample" ? packOrder.get(group) ?? packOrder.size : 0);
  const { compare } = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
  return [...byEntry.values()]
    .map(({ key, entry, aliases }) => {
      const sound = describe(key, entry);
      const searchText = [sound.name, sound.hint, sound.group, ...aliases].join(" ").toLowerCase();
      return { ...sound, aliases, searchText };
    })
    .sort(
      (a, b) =>
        KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
        groupRank(a) - groupRank(b) ||
        compare(a.group, b.group) ||
        compare(a.label, b.label)
    );
}

/** The sounds of one kind, or of all of them, that match every word of a search */
export function filterSounds(sounds: Sound[], kind: SoundKind | "all", query: string): Sound[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return sounds.filter(
    (sound) => (kind === "all" || sound.kind === kind) && words.every((word) => sound.searchText.includes(word))
  );
}

let listed: { entries: SoundEntries; sounds: Sound[] } | null = null;

function currentSounds(): Sound[] {
  const entries: SoundEntries = soundMap.get();
  if (listed?.entries !== entries) listed = { entries, sounds: buildSounds(entries) };
  return listed.sounds;
}

const NO_SOUNDS: Sound[] = [];
const ignoreSounds = () => () => {};
const subscribeToSounds = (listener: () => void): (() => void) => {
  // Packs register hundreds of sounds one by one, and each one is announced.
  // Waiting a moment makes that one new list and not hundreds.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = soundMap.listen(() => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      currentSounds();
      listener();
    }, 50);
  });
  return () => {
    clearTimeout(timer);
    stop();
  };
};

/** The list of sounds, kept up to date while `active` */
export function useSounds(active: boolean): Sound[] {
  return useSyncExternalStore(active ? subscribeToSounds : ignoreSounds, active ? currentSounds : () => NO_SOUNDS);
}

/** Whether mini-notation reads a name as one word. It takes one made of digits for a number. */
const fitsMiniNotation = (name: string) => /^[\p{L}\d~#.^_-]+$/u.test(name) && /[\p{L}]/u.test(name);

const withVariation = (name: string, n: number) => (n > 0 ? `${name}:${n}` : name);

/** The name to put in a string of mini-notation. `inBank` if the string's pattern has a .bank() */
export function soundName({ name, machine }: SoundCode, n: number, inBank = false): string {
  return withVariation(inBank && machine ? machine.part : name, n);
}

/** A whole expression that plays the sound */
export function soundExpression({ name, machine }: SoundCode, n: number): string {
  if (machine) return `s("${withVariation(machine.part, n)}").bank("${machine.bank}")`;
  if (fitsMiniNotation(name)) return `s("${withVariation(name, n)}")`;
  // Strudel leaves a string in single quotes as it is
  const quoted = `s('${name.replace(/[\\']/g, "\\$&")}')`;
  return n > 0 ? `${quoted}.n(${n})` : quoted;
}
