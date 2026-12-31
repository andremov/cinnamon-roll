import { useRef, useEffect } from "react";

export interface LogEntry {
  id: number;
  type: "info" | "error" | "success" | "warn";
  message: string;
  timestamp: Date;
}

interface ConsoleProps {
  logs: LogEntry[];
  onClear: () => void;
}

function formatTime(date: Date): string {
  return date.toLocaleTimeString("en-US", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function Console({ logs, onClear }: ConsoleProps) {
  const scrollRef = useRef<HTMLDivElement>(null);

  // Auto-scroll to bottom on new logs
  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [logs]);

  return (
    <div className="console">
      <div className="console-header">
        <span className="console-title">CONSOLE</span>
        <button className="console-clear" onClick={onClear} title="Clear">
          Clear
        </button>
      </div>
      <div className="console-scroll" ref={scrollRef}>
        {logs.length === 0 && (
          <div className="console-empty">
            No output yet. Press Ctrl+Enter to evaluate.
          </div>
        )}
        {logs.map((entry) => (
          <div key={entry.id} className={`console-entry console-${entry.type}`}>
            <span className="console-time">{formatTime(entry.timestamp)}</span>
            <span className="console-msg">{entry.message}</span>
          </div>
        ))}
      </div>

      <style>{`
        .console {
          display: flex;
          flex-direction: column;
          height: 100%;
          background: var(--bg-primary);
        }

        .console-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 6px 10px;
          background: var(--bg-secondary);
          border-bottom: 1px solid var(--border-subtle);
        }

        .console-title {
          font-family: var(--font-ui);
          font-size: 10px;
          font-weight: 700;
          letter-spacing: 0.1em;
          color: var(--text-muted);
        }

        .console-clear {
          font-family: var(--font-ui);
          font-size: 11px;
          color: var(--text-muted);
          padding: 2px 8px;
          border-radius: var(--radius-sm);
          transition: all 0.15s ease;
        }

        .console-clear:hover {
          background: var(--bg-surface);
          color: var(--text-secondary);
        }

        .console-scroll {
          flex: 1;
          overflow-y: auto;
          padding: 6px 0;
        }

        .console-empty {
          padding: 12px;
          font-family: var(--font-code);
          font-size: 12px;
          color: var(--text-muted);
          text-align: center;
        }

        .console-entry {
          display: flex;
          align-items: flex-start;
          gap: 8px;
          padding: 2px 10px;
          font-family: var(--font-code);
          font-size: 12px;
          line-height: 1.5;
        }

        .console-entry:hover {
          background: rgba(255, 255, 255, 0.02);
        }

        .console-time {
          color: var(--text-muted);
          flex-shrink: 0;
          font-size: 11px;
        }

        .console-msg {
          word-break: break-word;
        }

        .console-info .console-msg {
          color: var(--text-secondary);
        }

        .console-error .console-msg {
          color: var(--error);
        }

        .console-success .console-msg {
          color: var(--accent);
        }

        .console-warn .console-msg {
          color: var(--warning);
        }
      `}</style>
    </div>
  );
}
