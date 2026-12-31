import { createPortal } from "react-dom";
import { baseName, isTauri, type DirEntry } from "../native";
import { ChevronDown, ChevronRight, FolderOpen, Music, Plus, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

interface FileTreeProps {
  /** Whether this is the sidebar view on show */
  active: boolean;
  /** Where in the sidebar header this view puts its buttons */
  actions: HTMLElement | null;
  root: string | null;
  entries: Record<string, DirEntry[]>;
  expanded: Set<string>;
  currentPath: string | null;
  onOpenFolder: () => void;
  onNewFile: () => void;
  onRefresh: () => void;
  onToggleDir: (path: string) => void;
  onOpenPath: (path: string) => void;
}

const ROW = "flex w-full items-center gap-1.5 py-1 pr-2 text-left font-mono text-xs focus-visible:-outline-offset-2";
const ROW_IDLE = "text-muted-foreground hover:bg-accent hover:text-foreground [&_svg]:text-faint";
const NOTE = "px-3 py-1 text-xs text-faint";

// The file tree of the open folder, shown in the sidebar
export function FileTree(props: FileTreeProps) {
  const { root, entries } = props;

  const renderDir = (path: string, depth: number) => {
    const list = entries[path];
    if (!list) return <div className={NOTE} style={{ paddingLeft: 12 + depth * 14 }}>Loading...</div>;
    if (list.length === 0 && depth === 0) return <div className={NOTE}>No patterns in this folder yet</div>;
    return list.map((entry) => {
      const indent = { paddingLeft: 12 + depth * 14 };
      if (entry.is_dir) {
        const open = props.expanded.has(entry.path);
        const Chevron = open ? ChevronDown : ChevronRight;
        return (
          <div key={entry.path}>
            <button className={cn(ROW, ROW_IDLE)} style={indent} onClick={() => props.onToggleDir(entry.path)}>
              <Chevron className="size-3 shrink-0" />
              <span className="truncate">{entry.name}</span>
            </button>
            {open && renderDir(entry.path, depth + 1)}
          </div>
        );
      }
      return (
        <button
          key={entry.path}
          className={cn(ROW, entry.path === props.currentPath ? "bg-highlight-surface text-highlight" : ROW_IDLE)}
          style={indent}
          data-file-path={entry.path}
          title={entry.path}
          onClick={() => props.onOpenPath(entry.path)}
        >
          <Music className="size-3 shrink-0" />
          <span className="truncate">{entry.name}</span>
        </button>
      );
    });
  };

  return (
    <div data-pane="files" className="flex min-h-0 flex-1 flex-col" hidden={!props.active}>
      {props.active &&
        props.actions &&
        createPortal(
          <>
            <Hint label="New pattern" shortcut="Ctrl+N">
              <Button variant="ghost" size="icon" aria-label="New pattern" onClick={props.onNewFile}>
                <Plus />
              </Button>
            </Hint>
            {root && (
              <>
                <Hint label="Refresh">
                  <Button variant="ghost" size="icon" aria-label="Refresh" onClick={props.onRefresh}>
                    <RefreshCw className="size-3.5" />
                  </Button>
                </Hint>
                <Hint label="Open another folder" shortcut="Ctrl+Shift+O">
                  <Button variant="ghost" size="icon" aria-label="Open another folder" onClick={props.onOpenFolder}>
                    <FolderOpen />
                  </Button>
                </Hint>
              </>
            )}
          </>,
          props.actions
        )}
      {root && (
        <div className="shrink-0 truncate px-3 pt-2.5 pb-1 text-xs font-semibold text-muted-foreground" title={root}>
          {baseName(root)}
        </div>
      )}
      <div className="flex-1 overflow-y-auto pt-1 pb-2">
        {root ? (
          renderDir(root, 0)
        ) : (
          <div className="flex flex-col items-start gap-3 px-3 py-2 text-xs leading-normal text-muted-foreground">
            <p>{isTauri ? "Open a folder to see your patterns here." : "Folders need the desktop app."}</p>
            {isTauri && <Button onClick={props.onOpenFolder}>Open Folder...</Button>}
          </div>
        )}
      </div>
    </div>
  );
}
