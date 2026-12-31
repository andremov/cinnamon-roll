// Which Claude model the assistant runs on. It goes along with each message
// (see components/AgentPanel.tsx), so a change applies from the next one. It
// can be picked both in the settings and next to the message being written.
import { useSyncExternalStore } from "react";

const MODEL_KEY = "strudel-desktop.assistantModel";
const listeners = new Set<() => void>();

/** Leaves the choice to Claude Code. Not empty, since a select item cannot have an empty value. */
export const DEFAULT_MODEL = "default";

/** Claude Code's own names, each of which means the latest model of that kind */
export const ASSISTANT_MODELS = [
  { id: DEFAULT_MODEL, name: "Claude Code's default" },
  { id: "fable", name: "Fable" },
  { id: "opus", name: "Opus" },
  { id: "sonnet", name: "Sonnet" },
  { id: "haiku", name: "Haiku" },
];

export function getAssistantModel(): string {
  const saved = localStorage.getItem(MODEL_KEY);
  return ASSISTANT_MODELS.some((model) => model.id === saved) ? saved! : DEFAULT_MODEL;
}

export function setAssistantModel(id: string) {
  localStorage.setItem(MODEL_KEY, id);
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const useAssistantModel = () => useSyncExternalStore(subscribe, getAssistantModel);
