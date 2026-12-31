import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { PaneHeader, PaneTitle } from "./Pane";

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

/** Text colour of a log line, shared with the status bar */
export const LOG_COLOR: Record<LogEntry["type"], string> = {
  info: "",
  error: "text-destructive",
  warning: "text-warning",
};

// Shows Strudel's own log (evaluation, sample loading, errors) plus app messages
export function Console({ logs, onClear, onClose }: ConsoleProps) {
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [logs]);

  return (
    <section data-pane="console" className="flex h-(--console-height) max-h-[70%] shrink-0 flex-col bg-panel">
      <PaneHeader>
        <PaneTitle>Console</PaneTitle>
        <Button variant="link" size="xs" onClick={onClear} disabled={logs.length === 0}>
          Clear
        </Button>
        <Hint label="Hide console" shortcut="Ctrl+J">
          <Button variant="ghost" size="icon" aria-label="Hide console" onClick={onClose}>
            <X />
          </Button>
        </Hint>
      </PaneHeader>
      <div className="min-h-0 flex-1 overflow-y-auto pb-1.5 font-mono text-xs select-text">
        {logs.length === 0 && (
          <p className="px-3 py-0.5 font-sans text-faint">Nothing logged yet. Press Ctrl+Enter to play.</p>
        )}
        {logs.map((entry) => (
          <div key={entry.id} className={cn("flex gap-2.5 px-3 py-0.5 text-muted-foreground", LOG_COLOR[entry.type])}>
            <time className="shrink-0 text-faint">{entry.time.toLocaleTimeString()}</time>
            <span className="wrap-anywhere whitespace-pre-wrap">{entry.message}</span>
          </div>
        ))}
        <div ref={endRef} />
      </div>
    </section>
  );
}
