import { useEffect, useRef } from "react";
import { Icon } from "./Icon";

export interface LogEntry {
  id: number;
  type: "info" | "error" | "warning";
  message: string;
  time: Date;
}

interface ConsoleProps {
  logs: LogEntry[];
  onClear: () => void;
  onClose: () => void;
}

// Shows Strudel's own log (evaluation, sample loading, errors) plus app messages
export function Console({ logs, onClear, onClose }: ConsoleProps) {
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [logs]);

  return (
    <section className="console">
      <header className="pane-header">
        <h2 className="pane-title">Console</h2>
        <button className="link-button" onClick={onClear} disabled={logs.length === 0}>
          Clear
        </button>
        <button className="icon-button" title="Hide console (Ctrl+J)" aria-label="Hide console" onClick={onClose}>
          <Icon name="close" />
        </button>
      </header>
      <div className="console-lines">
        {logs.length === 0 && <p className="console-empty">Nothing logged yet. Press Ctrl+Enter to play.</p>}
        {logs.map((entry) => (
          <div key={entry.id} className={`console-line console-${entry.type}`}>
            <time>{entry.time.toLocaleTimeString()}</time>
            <span>{entry.message}</span>
          </div>
        ))}
        <div ref={endRef} />
      </div>
    </section>
  );
}
