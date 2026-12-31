import { ChevronDown, ChevronUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useUpdateState } from "../updates";
import { LOG_COLOR, type LogEntry } from "./Console";

interface StatusBarProps {
  /** The newest console line, shown so the console can stay closed */
  latest: LogEntry | undefined;
  consoleOpen: boolean;
  folder: string | null;
  onToggleConsole: () => void;
  onInstallUpdate: () => void;
}

/** Says when there is a new version. Nothing shows the rest of the time. */
function UpdateNotice({ onInstall }: { onInstall: () => void }) {
  const update = useUpdateState();
  if (update.status === "downloading") {
    return <span className="shrink-0">Downloading update{update.percent !== null && ` ${update.percent}%`}</span>;
  }
  if (update.status !== "available" && update.status !== "ready") return null;
  return (
    <Hint label={`Install version ${update.version} and restart`} side="top">
      <Button variant="ghost" size="xs" className="shrink-0 px-2 text-highlight" onClick={onInstall}>
        {update.status === "ready" ? "Restart to update" : "Update available"}
      </Button>
    </Hint>
  );
}

// The strip along the bottom of the window
export function StatusBar({ latest, consoleOpen, folder, onToggleConsole, onInstallUpdate }: StatusBarProps) {
  const Chevron = consoleOpen ? ChevronDown : ChevronUp;
  return (
    <footer className="flex items-center justify-between gap-4 border-t border-hairline bg-panel pr-2.5 pl-1 text-[11.5px] text-faint afterhours:border-transparent afterhours:bg-transparent">
      <Hint label="Show or hide the console" shortcut="Ctrl+J" side="top">
        <button
          className="flex h-full min-w-0 items-center gap-1.5 px-2 text-muted-foreground hover:bg-accent hover:text-foreground"
          aria-expanded={consoleOpen}
          onClick={onToggleConsole}
        >
          <Chevron className="size-3 shrink-0" />
          <span>Console</span>
          {!consoleOpen && latest && (
            <span className={cn("ml-1.5 truncate font-mono text-[11px] text-faint", LOG_COLOR[latest.type])}>
              {latest.message}
            </span>
          )}
        </button>
      </Hint>
      <div className="flex min-w-0 max-w-1/2 shrink-0 items-center gap-3">
        <UpdateNotice onInstall={onInstallUpdate} />
        {folder && (
          // Right-to-left cuts long paths at the start, where they are least useful
          <span className="truncate font-mono text-[11px] [direction:rtl]" title="The open folder">
            {folder}
          </span>
        )}
      </div>
    </footer>
  );
}
