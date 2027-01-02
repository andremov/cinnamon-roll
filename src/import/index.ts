// Turns music files from other programs into Strudel code
import { readAbc } from "./abc";
import { readMidi } from "./midi";
import { parseXml, readMusicXml } from "./musicxml";
import { toStrudel } from "./toStrudel";
import { unzip } from "./unzip";

/** What the file picker offers, besides scans */
export const IMPORT_TYPES = ".mid,.midi,.kar,.musicxml,.xml,.mxl,.abc";
const MAX_BYTES = 32 * 1024 * 1024;

/** Text in UTF-8, or in UTF-16 if it is marked as such */
function decode(bytes: Uint8Array): string {
  const mark = (bytes[0] << 8) | bytes[1];
  return new TextDecoder(mark === 0xfeff ? "utf-16be" : mark === 0xfffe ? "utf-16le" : "utf-8").decode(bytes);
}

/** The score inside a zipped MusicXML file */
export async function readMxl(bytes: Uint8Array): Promise<string> {
  const container = await unzip(bytes, "META-INF/container.xml");
  const path = container && parseXml(decode(container)).querySelector("rootfile")?.getAttribute("full-path");
  const score = path && (await unzip(bytes, path));
  if (!score) throw new Error("There is no MusicXML score in this file");
  return decode(score);
}

/** Reads a music file and returns it as code. Throws with a message for the person if it cannot. */
export async function importMusic(name: string, bytes: Uint8Array): Promise<string> {
  if (bytes.length > MAX_BYTES) throw new Error("This file is too big to import");
  // Told apart by what is in them, as names can be wrong
  const start = String.fromCharCode(...bytes.subarray(0, 4));
  if (start === "MThd") return toStrudel(readMidi(bytes), name);
  const text = start.startsWith("PK") ? await readMxl(bytes) : decode(bytes);
  if (/^\s*</.test(text)) return toStrudel(readMusicXml(text), name);
  if (/^K:/m.test(text)) return toStrudel(readAbc(text), name);
  throw new Error("This is not a MIDI, MusicXML or ABC file");
}

/** Asks for files of these types. Nothing if it is cancelled. */
export function pickFiles(types: string): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = types;
    input.hidden = true;
    const finish = (files: File[]) => {
      input.remove();
      resolve(files);
    };
    input.onchange = () => finish([...(input.files ?? [])]);
    input.oncancel = () => finish([]);
    // Outside the page it can be cleaned up while the picker is open, and the choice is lost
    document.body.append(input);
    input.click();
  });
}
