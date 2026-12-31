import { useCallback, useEffect, useRef, useState } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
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

const OPEN_FILES_KEY = "strudel-desktop.openFiles";
/** Where the one open file was remembered before there were tabs */
const LAST_FILE_KEY = "strudel-desktop.lastFile";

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

// The open folder, its file tree, and the patterns open in tabs. Files are
// read and written in place; nothing is copied into the app.
export function useWorkspace(options: WorkspaceOptions) {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const [root, setRoot] = useState<string | null>(null);
  /** Folder path -> its entries, filled in as folders are expanded */
  const [entries, setEntries] = useState<Record<string, DirEntry[]>>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const [tabs, setTabs] = useState<Tabs>(() => {
    const first = newDocument(null, options.blankCode);
    return { documents: [first], activeId: first.id };
  });
  // Several steps of one action read the tabs before React has rendered again
  const tabsRef = useRef(tabs);
  const commit = useCallback((next: Tabs) => {
    tabsRef.current = next;
    setTabs(next);
    rememberOpenFiles(next);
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

  /** Called by the editor on every edit */
  const edit = useCallback(
    (code: string) => {
      const { documents, activeId } = tabsRef.current;
      const active = documents.find((document) => document.id === activeId);
      if (!active || active.code === code) return;
      commit({ documents: documents.map((document) => (document === active ? { ...document, code } : document)), activeId });
    },
    [commit]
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

  // Restore the last folder and its open files on launch
  useEffect(() => {
    if (!isTauri) return;
    (async () => {
      const workspace = await getWorkspace();
      if (!workspace) return;
      setRoot(workspace);
      await loadDir(workspace);
      const { paths, active } = recallOpenFiles();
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
      if (activeTab) activate(activeTab.id);
    })();
  }, [loadDir, show, activate]);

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
        const discard = await ask(`Your changes to ${target.name} have not been saved.`, {
          title: "Close without saving?",
          kind: "warning",
          okLabel: "Close",
          cancelLabel: "Cancel",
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

  /** Records that the active tab now matches the file at `path` */
  const markSaved = useCallback(
    (id: string, path: string, code: string) => {
      const { documents, activeId } = tabsRef.current;
      commit({
        documents: documents.map((document) =>
          document.id === id ? { ...document, path, name: baseName(path), savedCode: code } : document
        ),
        activeId,
      });
      optionsRef.current.log(`Saved ${baseName(path)}`);
    },
    [commit]
  );

  /** Saves the active tab to its file and returns the path. Throws instead of prompting. */
  const saveCurrent = useCallback(async () => {
    const { id, path, code } = getActive();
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
      const agreed = await ask(`${reason}\n\nNot saved yet: ${names}`, {
        title: "Save your patterns first?",
        kind: "warning",
        okLabel: "Save and Continue",
        cancelLabel: "Not Now",
      });
      return agreed && saveAll();
    },
    [saveAll]
  );

  return {
    root,
    entries,
    expanded,
    documents: tabs.documents,
    activeDocument,
    edit,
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
  };
}
