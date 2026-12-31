import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { listen } from "@tauri-apps/api/event";
import { agentReset, agentSend, agentStop, baseName, isTauri } from "../native";
import { DotMatrix, type DotMatrixPattern } from "./DotMatrix";
import { Icon } from "./Icon";

interface AgentPanelProps {
  open: boolean;
  /** The open folder, which is where the assistant works */
  folder: string | null;
  onClose: () => void;
  /** Called when the assistant finishes a turn, since it may have changed files */
  onTurnEnd: () => void;
}

interface Item {
  id: number;
  kind: "user" | "assistant" | "tool" | "error" | "note";
  text: string;
  /** For tools: the command failed or was not allowed */
  failed?: boolean;
}

/** What the assistant is doing while a turn runs */
type Activity = "thinking" | "writing" | "tool";

const ACTIVITY: Record<Activity, { label: string; pattern: DotMatrixPattern }> = {
  thinking: { label: "Thinking", pattern: "ripple" },
  writing: { label: "Writing", pattern: "wave" },
  tool: { label: "Working", pattern: "orbit" },
};

const MAX_TOOL_ERROR_LENGTH = 400;

let nextItemId = 0;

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

// A chat with Claude Code, which runs as a child of the app and controls it
// through the `strudel` command-line tool. Events arrive from the Rust side as
// lines of Claude Code's stream-json output.
export function AgentPanel(props: AgentPanelProps) {
  const [items, setItems] = useState<Item[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [activity, setActivity] = useState<Activity>("thinking");
  const busyRef = useRef(false);
  const stderrRef = useRef<string[]>([]);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  const add = useCallback((kind: Item["kind"], text: string) => {
    setItems((prev) => [...prev, { id: nextItemId++, kind, text }]);
  }, []);

  const setWorking = useCallback((working: boolean) => {
    busyRef.current = working;
    setBusy(working);
    if (working) setActivity("thinking");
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
          setItems((prev) => {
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
          setItems((prev) => {
            const index = prev.map((item) => item.kind).lastIndexOf("tool");
            if (index < 0) return prev;
            const tool = prev[index];
            const text = detail ? `${tool.text}\n${detail}` : tool.text;
            return [...prev.slice(0, index), { ...tool, text, failed: true }, ...prev.slice(index + 1)];
          });
        }
      } else if (event.type === "result") {
        setWorking(false);
        if (event.is_error) add("error", String(event.result ?? "The assistant could not finish this turn."));
        propsRef.current.onTurnEnd();
      }
    };

    const listeners = [
      listen<string>("agent-event", ({ payload }) => onEvent(payload)),
      listen<string>("agent-stderr", ({ payload }) => {
        stderrRef.current = [...stderrRef.current, payload].slice(-5);
      }),
      listen("agent-exit", () => {
        // Stopping on purpose clears `busy` first, so this only reports crashes
        if (!busyRef.current) return;
        setWorking(false);
        const detail = stderrRef.current.join("\n");
        add("error", detail ? `Claude Code stopped unexpectedly.\n${detail}` : "Claude Code stopped unexpectedly.");
      }),
    ];
    return () => {
      for (const listener of listeners) listener.then((stop) => stop());
    };
  }, [add, setWorking]);

  // Keep the newest message in view
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [items, busy]);

  useEffect(() => {
    if (props.open) inputRef.current?.focus();
  }, [props.open]);

  const send = useCallback(async () => {
    const text = draft.trim();
    if (!text || busyRef.current) return;
    setDraft("");
    add("user", text);
    setWorking(true);
    stderrRef.current = [];
    try {
      await agentSend(text);
    } catch (err) {
      setWorking(false);
      add("error", String(err));
    }
  }, [draft, add, setWorking]);

  const stop = useCallback(async () => {
    setWorking(false);
    await agentStop();
    add("note", "Stopped");
  }, [add, setWorking]);

  const reset = useCallback(async () => {
    setWorking(false);
    await agentReset();
    setItems([]);
  }, [setWorking]);

  return (
    <aside className="agent" hidden={!props.open}>
      <div className="pane-header">
        <h2 className="pane-title">Assistant</h2>
        <button className="link-button" onClick={reset} disabled={items.length === 0}>
          New chat
        </button>
        <button
          className="icon-button"
          title="Hide assistant (Ctrl+Shift+A)"
          aria-label="Hide assistant"
          onClick={props.onClose}
        >
          <Icon name="close" />
        </button>
      </div>

      <div className="agent-messages" ref={listRef}>
        {items.length === 0 && (
          <div className="agent-empty">
            <DotMatrix pattern="sparkle" size={7} />
            {isTauri ? (
              <>
                <p>Ask Claude to write, change or explain a pattern. It can read the editor, play what it writes, and hear about errors.</p>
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
        {busy ? (
          <button type="button" className="button" onClick={stop}>
            Stop
          </button>
        ) : (
          <button type="submit" className="button" disabled={!isTauri || !draft.trim()}>
            Send
          </button>
        )}
      </form>
    </aside>
  );
}
