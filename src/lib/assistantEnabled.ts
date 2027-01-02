// Whether the app has an assistant at all. While it is off, nothing on screen
// mentions it outside its own page of the settings, and Claude Code is never started.
import { useSyncExternalStore } from "react";

const ENABLED_KEY = "strudel-desktop.assistantEnabled";
const listeners = new Set<() => void>();

/** Off unless turned on, since not everyone wants AI in their tools */
const getAssistantEnabled = () => localStorage.getItem(ENABLED_KEY) === "1";

export function setAssistantEnabled(on: boolean) {
  localStorage.setItem(ENABLED_KEY, on ? "1" : "0");
  listeners.forEach((listener) => listener());
}

/**
 * The assistant used to be there for everyone. Keeps it for people who left it
 * open or picked a model for it. Decided once, at the first launch with this setting.
 */
export function initAssistantEnabled() {
  if (localStorage.getItem(ENABLED_KEY) !== null) return;
  setAssistantEnabled(
    localStorage.getItem("strudel-desktop.sidebarTab") === "assistant" ||
      localStorage.getItem("strudel-desktop.assistantModel") !== null
  );
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const useAssistantEnabled = () => useSyncExternalStore(subscribe, getAssistantEnabled);
