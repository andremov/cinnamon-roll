import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { listen } from "@tauri-apps/api/event";
import {
  agentSend,
  agentStop,
  agentThreadDelete,
  agentThreadLoad,
  agentThreadSave,
  agentThreads,
  baseName,
  isTauri,
  type AgentThread,
} from "../native";
import { DotMatrix, type DotMatrixPattern } from "./DotMatrix";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRightToLine,
  ArrowUp,
  History,
  Plus,
  Square,
  TextSelect,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Hint } from "@/components/ui/tooltip";
import { DEFAULT_MODEL, getAssistantModel } from "@/lib/assistantModel";
import { reportUsage } from "@/lib/usage";
import { cn } from "@/lib/utils";
import type { AssistantEditor, PatternEdit } from "../hooks/useAssistantEditor";
import { EditCard } from "./assistant/EditCard";
import { Markdown } from "./assistant/Markdown";
import { ModelPicker } from "./assistant/ModelPicker";
import { FailedStep, ToolSteps } from "./assistant/ToolSteps";
import { confirm } from "./ConfirmDialog";

/** Code in the editor that a message points at */
export interface CodeReference {
  /** Name of the pattern it is in */
  file: string;
  fromLine: number;
  toLine: number;
  text: string;
}

export interface AgentPanelHandle {
  /** Attaches the editor's selection to the message being written */
  addSelection(): void;
  /** Sends a message to the chat on show, or lines it up if the assistant is busy */
  ask(text: string): void;
}

interface AgentPanelProps {
  /** Whether this is the sidebar view on show */
  open: boolean;
  /** Where in the sidebar header this view puts its buttons */
  actions: HTMLElement | null;
  /** The open folder, which is where the assistant works and whose chats are listed */
  folder: string | null;
  /** What the assistant can do to the patterns in the editor */
  editor: AssistantEditor;
  /** The code selected in the editor, or null if there is none to point at */
  getSelection: () => CodeReference | null;
  /** Called when the assistant finishes a turn, since it may have changed files */
  onTurnEnd: () => void;
  /** Brings the open patterns up to date with their files, so that a message describes them as they are */
  checkFiles: () => Promise<void>;
}

interface Item {
  id: number;
  kind: "user" | "assistant" | "tool" | "edit" | "error" | "note";
  text: string;
  /** For tools: the command failed or was not allowed */
  failed?: boolean;
  /** For tools: Claude Code's id for the call, which its result refers to */
  toolId?: string;
  /** For edits: what the turn changed in one pattern */
  edit?: PatternEdit;
  /** For the person's messages: the code they pointed at */
  references?: CodeReference[];
}

/** A message the person has sent, or lined up for when the running turn ends */
interface Message {
  id: number;
  text: string;
  references: CodeReference[];
  /** The tab that was on show when it was written, which is what it is about */
  documentId: string;
}

/** What the assistant is doing while a turn runs */
type Activity = "thinking" | "writing" | "tool";

/** A row in the chat. Rows must not shrink: the list is a flex column, which would squash them to fit. */
const ITEM = "shrink-0 text-[13px] leading-[1.55] wrap-anywhere whitespace-pre-wrap";
const ITEM_KIND: Record<Exclude<Item["kind"], "tool" | "edit">, string> = {
  user: "max-w-[90%] self-end rounded-md border bg-popover px-[11px] py-[7px]",
  assistant: "font-prose text-prose whitespace-normal",
  error: "rounded-md bg-destructive/20 px-[11px] py-[7px] text-destructive",
  note: "text-xs text-faint",
};

const ACTIVITY: Record<Activity, { label: string; pattern: DotMatrixPattern }> = {
  thinking: { label: "Thinking", pattern: "ripple" },
  writing: { label: "Writing", pattern: "wave" },
  tool: { label: "Working", pattern: "orbit" },
};

const ITEM_KINDS = ["user", "assistant", "tool", "edit", "error", "note"];
/** How close to the end of the chat counts as being there */
const END_MARGIN = 24;
const MAX_TOOL_ERROR_LENGTH = 400;
const MAX_TITLE_LENGTH = 60;
/** How Claude Code reports that it no longer has the session a chat resumes from */
const SESSION_LOST = "resume_target_not_found";

let nextItemId = 0;

const newChatId = (): string => crypto.randomUUID();

