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

const LAST_FILE_KEY = "strudel-desktop.lastFile";

interface WorkspaceOptions {
  /** Code shown when there is no file open */
  blankCode: string;
  getCode: () => string;
  setCode: (code: string) => void;
  log: (message: string, type?: "info" | "error") => void;
}

// The open folder, its file tree, and the file being edited. Files are read
// and written in place; nothing is copied into the app.
export function useWorkspace(options: WorkspaceOptions) {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const [root, setRoot] = useState<string | null>(null);
  /** Folder path -> its entries, filled in as folders are expanded */
  const [entries, setEntries] = useState<Record<string, DirEntry[]>>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [currentPath, setCurrentPath] = useState<string | null>(null);
  /** The code as it is on disk, to tell whether there are unsaved edits */
  const [savedCode, setSavedCode] = useState(options.blankCode);

  const loadDir = useCallback(async (path: string) => {
    try {
      const list = await listDir(path);
      setEntries((prev) => ({ ...prev, [path]: list }));
    } catch (err) {
      optionsRef.current.log(String(err), "error");
    }
  }, []);

  const show = useCallback((path: string | null, code: string) => {
    optionsRef.current.setCode(code);
    setSavedCode(code);
    setCurrentPath(path);
    if (path) localStorage.setItem(LAST_FILE_KEY, path);
    else localStorage.removeItem(LAST_FILE_KEY);
  }, []);

  // Restore the last folder and file on launch
  useEffect(() => {
    if (!isTauri) return;
    (async () => {
      const workspace = await getWorkspace();
      if (!workspace) return;
      setRoot(workspace);
      await loadDir(workspace);
      const last = localStorage.getItem(LAST_FILE_KEY);
      if (last) {
        // Fails quietly if the file moved or is outside the folder
        readText(last)
          .then((code) => show(last, code))
          .catch(() => localStorage.removeItem(LAST_FILE_KEY));
      }
    })();
  }, [loadDir, show]);

  const isDirty = useCallback(() => optionsRef.current.getCode() !== savedCode, [savedCode]);

  const confirmDiscard = useCallback(async () => {
    if (!isDirty() || !isTauri) return true;
    return ask("Your changes to this pattern have not been saved.", {
      title: "Discard changes?",
      kind: "warning",
      okLabel: "Discard",
      cancelLabel: "Cancel",
    });
  }, [isDirty]);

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
      if (path === currentPath || !(await confirmDiscard())) return;
      try {
        show(path, await readText(path));
        optionsRef.current.log(`Opened ${baseName(path)}`);
      } catch (err) {
        optionsRef.current.log(String(err), "error");
      }
    },
    [currentPath, confirmDiscard, show]
  );

  /** Opens a file without asking about unsaved edits. Throws if it cannot be read. */
  const forceOpen = useCallback(
    async (path: string) => {
      show(path, await readText(path));
      optionsRef.current.log(`Opened ${baseName(path)}`);
    },
    [show]
  );

  /** Saves to the open file and returns its path. Throws instead of prompting. */
  const saveCurrent = useCallback(async () => {
    if (!currentPath) throw new Error("The editor holds an untitled pattern, so there is no file to save to");
    const code = optionsRef.current.getCode();
    await writeText(currentPath, code);
    setSavedCode(code);
    optionsRef.current.log(`Saved ${baseName(currentPath)}`);
    return currentPath;
  }, [currentPath]);

  const openFile = useCallback(async () => {
    if (!(await confirmDiscard())) return;
    const opened = await openFileDialog();
    if (!opened) return;
    show(opened.path, opened.content);
    optionsRef.current.log(`Opened ${baseName(opened.path)}`);
  }, [confirmDiscard, show]);

  const newFile = useCallback(async () => {
    if (!(await confirmDiscard())) return;
    show(null, optionsRef.current.blankCode);
  }, [confirmDiscard, show]);

  const saveAs = useCallback(async () => {
    const code = optionsRef.current.getCode();
    const suggested = currentPath ? baseName(currentPath) : "untitled.strudel";
    const path = await saveFileDialog(code, suggested);
    if (!path) return;
    setSavedCode(code);
    setCurrentPath(path);
    localStorage.setItem(LAST_FILE_KEY, path);
    optionsRef.current.log(`Saved ${baseName(path)}`);
    await refresh();
  }, [currentPath, refresh]);

  const save = useCallback(async () => {
    if (!currentPath) return saveAs();
    const code = optionsRef.current.getCode();
    try {
      await writeText(currentPath, code);
      setSavedCode(code);
      optionsRef.current.log(`Saved ${baseName(currentPath)}`);
    } catch (err) {
      optionsRef.current.log(String(err), "error");
    }
  }, [currentPath, saveAs]);

  return {
    root,
    entries,
    expanded,
    currentPath,
    savedCode,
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
  };
}
