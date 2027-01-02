import { useCallback, useEffect, useRef, useState } from "react";
import { confirm } from "../components/ConfirmDialog";
import {
  baseName,
  deleteFile as deleteOnDisk,
  duplicateFile as duplicateOnDisk,
  getWorkspace,
  isTauri,
  isWindows,
  listDir,
  openFileDialog,
  pickWorkspace,
  readText,
  readTextIfExists,
  renameFile as renameOnDisk,
  saveFileDialog,
  writeText,
  type DirEntry,
} from "../native";
import { IMPORT_TYPES, importMusic, pickFiles } from "../import";
import { importScan, isScan, SCAN_TYPES } from "../import/scan";
import { useAutoSave } from "@/lib/autoSave";
import { toEditorLines, toFileLines } from "@/lib/lineEndings";

const OPEN_FILES_KEY = "strudel-desktop.openFiles";
/** Where the one open file was remembered before there were tabs */
const LAST_FILE_KEY = "strudel-desktop.lastFile";
/** Copies of patterns with unsaved edits, to bring back after a crash */
const RECOVERY_KEY = "strudel-desktop.recovery";
/** How long to wait after an edit before saving it automatically */
const AUTO_SAVE_MS = 1000;

/** A pattern open in a tab */
export interface OpenDocument {
  id: string;
  /** The file it was read from or saved to, or null if it has never been saved */
  path: string | null;
  /** The name on its tab */
  name: string;
  code: string;
  /** The code as it is on disk, to tell whether there are unsaved edits */
  savedCode: string;
  /** Set once the file turns out to be gone, which leaves this tab with the only copy */
  missing?: boolean;
}

interface Tabs {
  documents: OpenDocument[];
  activeId: string;
}

interface WorkspaceOptions {
  /** Code a new pattern starts with */
  blankCode: string;
  /** Puts a document in the editor */
  showDocument: (id: string, code: string) => void;
  /** Gives an open document newer code from its file, in a way that can be undone */
  reloadDocument: (id: string, code: string) => void;
  /** Tells the editor a document is gone */
  closeDocument: (id: string) => void;
  log: (message: string, type?: "info" | "error") => void;
}

let nextDocumentId = 1;

function newDocument(path: string | null, text: string, name?: string): OpenDocument {
  const code = toEditorLines(text);
  return { id: String(nextDocumentId++), path, name: path ? baseName(path) : (name ?? "Untitled"), code, savedCode: code };
}

/** Windows paths differ in case and slashes without naming different files */
function samePath(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  const normalize = (path: string) => path.replace(/\\/g, "/").toLowerCase();
  return normalize(a) === normalize(b);
}

const isEdited = (document: OpenDocument) => document.code !== document.savedCode;
/** Whether closing the document would lose something */
export const isDirty = (document: OpenDocument) => isEdited(document) || document.missing === true;

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

function rememberOpenFiles(tabs: Tabs) {
  const paths = tabs.documents.flatMap((document) => (document.path ? [document.path] : []));
  const active = tabs.documents.find((document) => document.id === tabs.activeId)?.path ?? null;
  localStorage.setItem(OPEN_FILES_KEY, JSON.stringify({ paths, active }));
}

function recallOpenFiles(): { paths: string[]; active: string | null } {
  try {
    const stored = JSON.parse(localStorage.getItem(OPEN_FILES_KEY) ?? "null");
    if (stored && Array.isArray(stored.paths)) return stored;
  } catch {
    // Falls through to the older key
  }
  const last = localStorage.getItem(LAST_FILE_KEY);
  return { paths: last ? [last] : [], active: last };
}

interface Recovery {
  documents: Pick<OpenDocument, "path" | "name" | "code" | "savedCode">[];
  /** Which of the documents was on show, or -1 if it was one without unsaved edits */
  active: number;
}

function rememberUnsaved(tabs: Tabs) {
  const unsaved = tabs.documents.filter(isDirty);
  const recovery: Recovery = {
    documents: unsaved.map(({ path, name, code, savedCode }) => ({ path, name, code, savedCode })),
    active: unsaved.findIndex((document) => document.id === tabs.activeId),
  };
  try {
    localStorage.setItem(RECOVERY_KEY, JSON.stringify(recovery));
  } catch (err) {
    // Out of space. Editing has to carry on regardless.
    console.error("Could not keep a recovery copy:", err);
  }
}

