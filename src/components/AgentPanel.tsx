import {
  Fragment,
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { listen } from "@tauri-apps/api/event";
import { ask } from "@tauri-apps/plugin-dialog";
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
import { Icon } from "./Icon";
import "../styles/agent-chats.css";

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
}

interface AgentPanelProps {
  /** Whether this is the sidebar view on show */
  open: boolean;
  /** Where in the sidebar header this view puts its buttons */
  actions: HTMLElement | null;
  /** The open folder, which is where the assistant works and whose chats are listed */
  folder: string | null;
  /** The code selected in the editor, or null if there is none to point at */
  getSelection: () => CodeReference | null;
  /** Called when the assistant finishes a turn, since it may have changed files */
  onTurnEnd: () => void;
}

interface Item {
  id: number;
  kind: "user" | "assistant" | "tool" | "error" | "note";
  text: string;
  /** For tools: the command failed or was not allowed */
  failed?: boolean;
  /** For the person's messages: the code they pointed at */
  references?: CodeReference[];
}

/** What the assistant is doing while a turn runs */
type Activity = "thinking" | "writing" | "tool";

const ACTIVITY: Record<Activity, { label: string; pattern: DotMatrixPattern }> = {
  thinking: { label: "Thinking", pattern: "ripple" },
  writing: { label: "Writing", pattern: "wave" },
  tool: { label: "Working", pattern: "orbit" },
};

const ITEM_KINDS = ["user", "assistant", "tool", "error", "note"];
const MAX_TOOL_ERROR_LENGTH = 400;
const MAX_TITLE_LENGTH = 60;
/** How Claude Code reports that it no longer has the session a chat resumes from */
const SESSION_LOST = "resume_target_not_found";

let nextItemId = 0;

const newChatId = (): string => crypto.randomUUID();

