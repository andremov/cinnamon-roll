import { useEffect, useRef } from "react";

export interface LogEntry {
  id: number;
  type: "info" | "error" | "warning";
  message: string;
  time: Date;
}

// Shows Strudel's own log (evaluation, sample loading, errors) plus app messages
export function Console({ logs }: { logs: LogEntry[] }) {
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [logs]);

  if (logs.length === 0) {
    return <div className="panel-note">Nothing logged yet. Press Ctrl+Enter to play.</div>;
  }
  return (
    <div className="console">
      {logs.map((entry) => (
        <div key={entry.id} className={`console-line console-${entry.type}`}>
          <time>{entry.time.toLocaleTimeString()}</time>
          <span>{entry.message}</span>
        </div>
      ))}
      <div ref={endRef} />
    </div>
  );
}
