import type { LogEntry } from "./Console";
import { Icon } from "./Icon";

interface StatusBarProps {
  /** The newest console line, shown so the console can stay closed */
  latest: LogEntry | undefined;
  consoleOpen: boolean;
  folder: string | null;
  onToggleConsole: () => void;
}

// The strip along the bottom of the window
export function StatusBar({ latest, consoleOpen, folder, onToggleConsole }: StatusBarProps) {
  return (
    <footer className="statusbar">
      <button
        className="statusbar-console"
        title="Show or hide the console (Ctrl+J)"
        aria-expanded={consoleOpen}
        onClick={onToggleConsole}
      >
        <Icon name={consoleOpen ? "chevron-down" : "chevron-up"} size={12} />
        <span>Console</span>
        {!consoleOpen && latest && (
          <span className={`statusbar-message statusbar-${latest.type}`}>{latest.message}</span>
        )}
      </button>
      {folder && (
        <span className="statusbar-folder" title="The open folder">
          {folder}
        </span>
      )}
    </footer>
  );
}