/** One line describing a tool call, such as "strudel play" or "Edit beat.strudel" */
function describeTool(name: string, input: Record<string, unknown>): string {
  if (typeof input.command === "string") return input.command.trim();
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

/** Renders the small part of Markdown that replies use: code blocks, `code` and **bold** */
function renderMarkdown(text: string): ReactNode {
  return text.split(/```[^\n]*\n?/).map((part, index) => {
    if (index % 2 === 1) return <pre key={index}>{part.replace(/\n$/, "")}</pre>;
    const pieces = part.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/).map((piece, i) => {
      if (piece.startsWith("`") && piece.length > 2) return <code key={i}>{piece.slice(1, -1)}</code>;
      if (piece.startsWith("**") && piece.length > 4) return <strong key={i}>{piece.slice(2, -2)}</strong>;
      return <Fragment key={i}>{piece}</Fragment>;
    });
    return <Fragment key={index}>{pieces}</Fragment>;
  });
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
  const [busy, setBusy] = useState(false);
  const [activity, setActivity] = useState<Activity>("thinking");
  // Events and saves need the chat as it is now, not as it was last rendered
  const chatIdRef = useRef(chatId);
  const itemsRef = useRef(items);
  const busyRef = useRef(false);
  const stderrRef = useRef<string[]>([]);
  const listRef = useRef<HTMLDivElement>(null);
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
    if (working) setActivity("thinking");
  }, []);

  /** Puts a chat on show */
  const show = useCallback((id: string, next: Item[]) => {
    chatIdRef.current = id;
    itemsRef.current = next;
    setChatId(id);
    setItems(next);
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
          if (block.type === "tool_use") add("tool", describeTool(block.name, block.input ?? {}));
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
            const index = prev.map((item) => item.kind).lastIndexOf("tool");
            if (index < 0) return prev;
            const tool = prev[index];
            const text = detail ? `${tool.text}\n${detail}` : tool.text;
            return [...prev.slice(0, index), { ...tool, text, failed: true }, ...prev.slice(index + 1)];
          });
        }
      } else if (event.type === "result") {
        setWorking(false);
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
        setWorking(false);
        const detail = stderrRef.current.join("\n");
        add("error", detail ? `Claude Code stopped unexpectedly.\n${detail}` : "Claude Code stopped unexpectedly.");
        save();
      }),
    ];
    return () => {
      for (const listener of listeners) listener.then((stop) => stop());
    };
  }, [add, update, save, setWorking]);

  // Each folder has its own chats. Opening a folder shows its latest one.
  useEffect(() => {
    if (!isTauri) return;
    let stale = false;
    (async () => {
      // A turn still running belongs to the folder that was just left
      if (busyRef.current) {
        setWorking(false);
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
  }, [props.folder, show, setWorking]);

  // Keep the newest message in view
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [items, busy, listOpen]);

  useEffect(() => {
    if (props.open) inputRef.current?.focus();
  }, [props.open]);

  const addSelection = useCallback(() => {
    const selection = propsRef.current.getSelection();
    if (selection) {
      const same = (other: CodeReference) =>
        other.file === selection.file && other.fromLine === selection.fromLine && other.text === selection.text;
      setReferences((prev) => (prev.some(same) ? prev : [...prev, selection]));
      setListOpen(false);
    }
    inputRef.current?.focus();
  }, []);

  useImperativeHandle(ref, () => ({ addSelection }), [addSelection]);

  const send = useCallback(async () => {
    const text = draft.trim();
    if (!text || busyRef.current) return;
    setDraft("");
    setReferences([]);
    setListOpen(false);
    add("user", text, references);
    setWorking(true);
    stderrRef.current = [];
    save();
    try {
      await agentSend(chatIdRef.current, withReferences(text, references));
    } catch (err) {
      setWorking(false);
      add("error", String(err));
      save();
    }
  }, [draft, references, add, save, setWorking]);

  /** Interrupts the turn that is running, if there is one. The chat carries on from its next message. */
  const stop = useCallback(async () => {
    if (!busyRef.current) return;
    setWorking(false);
    add("note", "Stopped");
    await Promise.all([save(), agentStop()]);
  }, [add, save, setWorking]);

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

  const deleteChat = useCallback(
    async (chat: AgentThread) => {
      const confirmed = await ask(`"${chat.title}" will be deleted, and the assistant will forget it.`, {
        title: "Delete this chat?",
        kind: "warning",
        okLabel: "Delete",
        cancelLabel: "Cancel",
      });
      if (!confirmed) return;
      if (chat.id === chatIdRef.current) {
        // Deleting it also stops its turn, so there is nothing left to wait for
        setWorking(false);
        show(newChatId(), []);
      }
      try {
        await agentThreadDelete(chat.id);
      } catch (err) {
        console.error("Could not delete the chat:", err);
      }
      setChats(await agentThreads().catch(() => []));
    },
    [show, setWorking]
  );

  const referenceChips = (list: CodeReference[], onRemove?: (index: number) => void) => (
    <div className="agent-references">
      {list.map((reference, index) => (
        <span key={index} className="agent-reference" title={reference.text}>
          {referenceLabel(reference)}
          {onRemove && (
            <button
              type="button"
              aria-label={`Remove ${referenceLabel(reference)}`}
              onClick={() => onRemove(index)}
            >
              <Icon name="close" size={10} />
            </button>
          )}
        </span>
      ))}
    </div>
  );

  return (
    <div className="agent" hidden={!props.open}>
      {props.open &&
        props.actions &&
        createPortal(
          <>
            {(chats.length > 0 || listOpen) && (
              <button
                className={`icon-button ${listOpen ? "is-active" : ""}`}
                title="Chats in this folder"
                aria-label="Chats in this folder"
                aria-pressed={listOpen}
                onClick={() => setListOpen((open) => !open)}
              >
                <Icon name="history" />
              </button>
            )}
            {(items.length > 0 || listOpen) && (
              <button className="icon-button" title="New chat" aria-label="New chat" onClick={newChat}>
                <Icon name="plus" />
              </button>
            )}
          </>,
          props.actions
        )}

      {listOpen && (
        <div className="agent-chats">
          {chats.length === 0 && <p className="agent-chats-empty">No saved chats in this folder.</p>}
          {chats.map((chat) => (
            <div key={chat.id} className={`agent-chat ${chat.id === chatId ? "is-current" : ""}`}>
              <button className="agent-chat-open" onClick={() => openChat(chat.id)}>
                <span className="agent-chat-title">{chat.title}</span>
                <span className="agent-chat-time">{timeAgo(chat.updated)}</span>
              </button>
              <button
                className="icon-button"
                title="Delete chat"
                aria-label={`Delete chat: ${chat.title}`}
                onClick={() => deleteChat(chat)}
              >
                <Icon name="close" size={12} />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="agent-messages" ref={listRef} hidden={listOpen}>
        {items.length === 0 && (
          <div className="agent-empty">
            <DotMatrix pattern="sparkle" size={7} />
            {isTauri ? (
              <>
                <p>Ask Claude to write, change or explain a pattern. It can read the editor, play what it writes, and hear about errors.</p>
                <p className="agent-dim">
                  To ask about one part of a pattern, select it in the editor and press Ctrl+L.
                </p>
                <p className="agent-dim">
                  {props.folder
                    ? `It can read and edit files in ${baseName(props.folder)}.`
                    : "Open a folder to let it read and edit your pattern files."}{" "}
                  It runs through Claude Code with the account signed in on this computer.
                </p>
              </>
            ) : (
              <p>The assistant is only available in the desktop app.</p>
            )}
          </div>
        )}
        {items.map((item) =>
          item.kind === "assistant" ? (
            <div key={item.id} className="agent-item agent-assistant">
              {renderMarkdown(item.text)}
            </div>
          ) : (
            <div key={item.id} className={`agent-item agent-${item.kind} ${item.failed ? "is-failed" : ""}`}>
              {item.references && referenceChips(item.references)}
              {item.text}
            </div>
          )
        )}
        {busy && (
          <div className="agent-item agent-note agent-working" role="status">
            <DotMatrix pattern={ACTIVITY[activity].pattern} />
            {ACTIVITY[activity].label}
          </div>
        )}
      </div>

      <form
        className="agent-input"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        {references.length > 0 &&
          referenceChips(references, (index) => setReferences((prev) => prev.filter((_, i) => i !== index)))}
        <div className="agent-input-row">
          <textarea
            ref={inputRef}
            value={draft}
            rows={3}
            placeholder="Ask for a pattern or a change"
            disabled={!isTauri}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                send();
              }
            }}
          />
          <div className="agent-input-buttons">
            <button
              type="button"
              className="icon-button"
              title="Point at the code selected in the editor (Ctrl+L)"
              aria-label="Point at the code selected in the editor"
              disabled={!isTauri}
              onClick={addSelection}
            >
              <Icon name="selection" />
            </button>
            {busy ? (
              <button type="button" className="button" onClick={stop}>
                Stop
              </button>
            ) : (
              <button type="submit" className="button" disabled={!isTauri || !draft.trim()}>
                Send
              </button>
            )}
          </div>
        </div>
      </form>
    </div>
  );
});
