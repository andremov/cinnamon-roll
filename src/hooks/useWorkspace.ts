import { useCallback, useEffect, useRef, useState } from "react";
import { confirm } from "../components/ConfirmDialog";
import {
  baseName,
  getWorkspace,
  isTauri,
  listDir,
  openFileDialog,
  pickWorkspace,
  readText,
  saveFileDialog,
  writeText,
  type DirEntry,
} from "../native";
import { useAutoSave } from "@/lib/autoSave";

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
  /** Tells the editor a document is gone */
  closeDocument: (id: string) => void;
  log: (message: string, type?: "info" | "error") => void;
}

let nextDocumentId = 1;

function newDocument(path: string | null, code: string, name?: string): OpenDocument {
  return { id: String(nextDocumentId++), path, name: path ? baseName(path) : (name ?? "Untitled"), code, savedCode: code };
}

/** Windows paths differ in case and slashes without naming different files */
function samePath(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  const normalize = (path: string) => path.replace(/\\/g, "/").toLowerCase();
  return normalize(a) === normalize(b);
}

export const isDirty = (document: OpenDocument) => document.code !== document.savedCode;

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
        savedCode: path ? savedCode : blankCode,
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

  /** Records the code of an open document. The editor has to be told separately. */
  const setCode = useCallback(
    (id: string, code: string) => {
      const { documents, activeId } = tabsRef.current;
      const target = documents.find((document) => document.id === id);
      if (!target || target.code === code) return;
      commit({ documents: documents.map((document) => (document === target ? { ...document, code } : document)), activeId });
    },
    [commit]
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

  /**
   * Shows a file's content in a tab, using the tab that already has the file
   * open if there is one. With `reload`, that tab's content is replaced.
   */
  const show = useCallback(
    (path: string, content: string, reload = false) => {
      const { documents } = tabsRef.current;
      const existing = documents.find((document) => samePath(document.path, path));
      if (existing && !reload) return activate(existing.id);
      if (existing) {
        const reloaded = { ...existing, code: content, savedCode: content };
        autoSaveBlockedRef.current.delete(existing.id);
        commit({
          documents: documents.map((document) => (document === existing ? reloaded : document)),
          activeId: existing.id,
        });
        optionsRef.current.showDocument(existing.id, content);
        return;
      }
      const opened = newDocument(path, content);
      // An untouched new pattern makes way for the file, as it holds nothing to lose
      const untouched = (document: OpenDocument) =>
        document.path === null && document.code === optionsRef.current.blankCode;
      commit({ documents: [...documents.filter((document) => !untouched(document)), opened], activeId: opened.id });
      optionsRef.current.showDocument(opened.id, content);
      for (const document of documents.filter(untouched)) optionsRef.current.closeDocument(document.id);
    },
    [activate, commit]
  );

  /** Compares a file's recovered edits with the file, which may have changed or gone since */
  const checkRecovered = useCallback(
    async (id: string, path: string) => {
      const onDisk = await readText(path).catch(() => null);
      const { documents, activeId } = tabsRef.current;
      const target = documents.find((document) => document.id === id);
      if (target?.path !== path) return;
      const { log, blankCode } = optionsRef.current;
      const replace = (change: Partial<OpenDocument>) =>
        commit({
          documents: documents.map((document) => (document === target ? { ...document, ...change } : document)),
          activeId,
        });
      if (onDisk === null) {
        // Moved, deleted, or outside the folder and so not readable until it is picked again
        replace({ path: null, savedCode: blankCode });
        log(`Could not read ${path}. Its unsaved edits were kept as a new pattern.`, "error");
      } else if (onDisk === target.code) {
        replace({ savedCode: onDisk });
      } else if (onDisk !== target.savedCode) {
        log(`${target.name} has changed on disk since these unsaved edits. Saving replaces that version.`, "error");
      }
    },
    [commit]
  );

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
      const existing = tabsRef.current.documents.find((document) => samePath(document.path, path));
      if (existing) return activate(existing.id);
      try {
        show(path, await readText(path));
        optionsRef.current.log(`Opened ${baseName(path)}`);
      } catch (err) {
        optionsRef.current.log(String(err), "error");
      }
    },
    [activate, show]
  );

  /** Opens a file fresh from disk, dropping unsaved edits to it. Throws if it cannot be read. */
  const forceOpen = useCallback(
    async (path: string) => {
      show(path, await readText(path), true);
      optionsRef.current.log(`Opened ${baseName(path)}`);
    },
    [show]
  );

  const openFile = useCallback(async () => {
    const opened = await openFileDialog();
    if (!opened) return;
    show(opened.path, opened.content);
    optionsRef.current.log(`Opened ${baseName(opened.path)}`);
  }, [show]);

  const newFile = useCallback(() => {
    const { documents } = tabsRef.current;
    const taken = new Set(documents.map((document) => document.name));
    let name = "Untitled";
    for (let count = 2; taken.has(name); count++) name = `Untitled ${count}`;
    const created = newDocument(null, optionsRef.current.blankCode, name);
    commit({ documents: [...documents, created], activeId: created.id });
    optionsRef.current.showDocument(created.id, created.code);
  }, [commit]);

  /** Closes a tab, asking first if it has unsaved edits */
  const closeDocument = useCallback(
    async (id: string) => {
      const target = tabsRef.current.documents.find((document) => document.id === id);
      if (!target) return;
      if (isDirty(target) && isTauri) {
        const discard = await confirm({
          title: "Close without saving?",
          message: `Your changes to ${target.name} have not been saved.`,
          confirmLabel: "Close",
        });
        if (!discard) return;
      }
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
      optionsRef.current.closeDocument(id);
    },
    [commit]
  );

  const closeActive = useCallback(() => closeDocument(tabsRef.current.activeId), [closeDocument]);

  /** Records that a tab now matches the file at `path` */
  const markSaved = useCallback(
    (id: string, path: string, code: string, quiet = false) => {
      const { documents, activeId } = tabsRef.current;
      commit({
        documents: documents.map((document) =>
          document.id === id ? { ...document, path, name: baseName(path), savedCode: code } : document
        ),
        activeId,
      });
      autoSaveBlockedRef.current.delete(id);
      if (!quiet) optionsRef.current.log(`Saved ${baseName(path)}`);
    },
    [commit]
  );

  const autoSaveOn = useAutoSave();
  const autoSavingRef = useRef(false);
  /** Saves every edited pattern that has a file, leaving alone any file that something else has changed */
  const autoSave = useCallback(async () => {
    // Finishing a save changes the tabs, which schedules whatever was edited meanwhile
    if (autoSavingRef.current) return;
    autoSavingRef.current = true;
    const blocked = autoSaveBlockedRef.current;
    for (const { id, name, path, code, savedCode } of tabsRef.current.documents.filter(isDirty)) {
      if (!path || blocked.has(id)) continue;
      try {
        if ((await readText(path)) !== savedCode) throw new Error("the file was changed outside the editor");
        await writeText(path, code);
        // The tab may have been closed, reloaded or saved elsewhere in the meantime
        const now = tabsRef.current.documents.find((document) => document.id === id);
        if (now?.path === path && now.savedCode === savedCode) markSaved(id, path, code, true);
      } catch (err) {
        blocked.add(id);
        const reason = err instanceof Error ? err.message : String(err);
        optionsRef.current.log(`Auto-save stopped for ${name}: ${reason}. Save it yourself to resume.`, "error");
      }
    }
    autoSavingRef.current = false;
  }, [markSaved]);

  useEffect(() => {
    if (!isTauri || !autoSaveOn) return;
    const timer = setTimeout(autoSave, AUTO_SAVE_MS);
    return () => clearTimeout(timer);
  }, [autoSaveOn, autoSave, tabs.documents]);

  /** Saves a tab, or the active one, to its file and returns the path. Throws instead of prompting. */
  const saveCurrent = useCallback(async (documentId: string = tabsRef.current.activeId) => {
    const { id, path, code } = tabsRef.current.documents.find((document) => document.id === documentId) ?? getActive();
    if (!path) throw new Error("The editor holds an untitled pattern, so there is no file to save to");
    await writeText(path, code);
    markSaved(id, path, code);
    return path;
  }, [markSaved]);

  const saveAs = useCallback(async () => {
    const { id, name, code } = getActive();
    const path = await saveFileDialog(code, name.includes(".") ? name : "untitled.strudel");
    if (!path) return;
    markSaved(id, path, code);
    await refresh();
  }, [markSaved, refresh]);

  const save = useCallback(async () => {
    if (!getActive().path) return saveAs();
    try {
      await saveCurrent();
    } catch (err) {
      optionsRef.current.log(String(err), "error");
    }
  }, [saveAs, saveCurrent]);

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
    forceOpen,
    saveCurrent,
    openFile,
    newFile,
    save,
    saveAs,
    saveAll,
    saveAllBeforeClosing,
    forgetUnsaved,
  };
}
