// Reads printed sheet music from PDFs and pictures. The reading is done by
// Audiveris, which is downloaded the first time (see src-tauri/src/sheet_reader.rs).
// The state lives outside React, as the status bar and the settings both show it.
import { useSyncExternalStore } from "react";
import { listen } from "@tauri-apps/api/event";
import { confirm } from "../components/ConfirmDialog";
import {
  isTauri,
  sheetReaderCancel,
  sheetReaderInstall,
  sheetReaderRead,
  sheetReaderRemove,
  sheetReaderStatus,
  type SheetReaderProgress,
} from "../native";
import { readMxl } from "./index";
import { readMusicXml } from "./musicxml";
import { toStrudel } from "./toStrudel";

export const SCAN_TYPES = ".pdf,.png,.jpg,.jpeg,.tif,.tiff";
const MAX_BYTES = 100 * 1024 * 1024;
/** What the native side answers when it was stopped */
const CANCELLED = "cancelled";

let progress: SheetReaderProgress | null = null;
const listeners = new Set<() => void>();

function setProgress(next: SheetReaderProgress | null) {
  progress = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** What the reader is doing, or null */
export const useScanProgress = () => useSyncExternalStore(subscribe, () => progress);

/** In words, such as "Reading page 2 of 3" */
export function describeProgress({ stage, done, total }: SheetReaderProgress): string {
  if (stage === "downloading") {
    return `Downloading the PDF reader${total ? ` ${Math.floor((done / total) * 100)}%` : ""}`;
  }
  if (stage === "unpacking") return "Unpacking the PDF reader";
  return done && total ? `Reading page ${done} of ${total}` : "Reading sheet music";
}

/** Does something with the reader while showing its progress. Returns null if it was cancelled. */
async function withProgress<T>(stage: SheetReaderProgress["stage"], work: () => Promise<T>): Promise<T | null> {
  if (progress) throw new Error("The PDF reader is busy. Try again when it is done.");
  setProgress({ stage, done: 0, total: 0 });
  let stop = () => {};
  try {
    stop = await listen<SheetReaderProgress>("sheet-reader-progress", ({ payload }) => setProgress(payload));
    return await work();
  } catch (err) {
    if (err === CANCELLED) return null;
    throw err;
  } finally {
    stop();
    setProgress(null);
  }
}

export const cancelScan = () => sheetReaderCancel();

/** Downloads the reader. Returns false if that was cancelled. */
export const installReader = async () =>
  (await withProgress("downloading", () => sheetReaderInstall().then(() => true))) ?? false;

export const removeReader = () => sheetReaderRemove();

const extensionOf = (name: string) => name.split(".").pop()!.toLowerCase();
/** Whether a file is a PDF or a picture, by its name or by how it starts */
export const isScan = (name: string, bytes: Uint8Array) =>
  SCAN_TYPES.split(",").includes(`.${extensionOf(name)}`) ||
  String.fromCharCode(...bytes.subarray(0, 4)) === "%PDF";

/**
 * Reads a PDF or picture and returns the code of each piece in it, or null if
 * the person called it off. Offers to download the reader if it is not there.
 */
export async function importScan(name: string, bytes: Uint8Array): Promise<string[] | null> {
  const supported = isTauri && (await sheetReaderStatus());
  if (!supported || !supported.supported) {
    throw new Error("PDFs and pictures can only be read on Windows. Export the piece as MusicXML or MIDI instead.");
  }
  if (bytes.length > MAX_BYTES) throw new Error("This file is too big to import");
  if (!supported.installed) {
    const agreed = await confirm({
      title: "Download the PDF reader?",
      message:
        "Sheet music in PDFs and pictures is read by Audiveris, a free program that is not part of this app. " +
        "It is an 85 MB download and takes up about 170 MB. This is only needed once, and your files stay on this computer.",
      confirmLabel: "Download",
    });
    if (!agreed || !(await installReader())) return null;
  }
  const isPdf = String.fromCharCode(...bytes.subarray(0, 4)) === "%PDF";
  const scores = await withProgress("reading", () => sheetReaderRead(bytes, isPdf ? "pdf" : extensionOf(name)));
  if (!scores) return null;
  return Promise.all(
    scores.map(async (score) =>
      toStrudel(readMusicXml(await readMxl(new Uint8Array(score)), { scanned: true }), name)
    )
  );
}
