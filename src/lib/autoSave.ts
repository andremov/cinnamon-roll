// Whether edits to files are saved without being asked to. The saving itself is
// in hooks/useWorkspace.ts, which has to hear about the setting being changed.
import { useSyncExternalStore } from "react";

const AUTO_SAVE_KEY = "strudel-desktop.autoSave";
const listeners = new Set<() => void>();

/** Off unless turned on, since trying things out would overwrite the file */
const getAutoSave = () => localStorage.getItem(AUTO_SAVE_KEY) === "1";

export function setAutoSave(on: boolean) {
  localStorage.setItem(AUTO_SAVE_KEY, on ? "1" : "0");
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const useAutoSave = () => useSyncExternalStore(subscribe, getAutoSave);
