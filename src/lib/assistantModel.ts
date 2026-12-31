// Which Claude model the assistant runs on. It goes along with each message
// (see components/AgentPanel.tsx), so a change applies from the next one.

const MODEL_KEY = "strudel-desktop.assistantModel";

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
}