/** The site a web address is on, such as "example.com" */
function siteOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** One line describing a tool call, such as "strudel play" or "Edit beat.strudel" */
function describeTool(name: string, input: Record<string, unknown>): string {
  if (typeof input.command === "string") return input.command.trim();
  if (name === "WebSearch" && typeof input.query === "string") return `${name} ${input.query.trim()}`;
  if (name === "WebFetch" && typeof input.url === "string") return `${name} ${siteOf(input.url)}`;
  const target = input.file_path ?? input.pattern ?? input.path;
  return typeof target === "string" ? `${name} ${baseName(target)}` : name;
}

function toolResultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => (typeof part?.text === "string" ? part.text : "")).join("\n");
}

/** Where a reference points, such as "beat.strudel:4-9" */
function referenceLabel(reference: CodeReference): string {
  const lines =
    reference.fromLine === reference.toLine ? `${reference.fromLine}` : `${reference.fromLine}-${reference.toLine}`;
  return `${reference.file}:${lines}`;
}

/** A message as the assistant gets it: the code it points at, then what the person typed */
function withReferences(text: string, references: CodeReference[]): string {
  const blocks = references.map((reference) => {
    // The fence has to be longer than any run of backticks in the code
    const longest = Math.max(0, ...(reference.text.match(/`+/g) ?? []).map((run) => run.length));
    const fence = "`".repeat(Math.max(3, longest + 1));
    const lines =
      reference.fromLine === reference.toLine
        ? `line ${reference.fromLine}`
        : `lines ${reference.fromLine} to ${reference.toLine}`;
    return `I am pointing at this code in the editor (${reference.file}, ${lines}):\n${fence}\n${reference.text}\n${fence}`;
  });
  return [...blocks, text].join("\n\n");
}

/** A chat is listed under the start of its first message */
function titleOf(items: Item[]): string {
  const first = items.find((item) => item.kind === "user");
  return first ? first.text.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE_LENGTH) : "";
}

/** Reads back the items of a saved chat, skipping anything that is not one */
function restoreItems(saved: unknown): Item[] {
  if (!Array.isArray(saved)) return [];
  return saved
    .filter((item) => item && ITEM_KINDS.includes(item.kind) && typeof item.text === "string")
    .filter(({ kind, edit }) => kind !== "edit" || (typeof edit?.before === "string" && typeof edit.after === "string"))
    .map((item) => ({ ...item, id: nextItemId++ }));
}

function timeAgo(time: number): string {
  const minutes = Math.floor((Date.now() - time) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)} h ago`;
  if (minutes < 60 * 24 * 7) return `${Math.floor(minutes / 60 / 24)} d ago`;
  return new Date(time).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

// Chats with Claude Code, which runs as a child of the app and controls it
// through the `strudel` command-line tool. Events arrive from the Rust side as
// lines of Claude Code's stream-json output.
//
// A folder can have many chats. One is on show; the rest are saved on disk by
// the Rust side, which also keeps the Claude Code session each one resumes
// from. A chat is saved from its first message on.
export const AgentPanel = forwardRef<AgentPanelHandle, AgentPanelProps>(function AgentPanel(props, ref) {
  const [chatId, setChatId] = useState(newChatId);
  const [items, setItems] = useState<Item[]>([]);
  /** The saved chats of the open folder, most recent first */
  const [chats, setChats] = useState<AgentThread[]>([]);
  const [listOpen, setListOpen] = useState(false);
  const [draft, setDraft] = useState("");
  /** Code attached to the message being written */
  const [references, setReferences] = useState<CodeReference[]>([]);
  /** What the person might ask next, as guessed by Claude Code after a turn */
  const [suggestion, setSuggestion] = useState("");
  /** Messages waiting for the running turn to end */
  const [queue, setQueue] = useState<Message[]>([]);
  const [busy, setBusy] = useState(false);
  const [activity, setActivity] = useState<Activity>("thinking");
  // Events and saves need the chat as it is now, not as it was last rendered
  const chatIdRef = useRef(chatId);
  const itemsRef = useRef(items);
  const busyRef = useRef(false);
  /** The message whose turn is running, or null */
  const runningRef = useRef<Message | null>(null);
  const queueRef = useRef(queue);
  const stderrRef = useRef<string[]>([]);
  const listRef = useRef<HTMLDivElement>(null);
  /** Whether the end of the chat is in view */
  const atEndRef = useRef(true);
  const [atEnd, setAtEnd] = useState(true);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  const update = useCallback((change: (items: Item[]) => Item[]) => {
    itemsRef.current = change(itemsRef.current);
    setItems(itemsRef.current);
  }, []);

  const add = useCallback(
    (kind: Item["kind"], text: string, attached: CodeReference[] = []) => {
      const item: Item = { id: nextItemId++, kind, text };
      if (attached.length > 0) item.references = attached;
      update((prev) => [...prev, item]);
    },
    [update]
  );

  const setWorking = useCallback((working: boolean) => {
    busyRef.current = working;
    setBusy(working);
    if (working) {
      setActivity("thinking");
      setSuggestion("");
    }
  }, []);

  const changeQueue = useCallback((next: Message[]) => {
    queueRef.current = next;
    setQueue(next);
  }, []);

  /** Puts the messages that were lined up back in the input, for when the turn before them did not end well */
  const unqueue = useCallback(() => {
    const waiting = queueRef.current;
    if (waiting.length === 0) return;
    changeQueue([]);
    setDraft((prev) => [...waiting.map(({ text }) => text), prev].filter(Boolean).join("\n\n"));
    setReferences((prev) => [...waiting.flatMap(({ references }) => references), ...prev]);
  }, [changeQueue]);

  /** Ends the running turn and shows what it changed */
  const finish = useCallback(() => {
    runningRef.current = null;
    setWorking(false);
    const edits = propsRef.current.editor.endTurn();
    update((prev) => [
      ...prev,
      ...edits.map((edit): Item => ({ id: nextItemId++, kind: "edit", text: edit.file, edit })),
    ]);
  }, [setWorking, update]);

  /** Ends a turn that the assistant may not remember, or not all of */
  const abandon = useCallback(() => {
    finish();
    unqueue();
    propsRef.current.editor.forgetSent();
  }, [finish, unqueue]);

  /** Brings the end of the chat into view, and keeps it there as more is written */
  const goToEnd = useCallback(() => {
    atEndRef.current = true;
    setAtEnd(true);
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, []);

  /** Puts a chat on show */
  const show = useCallback((id: string, next: Item[]) => {
    atEndRef.current = true;
    setAtEnd(true);
    chatIdRef.current = id;
    itemsRef.current = next;
    setChatId(id);
    setItems(next);
    setSuggestion("");
  }, []);

  /** Writes the chat on show to disk, once it has a message in it */
  const save = useCallback(async () => {
    const id = chatIdRef.current;
    const saved = itemsRef.current;
    const title = titleOf(saved);
    if (!title) return;
    try {
      await agentThreadSave(id, title, saved);
      setChats(await agentThreads());
    } catch (err) {
      console.error("Could not save the chat:", err);
    }
  }, []);

  /** Sends a message to the chat on show, which must not be busy */
  const deliver = useCallback(
    async (message: Message) => {
      const { text, references, documentId } = message;
      add("user", text, references);
      goToEnd();
      setWorking(true);
      runningRef.current = message;
      stderrRef.current = [];
      save();
      try {
        // The turn before may have changed files that the editor has yet to reload
        await propsRef.current.checkFiles();
        // Stopped in the meantime
        if (runningRef.current !== message) return;
        const chat = chatIdRef.current;
        const context = propsRef.current.editor.beginTurn(chat, documentId);
        const model = getAssistantModel();
        await agentSend(
          chat,
          `${context}\n\n${withReferences(text, references)}`,
          model === DEFAULT_MODEL ? null : model
        );
        void reportUsage("assistant_used");
      } catch (err) {
        abandon();
        add("error", String(err));
        save();
      }
    },
    [add, abandon, goToEnd, save, setWorking]
  );

  useEffect(() => {
    if (!isTauri) return;

    const onEvent = (line: string) => {
      let event: any;
      try {
        event = JSON.parse(line);
      } catch {
        return;
      }

      if (event.type === "stream_event") {
        const inner = event.event;
        if (inner?.type === "content_block_start") {
          const blockType = inner.content_block?.type;
          setActivity(blockType === "text" ? "writing" : blockType === "tool_use" ? "tool" : "thinking");
          if (blockType === "text") add("assistant", "");
        } else if (inner?.type === "content_block_delta" && inner.delta?.type === "text_delta") {
          const text: string = inner.delta.text;
          update((prev) => {
            const last = prev[prev.length - 1];
            if (last?.kind !== "assistant") return [...prev, { id: nextItemId++, kind: "assistant", text }];
            return [...prev.slice(0, -1), { ...last, text: last.text + text }];
          });
        }
      } else if (event.type === "assistant") {
        // Text was already shown as it streamed; this adds the tool calls
        for (const block of event.message?.content ?? []) {
          if (block.type !== "tool_use") continue;
          const text = describeTool(block.name, block.input ?? {});
          update((prev) => [...prev, { id: nextItemId++, kind: "tool", text, toolId: block.id }]);
        }
      } else if (event.type === "user") {
        const content = event.message?.content;
        if (!Array.isArray(content)) return;
        // Tool results are in, so the assistant is reading them
        setActivity("thinking");
        for (const block of content) {
          if (block.type !== "tool_result" || !block.is_error) continue;
          const detail = toolResultText(block.content).trim().slice(0, MAX_TOOL_ERROR_LENGTH);
          update((prev) => {
            const index = prev.findIndex((item) => item.kind === "tool" && item.toolId === block.tool_use_id);
            if (index < 0) return prev;
            const tool = prev[index];
            const text = detail ? `${tool.text}\n${detail}` : tool.text;
            return [...prev.slice(0, index), { ...tool, text, failed: true }, ...prev.slice(index + 1)];
          });
        }
      } else if (event.type === "result") {
        const failed = event.startup_failure_reason === SESSION_LOST || event.is_error;
        if (failed) abandon();
        else finish();
        if (event.startup_failure_reason === SESSION_LOST) {
          // The Rust side has dropped the session, so the next message starts a new one
          add(
            "error",
            "Claude Code no longer has its record of this chat, so the assistant has forgotten what was said. Send your message again to carry on from here."
          );
        } else if (event.is_error) {
          add("error", String(event.result ?? "The assistant could not finish this turn."));
        }
        save();
        propsRef.current.onTurnEnd();
        const [next, ...rest] = queueRef.current;
        if (next) {
          changeQueue(rest);
          deliver(next);
        }
      } else if (event.type === "prompt_suggestion") {
        // Comes a moment after the turn, when the next message may already be sent
        if (!busyRef.current && typeof event.suggestion === "string") setSuggestion(event.suggestion.trim());
      }
    };

    // Lines from a chat that is no longer on show are dropped
    const listeners = [
      listen<{ thread: string; line: string }>("agent-event", ({ payload }) => {
        if (payload.thread === chatIdRef.current) onEvent(payload.line);
      }),
      listen<string>("agent-stderr", ({ payload }) => {
        stderrRef.current = [...stderrRef.current, payload].slice(-5);
      }),
      listen<string>("agent-exit", ({ payload }) => {
        // Stopping on purpose clears `busy` first, so this only reports crashes
        if (payload !== chatIdRef.current || !busyRef.current) return;
        abandon();
        const detail = stderrRef.current.join("\n");
        add("error", detail ? `Claude Code stopped unexpectedly.\n${detail}` : "Claude Code stopped unexpectedly.");
        save();
        propsRef.current.onTurnEnd();
      }),
    ];
    return () => {
      for (const listener of listeners) listener.then((stop) => stop());
    };
  }, [add, update, save, finish, abandon, changeQueue, deliver]);

  // Each folder has its own chats. Opening a folder shows its latest one.
  useEffect(() => {
    if (!isTauri) return;
    let stale = false;
    (async () => {
      // A turn still running belongs to the folder that was just left
      if (busyRef.current) {
        abandon();
        await agentStop().catch(() => {});
      }
      const saved = await agentThreads().catch(() => []);
      const latest = saved[0];
      const latestItems = latest ? await agentThreadLoad(latest.id).catch(() => null) : null;
      if (stale) return;
      setChats(saved);
      setListOpen(false);
      if (latest) show(latest.id, restoreItems(latestItems));
      else show(newChatId(), []);
    })();
    return () => {
      stale = true;
    };
  }, [props.folder, show, abandon]);

  // Keep the newest message in view, unless the person has scrolled up to read.
  // Before the page is painted, so that no scroll event sees the end out of view.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (list && atEndRef.current) list.scrollTop = list.scrollHeight;
  }, [items, busy, listOpen]);

  // The input grows as it is typed in, which must not cover the end of the chat
  useEffect(() => {
    const list = listRef.current!;
    const observer = new ResizeObserver(() => {
      if (atEndRef.current) list.scrollTop = list.scrollHeight;
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (props.open) inputRef.current?.focus();
  }, [props.open]);

  const addSelection = useCallback(() => {
    const selection = propsRef.current.getSelection();
    if (selection) {
      const same = (other: CodeReference) =>
        other.file === selection.file && other.fromLine === selection.fromLine && other.text === selection.text;
      setReferences((prev) => (prev.some(same) ? prev : [...prev, selection]));
    }
    inputRef.current?.focus();
  }, []);

  const ask = useCallback(
    (text: string) => {
      const documentId = propsRef.current.editor.activeDocumentId;
      const message: Message = { id: nextItemId++, text, references: [], documentId };
      setListOpen(false);
      if (busyRef.current) changeQueue([...queueRef.current, message]);
      else deliver(message);
    },
    [changeQueue, deliver]
  );

  useImperativeHandle(ref, () => ({ addSelection, ask }), [addSelection, ask]);

  /** Puts a suggested message in the input, to send as it is or change first */
  const takeSuggestion = (text: string) => {
    setDraft(text);
    inputRef.current?.focus();
  };

  /** Interrupts the turn that is running, if there is one. The chat carries on from its next message. */
  const stop = useCallback(async () => {
    if (!busyRef.current) return;
    abandon();
    add("note", "Stopped");
    await Promise.all([save(), agentStop()]);
    // It may have changed files before it was stopped
    propsRef.current.onTurnEnd();
  }, [add, abandon, save]);

  // The panel goes away when the assistant is turned off in the settings. Claude
  // Code would otherwise stay around between turns, waiting for the next message.
  useEffect(() => {
    if (!isTauri) return;
    return () => {
      stop()
        .then(agentStop)
        .catch((err) => console.error("Could not stop the assistant:", err));
    };
  }, [stop]);

  /**
   * Sends the draft to the chat on show, or to a new chat when the list of chats
   * is open. While the assistant is busy, the message waits for its turn.
   */
  const send = useCallback(async () => {
    const text = draft.trim();
    if (!text) return;
    const message: Message = {
      id: nextItemId++,
      text,
      references,
      documentId: propsRef.current.editor.activeDocumentId,
    };
    setDraft("");
    setReferences([]);
    if (listOpen) {
      // If stopping fails, sending reports what is wrong
      await stop().catch(() => {});
      show(newChatId(), []);
      setListOpen(false);
    }
    if (busyRef.current) changeQueue([...queueRef.current, message]);
    else await deliver(message);
  }, [draft, references, listOpen, changeQueue, deliver, show, stop]);

  const newChat = useCallback(async () => {
    await stop();
    show(newChatId(), []);
    setListOpen(false);
    inputRef.current?.focus();
  }, [stop, show]);

  const openChat = useCallback(
    async (id: string) => {
      if (id !== chatIdRef.current) {
        await stop();
        show(id, restoreItems(await agentThreadLoad(id).catch(() => null)));
      }
      setListOpen(false);
      inputRef.current?.focus();
    },
    [stop, show]
  );

  const closeList = () => {
    setListOpen(false);
    inputRef.current?.focus();
  };

  const deleteChat = useCallback(
    async (chat: AgentThread) => {
      const confirmed = await confirm({
        title: "Delete this chat?",
        message: `"${chat.title}" will be deleted, and the assistant will forget it.`,
        confirmLabel: "Delete",
      });
      if (!confirmed) return;
      if (chat.id === chatIdRef.current) {
        // Deleting it also stops its turn, so there is nothing left to wait for
        if (busyRef.current) abandon();
        show(newChatId(), []);
      }
      try {
        await agentThreadDelete(chat.id);
      } catch (err) {
        console.error("Could not delete the chat:", err);
      }
      setChats(await agentThreads().catch(() => []));
    },
    [show, abandon]
  );

  const referenceChips = (list: CodeReference[], onRemove?: (index: number) => void, className?: string) => (
    <div className={cn("flex flex-wrap gap-1", className)}>
      {list.map((reference, index) => (
        <span
          key={index}
          className="inline-flex max-w-full items-center gap-0.5 overflow-hidden rounded-sm bg-highlight-surface px-1.5 py-px font-mono text-[11px] leading-[1.6] whitespace-nowrap text-highlight"
          title={reference.text}
        >
          <span className="truncate">{referenceLabel(reference)}</span>
          {onRemove && (
            <button
              type="button"
              className="-mr-[3px] grid size-3.5 shrink-0 place-items-center rounded-sm hover:bg-primary/30"
              aria-label={`Remove ${referenceLabel(reference)}`}
              onClick={() => onRemove(index)}
            >
              <X className="size-2.5" />
            </button>
          )}
        </span>
      ))}
    </div>
  );

  const starterButton = (text: string) => (
    <button
      key={text}
      type="button"
      className="max-w-full rounded-md border px-2.5 py-1 text-left text-[13px] leading-[1.45] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      onClick={() => takeSuggestion(text)}
    >
      {text}
    </button>
  );
  /** The chat's rows. Steps that worked are gathered on one line until something else comes between them. */
  const rows: ReactNode[] = [];
  let steps: Item[] = [];
  const flushSteps = () => {
    if (steps.length === 0) return;
    rows.push(
      <div key={steps[0].id} className={ITEM}>
        <ToolSteps calls={steps.map(({ text }) => text)} />
      </div>
    );
    steps = [];
  };
  for (const item of items) {
    if (item.kind === "tool" && !item.failed) {
      steps.push(item);
      continue;
    }
    // A reply that has only just begun
    if (item.kind === "assistant" && !item.text) continue;
    flushSteps();
    if (item.kind === "tool" || item.kind === "edit") {
      rows.push(
        <div key={item.id} className={ITEM}>
          {item.edit ? <EditCard edit={item.edit} /> : <FailedStep text={item.text} />}
        </div>
      );
      continue;
    }
    rows.push(
      <div key={item.id} className={cn(ITEM, ITEM_KIND[item.kind])}>
        {item.references && referenceChips(item.references, undefined, "mb-[5px]")}
        {item.kind === "assistant" ? <Markdown text={item.text} /> : item.text}
      </div>
    );
  }
  flushSteps();

  const suggestionShown = suggestion !== "" && !busy && !draft && !listOpen;

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      hidden={!props.open}
      onKeyDown={(event) => {
        // Escape also cancels a word being composed, as in Japanese
        if (event.key === "Escape" && listOpen && !event.nativeEvent.isComposing) closeList();
      }}
    >
      {props.open &&
        props.actions &&
        createPortal(
          <>
            {(chats.length > 0 || listOpen) && (
              <Hint label="Chats in this folder">
                <Button
                  variant="ghost"
                  size="icon"
                  className={cn(listOpen && "text-highlight hover:text-highlight")}
                  aria-label="Chats in this folder"
                  aria-pressed={listOpen}
                  onClick={() => setListOpen((open) => !open)}
                >
                  <History />
                </Button>
              </Hint>
            )}
            {(items.length > 0 || listOpen) && (
              <Hint label="New chat">
                <Button variant="ghost" size="icon" aria-label="New chat" onClick={newChat}>
                  <Plus />
                </Button>
              </Hint>
            )}
          </>,
          props.actions
        )}

      {listOpen && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center gap-1.5 p-2">
            <Hint label="Back to the chat" shortcut="Esc">
              <Button variant="ghost" size="icon" aria-label="Back to the chat" onClick={closeList}>
                <ArrowLeft />
              </Button>
            </Hint>
            <h2 className="min-w-0 flex-1 truncate text-[13px] font-semibold">
              {props.folder ? `Chats in ${baseName(props.folder)}` : "Chats"}
            </h2>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
            {chats.length === 0 && (
              <p className="px-2.5 py-2 text-[13px] text-muted-foreground">
                No chats yet. Write a message below to start one.
              </p>
            )}
            <ul className="flex flex-col gap-0.5">
              {chats.map((chat) => {
                const current = chat.id === chatId;
                return (
                  <li
                    key={chat.id}
                    className={cn(
                      "group relative rounded-md transition-colors focus-within:bg-accent hover:bg-accent",
                      current && "bg-card"
                    )}
                  >
                    <button
                      className="flex w-full flex-col gap-1 rounded-md px-2.5 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                      aria-current={current || undefined}
                      onClick={() => openChat(chat.id)}
                    >
                      <span className="flex w-full items-baseline gap-3">
                        <span
                          className={cn("min-w-0 flex-1 truncate text-[13px] font-medium", current && "text-highlight")}
                        >
                          {chat.title}
                        </span>
                        {/* Makes way for the delete button, which takes its place */}
                        <span className="shrink-0 text-[11px] text-faint group-focus-within:opacity-0 group-hover:opacity-0">
                          {current && busy ? ACTIVITY[activity].label : timeAgo(chat.updated)}
                        </span>
                      </span>
                      {chat.preview && (
                        <span className="line-clamp-2 text-xs leading-[1.45] wrap-anywhere text-muted-foreground">
                          {chat.preview}
                        </span>
                      )}
                    </button>
                    <Hint label="Delete chat">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="absolute top-1.5 right-1.5 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 hover:text-destructive"
                        aria-label={`Delete chat: ${chat.title}`}
                        onClick={() => deleteChat(chat)}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </Hint>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}

      <div className="relative flex min-h-0 flex-1 flex-col" hidden={listOpen}>
        <div
          className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-3.5 select-text"
          ref={listRef}
          onScroll={({ currentTarget: list }) => {
            atEndRef.current = list.scrollHeight - list.scrollTop - list.clientHeight < END_MARGIN;
            setAtEnd(atEndRef.current);
          }}
        >
          {items.length === 0 && (
            <div className="my-auto space-y-2.5 text-[13px] leading-[1.55] text-muted-foreground">
              <DotMatrix pattern="sparkle" size={7} scale="large" className="mb-1.5" />
              {isTauri ? (
                <>
                  <p>
                    Ask Claude to write, change or explain a pattern. It can read the editor, play what it writes, and
                    hear about errors.
                  </p>
                  <p className="text-faint">
                    To ask about one part of a pattern, select it in the editor and press Ctrl+L.
                  </p>
                  <p className="text-faint">
                    {props.folder
                      ? `It can read and edit files in ${baseName(props.folder)}.`
                      : "Open a folder to let it read and edit your pattern files."}{" "}
                    It runs through Claude Code with the account signed in on this computer.
                  </p>
                  <div className="flex flex-col items-start gap-1.5 pt-1">
                    {props.editor.starters.map((text) => starterButton(text))}
                  </div>
                </>
              ) : (
                <p>The assistant is only available in the desktop app.</p>
              )}
            </div>
          )}
          {rows}
          {busy && (
            <div className={cn(ITEM, ITEM_KIND.note, "flex items-center gap-[9px]")} role="status">
              <DotMatrix pattern={ACTIVITY[activity].pattern} />
              {ACTIVITY[activity].label}
            </div>
          )}
        </div>
        {!atEnd && (
          <Button
            className="absolute bottom-2 left-1/2 -translate-x-1/2 animate-in shadow-md duration-150 fade-in-0"
            onClick={goToEnd}
          >
            <ArrowDown className="size-3.5" />
            Jump to latest
          </Button>
        )}
      </div>

      <form
        className="shrink-0 p-2.5 pt-1"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        {queue.length > 0 && !listOpen && (
          <ul className="mb-1.5 flex max-h-32 flex-col gap-1 overflow-y-auto" aria-label="Messages waiting to be sent">
            {queue.map((message) => (
              <li
                key={message.id}
                className="flex items-center gap-2 rounded-md border border-dashed py-0.5 pr-0.5 pl-2.5 text-xs text-muted-foreground"
              >
                <span className="shrink-0 text-faint">Next</span>
                <span className="min-w-0 flex-1 truncate" title={message.text}>
                  {message.text}
                </span>
                <Hint label="Do not send" side="top">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Do not send: ${message.text}`}
                    onClick={() => changeQueue(queueRef.current.filter(({ id }) => id !== message.id))}
                  >
                    <X className="size-3" />
                  </Button>
                </Hint>
              </li>
            ))}
          </ul>
        )}
        {/* One box holds the attached code, the message and the buttons */}
        <div
          className={cn(
            "flex cursor-text flex-col rounded-lg border bg-background transition-colors focus-within:border-primary/60",
            !isTauri && "pointer-events-none opacity-50"
          )}
          onMouseDown={(event) => {
            // The gaps around the text and the buttons belong to the text
            if ((event.target as Element).closest("textarea, button")) return;
            event.preventDefault();
            inputRef.current?.focus();
          }}
        >
          {references.length > 0 &&
            referenceChips(
              references,
              (index) => {
                setReferences((prev) => prev.filter((_, i) => i !== index));
                inputRef.current?.focus();
              },
              "max-h-24 overflow-y-auto px-2.5 pt-2.5"
            )}
          <div className="grid">
            <Textarea
              ref={inputRef}
              className={cn(
                "col-start-1 row-start-1 max-h-[35vh] min-h-[58px] resize-none rounded-none border-0 bg-transparent px-3 pt-2.5 pb-1 text-[13px] leading-[1.45] shadow-none placeholder:text-faint focus-visible:ring-0 md:text-[13px] dark:bg-transparent",
                suggestionShown && "placeholder:text-transparent"
              )}
              value={draft}
              aria-label={listOpen ? "Message to start a new chat" : "Message to the assistant"}
              placeholder={
                listOpen
                  ? "Start a new chat"
                  : suggestionShown
                    ? suggestion
                    : busy
                      ? "Write what to do next"
                      : "Ask for a pattern or a change"
              }
              disabled={!isTauri}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                // Enter also confirms a word being composed, as in Japanese, which is not sending
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  send();
                } else if (event.key === "Tab" && !event.shiftKey && suggestionShown) {
                  event.preventDefault();
                  takeSuggestion(suggestion);
                }
              }}
            />
            {/* Drawn over the placeholder, which cannot hold the Tab button after its last word */}
            {suggestionShown && (
              <div className="pointer-events-none z-10 col-start-1 row-start-1 px-3 pt-2.5 pb-1 text-[13px] leading-[1.45] wrap-anywhere whitespace-pre-wrap text-faint">
                <span aria-hidden>{suggestion}</span>{" "}
                <Hint label="Use the suggested message" shortcut="Tab" side="top">
                  <button
                    type="button"
                    // The thick bottom edge makes it read as a key on a keyboard. Its corners
                    // and edge are its own, since some themes would make it a faint pill.
                    className="pointer-events-auto ml-0.5 inline-flex items-center gap-1 rounded-[4px] border border-b-2 border-muted-foreground/50 bg-popover px-1.5 align-middle text-[11px] leading-[1.35] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    aria-label={`Use the suggested message: ${suggestion}`}
                    onClick={() => takeSuggestion(suggestion)}
                  >
                    <ArrowRightToLine className="size-3" />
                    Tab
                  </button>
                </Hint>
              </div>
            )}
          </div>
          <div className="@container flex items-center gap-1 p-1.5">
            <Hint label="Point at the code selected in the editor" shortcut="Ctrl+L" side="top">
              <Button
                type="button"
                variant="ghost"
                className="mr-auto px-1.5 font-normal"
                aria-label="Add selection"
                disabled={!isTauri}
                onClick={addSelection}
              >
                <TextSelect className="size-3.5" />
                <span className="hidden @[15rem]:inline">Add selection</span>
              </Button>
            </Hint>
            <ModelPicker disabled={!isTauri} />
            {/* The keys keep these two apart. Sharing one element, a click on Stop
                would turn it into Send partway through and submit the draft. */}
            {busy && !listOpen && (
              <Hint key="stop" label="Stop the assistant" side="top">
                <Button type="button" className="w-7 px-0" aria-label="Stop the assistant" onClick={stop}>
                  <Square className="size-3 fill-current" />
                </Button>
              </Hint>
            )}
            {(!busy || listOpen || draft.trim()) && (
              <Hint
                key="send"
                label={
                  listOpen
                    ? "Send in a new chat"
                    : busy
                      ? "Send when this turn ends"
                      : "Send. Shift+Enter starts a new line"
                }
                shortcut="Enter"
                side="top"
              >
                <Button
                  type="submit"
                  variant="ghost"
                  // Tinted and not filled: play is the one filled button
                  className="w-7 bg-highlight-surface px-0 text-highlight hover:bg-primary hover:text-primary-foreground disabled:bg-transparent afterhours:rounded-full"
                  aria-label="Send"
                  disabled={!isTauri || !draft.trim()}
                >
                  <ArrowUp />
                </Button>
              </Hint>
            )}
          </div>
        </div>
      </form>
    </div>
  );
});