/** The tabs to start with: the patterns left with unsaved edits, or else a new one */
function initialTabs(blankCode: string): Tabs & { recoveredActiveId: string | null } {
  try {
    const stored: Recovery | null = JSON.parse(localStorage.getItem(RECOVERY_KEY) ?? "null");
    if (stored?.documents.length) {
      const documents = stored.documents.map(({ path, name, code, savedCode }) => ({
        ...newDocument(path ?? null, code, name),
        savedCode: path ? toEditorLines(savedCode) : blankCode,
      }));
      const recoveredActiveId = documents[stored.active]?.id ?? null;
      return { documents, activeId: recoveredActiveId ?? documents[0].id, recoveredActiveId };
    }
  } catch {
    // Falls through to a new pattern
  }
  const first = newDocument(null, blankCode);
  return { documents: [first], activeId: first.id, recoveredActiveId: null };
}

// The open folder, its file tree, and the patterns open in tabs. Files are
// read and written in place; nothing is copied into the app.
export function useWorkspace(options: WorkspaceOptions) {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const [root, setRoot] = useState<string | null>(null);
  /** Folder path -> its entries, filled in as folders are expanded */
  const [entries, setEntries] = useState<Record<string, DirEntry[]>>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const [initial] = useState(() => initialTabs(options.blankCode));
  const [tabs, setTabs] = useState<Tabs>(initial);
  // Several steps of one action read the tabs before React has rendered again
  const tabsRef = useRef(tabs);
  const commit = useCallback((next: Tabs) => {
    tabsRef.current = next;
    setTabs(next);
    rememberOpenFiles(next);
    rememberUnsaved(next);
  }, []);

  /** Tabs whose file could not be saved automatically, until they are saved by hand or reloaded */
  const autoSaveBlockedRef = useRef(new Set<string>());
  /** The version on disk that the person was last told about, for tabs whose edits are in its way */
  const noticedRef = useRef(new Map<string, string>());
  /**
   * Runs work on files one piece at a time. A file that is being renamed or
   * written would otherwise be read halfway, or saved back under its old name.
   * Nothing in here may wait for the person, as saving would wait with it.
   */
  const fileWorkRef = useRef<Promise<unknown>>(Promise.resolve());
  const inTurn = useCallback(<T,>(work: () => Promise<T>): Promise<T> => {
    const result = fileWorkRef.current.then(work);
    fileWorkRef.current = result.catch(() => {});
    return result;
  }, []);

  const activeDocument = tabs.documents.find((document) => document.id === tabs.activeId)!;
  const getActive = () => tabsRef.current.documents.find((document) => document.id === tabsRef.current.activeId)!;

  const loadDir = useCallback(async (path: string) => {
    try {
      const list = await listDir(path);
      setEntries((prev) => ({ ...prev, [path]: list }));
    } catch (err) {
      optionsRef.current.log(String(err), "error");
    }
  }, []);

  const update = useCallback(
    (id: string, change: Partial<OpenDocument>) => {
      const { documents, activeId } = tabsRef.current;
      commit({ documents: documents.map((document) => (document.id === id ? { ...document, ...change } : document)), activeId });
    },
    [commit]
  );

  /** Records the code of an open document. The editor has to be told separately. */
  const setCode = useCallback(
    (id: string, code: string) => {
      const target = tabsRef.current.documents.find((document) => document.id === id);
      if (target && target.code !== code) update(id, { code });
    },
    [update]
  );
  /** Called by the editor on every edit */
  const edit = useCallback((code: string) => setCode(tabsRef.current.activeId, code), [setCode]);

  /** An open document as it is right now, or the active one if no id is given */
  const getDocument = useCallback(((id?: string) =>
    id === undefined ? getActive() : tabsRef.current.documents.find((document) => document.id === id)) as {
    (): OpenDocument;
    (id: string): OpenDocument | undefined;
  }, []);
  /** The open document that holds a file */
  const findDocument = useCallback(
    (path: string | null) => tabsRef.current.documents.find((document) => samePath(document.path, path)),
    []
  );

  const activate = useCallback(
    (id: string) => {
      const { documents, activeId } = tabsRef.current;
      const target = documents.find((document) => document.id === id);
      if (!target || id === activeId) return;
      // The tabs change first: the editor reports the swapped-in code as an edit
      // to whichever document is active
      commit({ documents, activeId: id });
      optionsRef.current.showDocument(id, target.code);
    },
    [commit]
  );

  /** Adds a document in a tab of its own and shows it, or leaves it in the background */
  const addTab = useCallback(
    (opened: OpenDocument, { background = false } = {}) => {
      const { documents, activeId } = tabsRef.current;
      if (background) return commit({ documents: [...documents, opened], activeId });
      // An untouched new pattern makes way for the file, as it holds nothing to lose
      const untouched = (document: OpenDocument) =>
        document.path === null && document.code === optionsRef.current.blankCode;
      commit({ documents: [...documents.filter((document) => !untouched(document)), opened], activeId: opened.id });
      optionsRef.current.showDocument(opened.id, opened.code);
      for (const document of documents.filter(untouched)) optionsRef.current.closeDocument(document.id);
    },
    [commit]
  );

  /** Shows a file's content in a tab, or the tab that already has the file open if there is one */
  const show = useCallback(
    (path: string, content: string) => {
      const existing = findDocument(path);
      if (existing) return activate(existing.id);
      addTab(newDocument(path, content));
    },
    [activate, addTab, findDocument]
  );

  /** The tab and its file agree again, so saving it automatically is safe */
  const settle = useCallback((id: string) => {
    autoSaveBlockedRef.current.delete(id);
    noticedRef.current.delete(id);
  }, []);

  /** Gives a tab the newer content of its file. What is playing carries on. */
  const reload = useCallback(
    (id: string, content: string) => {
      // Recorded first, so that the editor reporting the new code changes nothing
      update(id, { code: content, savedCode: content, missing: false });
      settle(id);
      optionsRef.current.reloadDocument(id, content);
    },
    [settle, update]
  );

  /** Compares a file's recovered edits with the file, which may have changed or gone since */
  const checkRecovered = useCallback(
    (id: string, path: string) =>
      inTurn(async () => {
        const onDisk = await readText(path).then(toEditorLines, () => null);
        const target = getDocument(id);
        if (target?.path !== path) return;
        const { log, blankCode } = optionsRef.current;
        if (onDisk === null) {
          // Moved, deleted, or outside the folder and so not readable until it is picked again
          update(id, { path: null, savedCode: blankCode, missing: false });
          log(`Could not read ${path}. Its unsaved edits were kept as a new pattern.`, "error");
        } else if (onDisk === target.code) {
          update(id, { savedCode: onDisk, missing: false });
        } else if (onDisk !== target.savedCode && noticedRef.current.get(id) !== onDisk) {
          noticedRef.current.set(id, onDisk);
          log(`${target.name} has changed on disk since these unsaved edits. Saving asks before replacing that version.`, "error");
        }
      }),
    [getDocument, inTurn, update]
  );

  /** Brings a tab up to date with its file, or says why it was left alone */
  const checkDocument = useCallback(
    (id: string) =>
      inTurn(async () => {
        const path = getDocument(id)?.path;
        if (!path) return;
        let onDisk: string | null;
        try {
          const text = await readTextIfExists(path);
          onDisk = text === null ? null : toEditorLines(text);
        } catch {
          return; // In use or off limits. Saving will say so if it still is.
        }
        // The tab may have been edited, closed or saved elsewhere in the meantime
        const target = getDocument(id);
        if (target?.path !== path) return;
        const { log } = optionsRef.current;
        if (onDisk === null) {
          if (target.missing) return;
          update(id, { missing: true });
          log(`${target.name} is no longer on disk. Its code is still open here, and saving puts the file back.`, "error");
        } else if (onDisk === target.code || onDisk === target.savedCode) {
          const settled = target.missing || onDisk !== target.savedCode || noticedRef.current.has(id);
          if (!settled) return;
          update(id, { savedCode: onDisk, missing: false });
          settle(id);
        } else if (!isEdited(target)) {
          reload(id, onDisk);
          log(`Reloaded ${target.name}, which was changed outside the editor`);
        } else {
          if (target.missing) update(id, { missing: false });
          if (noticedRef.current.get(id) === onDisk) return;
          noticedRef.current.set(id, onDisk);
          log(
            `${target.name} was changed outside the editor. Your unsaved edits were kept, and saving asks before replacing that version.`,
            "error"
          );
        }
      }),
    [getDocument, inTurn, reload, settle, update]
  );

  /** Looks for files that something else changed while they were open */
  const checkOpenFiles = useCallback(async () => {
    await Promise.all(tabsRef.current.documents.map(({ id }) => checkDocument(id)));
  }, [checkDocument]);

  // Other programs are used while this one is in the background
  useEffect(() => {
    if (!isTauri) return;
    window.addEventListener("focus", checkOpenFiles);
    return () => window.removeEventListener("focus", checkOpenFiles);
  }, [checkOpenFiles]);

  // Restore the last folder and its open files on launch
  useEffect(() => {
    if (!isTauri) return;
    (async () => {
      // Read first, as every change to the tabs replaces it
      const { paths, active } = recallOpenFiles();
      await Promise.all(initial.documents.map(({ id, path }) => path && checkRecovered(id, path)));
      const workspace = await getWorkspace();
      if (!workspace) return;
      setRoot(workspace);
      await loadDir(workspace);
      // A file that moved or is outside the folder is skipped quietly
      const loaded = await Promise.all(
        paths.map((path) =>
          readText(path).then(
            (content) => ({ path, content }),
            () => null
          )
        )
      );
      const found = loaded.flatMap((file) => (file ? [file] : []));
      for (const file of found) show(file.path, file.content);
      const activePath = found.find((file) => samePath(file.path, active))?.path;
      const activeTab = tabsRef.current.documents.find((document) => samePath(document.path, activePath ?? null));
      const activeId = activeTab?.id ?? initial.recoveredActiveId;
      if (activeId) activate(activeId);
    })();
  }, [loadDir, show, activate, checkRecovered, initial]);

  const refresh = useCallback(async () => {
    if (!root) return;
    await Promise.all([root, ...expanded].map(loadDir));
  }, [root, expanded, loadDir]);

  const openFolder = useCallback(async () => {
    const picked = await pickWorkspace();
    if (!picked) return;
    setRoot(picked);
    setEntries({});
    setExpanded(new Set());
    await loadDir(picked);
    optionsRef.current.log(`Opened folder ${picked}`);
  }, [loadDir]);

  const toggleDir = useCallback(
    (path: string) => {
      setExpanded((prev) => {
        const next = new Set(prev);
        if (next.has(path)) next.delete(path);
        else next.add(path);
        return next;
      });
      if (!entries[path]) loadDir(path);
    },
    [entries, loadDir]
  );

  const openPath = useCallback(
    async (path: string) => {
      const existing = findDocument(path);
      if (existing) {
        activate(existing.id);
        return checkDocument(existing.id);
      }
      try {
        show(path, await readText(path));
        optionsRef.current.log(`Opened ${baseName(path)}`);
      } catch (err) {
        optionsRef.current.log(String(err), "error");
      }
    },
    [activate, checkDocument, findDocument, show]
  );

  /**
   * Opens a file as it is on disk, also if it is open already, and returns the
   * id of its tab. Throws if it cannot be read, or if its tab has unsaved edits
   * and `discard` is not set. `checkWanted` can throw to call it off once the
   * file has been read.
   */
  const openFromDisk = useCallback(
    (path: string, { discard = false, checkWanted }: { discard?: boolean; checkWanted?: () => void } = {}) =>
      inTurn(async () => {
        const content = toEditorLines(await readText(path));
        checkWanted?.();
        const existing = findDocument(path);
        if (!existing) show(path, content);
        else {
          if (isEdited(existing) && existing.code !== content && !discard) {
            throw new Error(
              `${existing.name} is open with unsaved edits, so it was not opened from disk. Save those edits first, or drop them from a terminal with \`strudel open --discard <path>\`.`
            );
          }
          if (existing.code !== content) reload(existing.id, content);
          else {
            update(existing.id, { savedCode: content, missing: false });
            settle(existing.id);
          }
          activate(existing.id);
        }
        optionsRef.current.log(`Opened ${baseName(path)}`);
        return findDocument(path)!.id;
      }),
    [activate, findDocument, inTurn, reload, settle, show, update]
  );

  const openFile = useCallback(async () => {
    const opened = await openFileDialog();
    if (!opened) return;
    const existing = findDocument(opened.path);
    show(opened.path, opened.content);
    optionsRef.current.log(`Opened ${baseName(opened.path)}`);
    if (existing) await checkDocument(existing.id);
  }, [checkDocument, findDocument, show]);

  /** Turns music files from other programs into new patterns, which are not saved anywhere yet */
  const importFiles = useCallback(async () => {
    for (const file of await pickFiles(isTauri && isWindows ? `${IMPORT_TYPES},${SCAN_TYPES}` : IMPORT_TYPES)) {
      try {
        const before = getActive();
        const bytes = new Uint8Array(await file.arrayBuffer());
        const pieces = isScan(file.name, bytes)
          ? await importScan(file.name, bytes)
          : [await importMusic(file.name, bytes)];
        if (!pieces) {
          optionsRef.current.log(`Did not import ${file.name}`);
          continue;
        }
        // Reading a scan takes a while, and a new tab must not catch what is being typed by then
        const background = getActive().id !== before.id || getActive().code !== before.code;
        pieces.forEach((code, i) => {
          const name = `${file.name.replace(/\.[^.]+$/, "")}${pieces.length > 1 ? ` ${i + 1}` : ""}.strudel`;
          addTab({ ...newDocument(null, code, name), savedCode: optionsRef.current.blankCode }, { background });
        });
        optionsRef.current.log(`Imported ${file.name}${background ? " in a new tab" : ""}`);
      } catch (err) {
        optionsRef.current.log(`Could not import ${file.name}: ${errorText(err)}`, "error");
      }
    }
  }, [addTab]);

  const newFile = useCallback(() => {
    const { documents } = tabsRef.current;
    const taken = new Set(documents.map((document) => document.name));
    let name = "Untitled";
    for (let count = 2; taken.has(name); count++) name = `Untitled ${count}`;
    const created = newDocument(null, optionsRef.current.blankCode, name);
    commit({ documents: [...documents, created], activeId: created.id });
    optionsRef.current.showDocument(created.id, created.code);
  }, [commit]);

  /** Takes a tab away without asking */
  const removeTab = useCallback(
    (id: string) => {
      const { documents, activeId } = tabsRef.current;
      const index = documents.findIndex((document) => document.id === id);
      if (index < 0) return;
      let remaining = documents.filter((document) => document.id !== id);
      // There is always a pattern to type into
      if (remaining.length === 0) remaining = [newDocument(null, optionsRef.current.blankCode)];
      if (id === activeId) {
        const neighbour = remaining[Math.min(index, remaining.length - 1)];
        commit({ documents: remaining, activeId: neighbour.id });
        optionsRef.current.showDocument(neighbour.id, neighbour.code);
      } else {
        commit({ documents: remaining, activeId });
      }
      settle(id);
      optionsRef.current.closeDocument(id);
    },
    [commit, settle]
  );

  /** Closes a tab, asking first if it has unsaved edits */
  const closeDocument = useCallback(
    async (id: string) => {
      const target = getDocument(id);
      if (!target) return;
      if (isDirty(target) && isTauri) {
        const discard = await confirm({
          title: "Close without saving?",
          message: isEdited(target)
            ? `Your changes to ${target.name} have not been saved.`
            : `${target.name} is no longer on disk, and this tab has the only copy.`,
          confirmLabel: "Close",
        });
        if (!discard) return;
      }
      removeTab(id);
    },
    [getDocument, removeTab]
  );

  const closeActive = useCallback(() => closeDocument(tabsRef.current.activeId), [closeDocument]);

  /** Records that a tab now matches the file at `path` */
  const markSaved = useCallback(
    (id: string, path: string, code: string, quiet = false) => {
      update(id, { path, name: baseName(path), savedCode: code, missing: false });
      settle(id);
      if (!quiet) optionsRef.current.log(`Saved ${baseName(path)}`);
    },
    [settle, update]
  );

  /**
   * Writes a tab to its file. If something else changed the file since the tab
   * last matched it, nothing is written and the newer version is returned as
   * `conflict`. Pass that version as `replace` to write over it after all.
   */
  const writeToFile = useCallback(
    (id: string, { replace, automatic = false }: { replace?: string; automatic?: boolean } = {}) =>
      inTurn(async (): Promise<{ path: string; conflict?: string }> => {
        const path = getDocument(id)?.path;
        if (!path) throw new Error("The editor holds an untitled pattern, so there is no file to save to");
        const existing = await readTextIfExists(path);
        // Read again, as the tab may have been edited, closed or saved elsewhere in the meantime
        const target = getDocument(id);
        if (target?.path !== path) throw new Error("The pattern was closed or moved before it could be saved");
        const { code, savedCode } = target;
        const onDisk = existing === null ? null : toEditorLines(existing);
        if (onDisk === null) {
          // Saving by hand puts the file back. Doing that unasked could undo someone's tidying up.
          if (automatic) throw new Error("the file was moved or deleted");
        } else if (onDisk !== savedCode && onDisk !== code && onDisk !== replace) {
          return { path, conflict: onDisk };
        }
        if (onDisk !== code) await writeText(path, toFileLines(code, existing));
        if (getDocument(id)?.path === path) markSaved(id, path, code, automatic);
        return { path };
      }),
    [getDocument, inTurn, markSaved]
  );

  const autoSaveOn = useAutoSave();
  const autoSavingRef = useRef(false);
  /** Saves every edited pattern that has a file, leaving alone any file that something else has changed */
  const autoSave = useCallback(async () => {
    // Finishing a save changes the tabs, which schedules whatever was edited meanwhile
    if (autoSavingRef.current) return;
    autoSavingRef.current = true;
    const blocked = autoSaveBlockedRef.current;
    for (const { id, name, path, missing } of tabsRef.current.documents.filter(isDirty)) {
      if (!path || missing || blocked.has(id)) continue;
      try {
        const { conflict } = await writeToFile(id, { automatic: true });
        if (conflict === undefined) continue;
        noticedRef.current.set(id, conflict);
        throw new Error("the file was changed outside the editor");
      } catch (err) {
        // Closed while it was being saved, so there is nobody left to tell
        if (getDocument(id)?.path !== path) continue;
        blocked.add(id);
        optionsRef.current.log(`Auto-save stopped for ${name}: ${errorText(err)}. Save it yourself to resume.`, "error");
      }
    }
    autoSavingRef.current = false;
  }, [getDocument, writeToFile]);

  useEffect(() => {
    if (!isTauri || !autoSaveOn) return;
    const timer = setTimeout(autoSave, AUTO_SAVE_MS);
    return () => clearTimeout(timer);
  }, [autoSaveOn, autoSave, tabs.documents]);

  /** Saves a tab to its file and returns the path. Throws instead of prompting. */
  const saveWithoutAsking = useCallback(
    async (id: string) => {
      const name = getDocument(id)?.name;
      const { path, conflict } = await writeToFile(id);
      if (conflict !== undefined) {
        throw new Error(
          `${name} was changed outside the editor since it was opened, so it was not saved. Saving it in the app with Ctrl+S asks whether to replace the newer version.`
        );
      }
      return path;
    },
    [getDocument, writeToFile]
  );

  const saveAs = useCallback(async () => {
    const { id, name, code } = getActive();
    const path = await saveFileDialog(code, name.includes(".") ? name : "untitled.strudel");
    if (!path) return;
    markSaved(id, path, code);
    await refresh();
  }, [markSaved, refresh]);

  const save = useCallback(async () => {
    const { id, name, path, missing } = getActive();
    if (!path) return saveAs();
    try {
      // Asks again if the file changes once more while the question is showing
      let replace: string | undefined;
      for (;;) {
        const { conflict } = await writeToFile(id, { replace });
        if (conflict === undefined) break;
        const agreed = await confirm({
          title: "Replace the newer version?",
          message: `${name} was changed outside the editor since you opened or last saved it. Saving replaces that version with the code in this tab.`,
          confirmLabel: "Replace",
        });
        if (!agreed) return;
        replace = conflict;
      }
      // The file is back in its folder
      if (missing) await refresh();
    } catch (err) {
      optionsRef.current.log(errorText(err), "error");
    }
  }, [refresh, saveAs, writeToFile]);

  /** Saves every unsaved pattern. Returns false if one was cancelled or could not be saved. */
  const saveAll = useCallback(async () => {
    for (const { id } of tabsRef.current.documents.filter(isDirty)) {
      // Shown so it is clear which pattern a save dialog is about
      activate(id);
      await save();
      if (tabsRef.current.documents.some((document) => document.id === id && isDirty(document))) return false;
    }
    return true;
  }, [activate, save]);

  /** Renames a file, along with the tab it is open in. Returns the new path, or null if it was not renamed. */
  const renameFile = useCallback(
    async (path: string, name: string) => {
      try {
        const renamed = await inTurn(async () => {
          const next = await renameOnDisk(path, name);
          const open = findDocument(path);
          if (open) update(open.id, { path: next, name: baseName(next) });
          return next;
        });
        optionsRef.current.log(`Renamed ${baseName(path)} to ${baseName(renamed)}`);
        await refresh();
        return renamed;
      } catch (err) {
        optionsRef.current.log(errorText(err), "error");
        return null;
      }
    },
    [findDocument, inTurn, refresh, update]
  );

  /** Copies a file as it is on disk, next to itself */
  const duplicateFile = useCallback(
    async (path: string) => {
      try {
        const copy = await inTurn(() => duplicateOnDisk(path));
        optionsRef.current.log(`Duplicated ${baseName(path)} as ${baseName(copy)}`);
        await refresh();
      } catch (err) {
        optionsRef.current.log(errorText(err), "error");
      }
    },
    [inTurn, refresh]
  );

  /** Moves a file to the recycle bin after asking. Returns whether it did. */
  const deleteFile = useCallback(
    async (path: string) => {
      const name = baseName(path);
      const bin = isWindows ? "recycle bin" : "trash";
      const open = findDocument(path);
      const agreed = await confirm({
        title: `Delete ${name}?`,
        message:
          `The file moves to the ${bin}.` +
          (open && isEdited(open) ? " Its tab has unsaved edits, which stay open as a pattern that was never saved." : ""),
        confirmLabel: "Delete",
      });
      if (!agreed) return false;
      try {
        await inTurn(async () => {
          await deleteOnDisk(path);
          // Looked up now, since the tab may have been edited or closed since the question
          const target = findDocument(path);
          if (!target) return;
          if (isEdited(target)) {
            update(target.id, { path: null, savedCode: optionsRef.current.blankCode, missing: false });
            settle(target.id);
          } else removeTab(target.id);
        });
        optionsRef.current.log(`Moved ${name} to the ${bin}`);
        await refresh();
        return true;
      } catch (err) {
        optionsRef.current.log(errorText(err), "error");
        return false;
      }
    },
    [findDocument, inTurn, refresh, removeTab, settle, update]
  );

  /**
   * Offers to save every unsaved pattern before the app closes for `reason`.
   * Returns false if the user backs out or something could not be saved.
   */
  const saveAllBeforeClosing = useCallback(
    async (reason: string) => {
      const unsaved = tabsRef.current.documents.filter(isDirty);
      if (unsaved.length === 0) return true;
      const names = unsaved.map((document) => document.name).join(", ");
      const agreed = await confirm({
        title: "Save your patterns first?",
        message: `${reason}\n\nNot saved yet: ${names}`,
        confirmLabel: "Save and Continue",
        cancelLabel: "Not Now",
      });
      return agreed && saveAll();
    },
    [saveAll]
  );

  /** Drops the recovery copies, for when the user chose to close without saving */
  const forgetUnsaved = useCallback(() => localStorage.removeItem(RECOVERY_KEY), []);

  return {
    root,
    entries,
    expanded,
    documents: tabs.documents,
    activeDocument,
    edit,
    setCode,
    getDocument,
    findDocument,
    activate,
    closeDocument,
    closeActive,
    openFolder,
    refresh,
    toggleDir,
    openPath,
    openFromDisk,
    checkOpenFiles,
    renameFile,
    duplicateFile,
    deleteFile,
    saveWithoutAsking,
    openFile,
    importFiles,
    newFile,
    save,
    saveAs,
    saveAll,
    saveAllBeforeClosing,
    forgetUnsaved,
  };
}
