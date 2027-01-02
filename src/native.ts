// Typed access to the Rust commands in src-tauri/src/lib.rs.
// Everything here needs the Tauri window; check `isTauri` before calling.
import { invoke, convertFileSrc } from "@tauri-apps/api/core";

export const isTauri = "__TAURI_INTERNALS__" in window;
export const isWindows = navigator.userAgent.includes("Windows");
export const isMac = navigator.userAgent.includes("Macintosh");

export interface DirEntry {
  name: string;
  path: string;
  is_dir: boolean;
}

export interface OpenedFile {
  path: string;
  content: string;
}

export interface LibraryInfo {
  path: string;
  files: number;
  bytes: number;
}

export interface SampleFolder {
  path: string;
  /** Sound name -> absolute file paths */
  sounds: Record<string, string[]>;
}

// Workspace and pattern files
export const getWorkspace = () => invoke<string | null>("get_workspace");
export const pickWorkspace = () => invoke<string | null>("pick_workspace");
export const listDir = (path: string) => invoke<DirEntry[]>("list_dir", { path });
export const readText = (path: string) => invoke<string>("read_text", { path });
/** Null if there is no such file. Fails if it is there but cannot be read. */
export const readTextIfExists = (path: string) => invoke<string | null>("read_text_if_exists", { path });
export const writeText = (path: string, content: string) => invoke<void>("write_text", { path, content });
export const openFileDialog = () => invoke<OpenedFile | null>("open_file_dialog");
export const saveFileDialog = (content: string, suggestedName: string) =>
  invoke<string | null>("save_file_dialog", { content, suggestedName });
/** Gives a pattern in the open folder another name, and returns its new path. Fails if the name is taken. */
export const renameFile = (path: string, name: string) => invoke<string>("rename_file", { path, name });
/** Copies a pattern in the open folder next to itself, and returns the path of the copy */
export const duplicateFile = (path: string) => invoke<string>("duplicate_file", { path });
/** Moves a pattern in the open folder to the recycle bin */
export const deleteFile = (path: string) => invoke<void>("delete_file", { path });

// Sample library
export const sampleLibraryInfo = () => invoke<LibraryInfo>("sample_library_info");
export const revealSampleLibrary = () => invoke<void>("reveal_sample_library");
export const sampleCacheLookup = (url: string) => invoke<string | null>("sample_cache_lookup", { url });
export const sampleCacheStore = (url: string, bytes: Uint8Array) =>
  invoke<void>("sample_cache_store", bytes, { headers: { "sample-url": url } });
export const listSampleFolders = () => invoke<SampleFolder[]>("list_sample_folders");
export const pickSampleFolder = () => invoke<SampleFolder | null>("pick_sample_folder");
export const removeSampleFolder = (path: string) => invoke<void>("remove_sample_folder", { path });

// Sheet music in PDFs and pictures
export interface SheetReaderStatus {
  /** Whether there is a version for this computer */
  supported: boolean;
  installed: boolean;
  bytes: number;
}
/** Arrives as the `sheet-reader-progress` event. Counts bytes or pages, with a total of 0 if it is not known. */
export interface SheetReaderProgress {
  stage: "downloading" | "unpacking" | "reading";
  done: number;
  total: number;
}
export const sheetReaderStatus = () => invoke<SheetReaderStatus>("sheet_reader_status");
/** Downloads the program that reads sheet music. Fails with "cancelled" if it was stopped. */
export const sheetReaderInstall = () => invoke<void>("sheet_reader_install");
export const sheetReaderRemove = () => invoke<void>("sheet_reader_remove");
/** Stops a download, or reading a file */
export const sheetReaderCancel = () => invoke<void>("sheet_reader_cancel");
/** Returns the bytes of a zipped MusicXML file for each piece. Fails with "cancelled" if it was stopped. */
export const sheetReaderRead = (file: Uint8Array, type: string) =>
  invoke<number[][]>("sheet_reader_read", file, { headers: { "file-type": type } });

// Audio
/** Starts a WAV file in the app's recordings folder */
export const recordingStart = (sampleRate: number) =>
  invoke<{ id: number; path: string }>("recording_start", { sampleRate });
/** Adds 16-bit stereo audio. Batches are numbered from 0. Returns false once the file is full. */
export const recordingAppend = (id: number, batch: number, pcm: Uint8Array) =>
  invoke<boolean>("recording_append", pcm, {
    headers: { "recording-id": String(id), "recording-batch": String(batch) },
  });
/** Returns false if nothing was recorded, in which case there is no file */
export const recordingFinish = (id: number) => invoke<boolean>("recording_finish", { id });
/** Asks where to save a finished recording and moves it there. Null if cancelled. */
export const recordingSave = (id: number) => invoke<string | null>("recording_save", { id });
/** Repairs recordings that were cut short by the app closing, and says where they are */
export const recordingRecover = () => invoke<Array<{ path: string; error: string | null }>>("recording_recover");
export const sendOsc = (message: {
  host: string;
  port: number;
  address: string;
  args: Array<string | number | boolean>;
  timestampMs: number;
}) => invoke<void>("send_osc", message);

// Window
export interface WindowControls {
  /** Width in CSS pixels of the corner holding the system's window buttons, or 0 */
  width: number;
  height: number;
  maximized: boolean;
  /** Height in CSS pixels of the page's top that a maximized window hangs off the screen, or 0 */
  overhang: number;
}
export const windowControls = () => invoke<WindowControls>("window_controls");
/** Sets the colour (0xRRGGBB) behind the system's window buttons on Windows, and whether their glyphs are light */
export const setTitleBarTheme = (color: number, dark: boolean) =>
  invoke<void>("set_title_bar_theme", { color, dark });

/** Tells the native side whether closing the window would lose edits */
export const setUnsaved = (unsaved: boolean) => invoke<void>("set_unsaved", { unsaved });
/** Answers the `confirm-close` event, to show that the window is responding */
export const closePromptShown = () => invoke<void>("close_prompt_shown");
/** Closes the window as its close button does, asking first if there are unsaved edits */
export const closeWindow = () => invoke<void>("close_window");
export const discardAndClose = () => invoke<void>("discard_and_close");

/** Opens a web page in the computer's own browser */
export const openUrl = (url: string) => invoke<void>("open_url", { url });

// Command-line tool and assistant
export const controlReply = (id: number, result: unknown) => invoke<void>("control_reply", { id, result });

/** A saved chat with the assistant */
export interface AgentThread {
  id: string;
  title: string;
  /** When it was last saved, in milliseconds since 1970 */
  updated: number;
  /** The start of the assistant's last reply, or empty if it has not replied */
  preview: string;
}
/** Without a model, Claude Code picks one */
export const agentSend = (thread: string, text: string, model: string | null) =>
  invoke<void>("agent_send", { thread, text, model });
export const agentStop = () => invoke<void>("agent_stop");
/** The saved chats of the open folder, most recent first */
export const agentThreads = () => invoke<AgentThread[]>("agent_threads");
export const agentThreadLoad = (id: string) => invoke<unknown>("agent_thread_load", { id });
export const agentThreadSave = (id: string, title: string, items: unknown) =>
  invoke<void>("agent_thread_save", { id, title, items });
export const agentThreadDelete = (id: string) => invoke<void>("agent_thread_delete", { id });

/** URL the webview can load a local file from */
export const fileUrl = (path: string) => convertFileSrc(path);

export function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}
