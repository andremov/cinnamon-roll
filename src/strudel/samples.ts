// Sample packs (downloaded from the network into the library) and local
// sample folders (the user's own audio files).
import { samples } from "@strudel/webaudio";
import { fileUrl, isTauri, listSampleFolders, type SampleFolder } from "../native";
import { ensureCached } from "./sampleCache";

const PACK_BASE = "https://raw.githubusercontent.com/felixroos/dough-samples/main";

export interface SamplePack {
  id: string;
  title: string;
  description: string;
  url: string;
}

// The same sample maps the upstream REPL loads at startup
export const SAMPLE_PACKS: SamplePack[] = [
  { id: "tidal-drum-machines", title: "Drum machines", description: "Classic drum machines, used with .bank()" },
  { id: "Dirt-Samples", title: "Dirt Samples", description: "The standard Tidal sample set (bd, sd, hh, ...)" },
  { id: "piano", title: "Piano", description: "Multi-sampled grand piano" },
  { id: "vcsl", title: "VCSL", description: "Orchestral and world percussion" },
  { id: "EmuSP12", title: "Emu SP-12", description: "Default drum sounds" },
  { id: "mridangam", title: "Mridangam", description: "South Indian percussion" },
].map((pack) => ({ ...pack, url: `${PACK_BASE}/${pack.id}.json` }));

/** Registers every pack's sounds. Audio files load lazily on first use. */
export async function registerSamplePacks(): Promise<number> {
  const results = await Promise.allSettled(SAMPLE_PACKS.map((pack) => samples(pack.url)));
  return results.filter((r) => r.status === "rejected").length;
}

/** Lists every audio file URL a pack refers to */
async function packFileUrls(pack: SamplePack): Promise<string[]> {
  const map = await fetch(pack.url).then((res) => res.json());
  const base: string = map._base ?? pack.url.slice(0, pack.url.lastIndexOf("/") + 1);
  const urls = new Set<string>();
  for (const [key, value] of Object.entries(map)) {
    if (key.startsWith("_")) continue;
    const groups = typeof value === "string" || Array.isArray(value) ? [value] : Object.values(value as object);
    for (const file of groups.flat()) {
      if (typeof file === "string") urls.add(new URL(base + file).href);
    }
  }
  return [...urls];
}

export interface PackProgress {
  done: number;
  total: number;
  failed: number;
}

/** Downloads every file of a pack into the library, a few at a time */
export async function downloadPack(
  pack: SamplePack,
  onProgress: (progress: PackProgress) => void,
  signal: AbortSignal
): Promise<PackProgress> {
  const urls = await packFileUrls(pack);
  const progress: PackProgress = { done: 0, total: urls.length, failed: 0 };
  onProgress({ ...progress });

  let next = 0;
  const worker = async () => {
    while (next < urls.length && !signal.aborted) {
      const url = urls[next++];
      try {
        await ensureCached(url);
      } catch {
        progress.failed++;
      }
      progress.done++;
      onProgress({ ...progress });
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  return progress;
}

/** Registers the sounds of one local folder and returns how many there are */
export function registerSampleFolder(folder: SampleFolder): number {
  const map: Record<string, string[]> = {};
  for (const [name, files] of Object.entries(folder.sounds)) {
    map[name] = files.map(fileUrl);
  }
  samples(map, "");
  return Object.keys(map).length;
}

export async function registerSampleFolders(): Promise<SampleFolder[]> {
  if (!isTauri) return [];
  const folders = await listSampleFolders();
  folders.forEach(registerSampleFolder);
  return folders;
}
