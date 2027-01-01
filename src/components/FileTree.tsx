import { useEffect, useRef, useState } from "react";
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
  /** The file whose name is being typed, or null */
  renaming: string | null;
  onRenamingChange: (path: string | null) => void;
  /** Returns the file's new path, or null if it kept its name */
  onRename: (path: string, name: string) => Promise<string | null>;
  /** Asks first. Returns whether the file was deleted. */
  onDelete: (path: string) => Promise<boolean>;
}

const ROW = "flex w-full items-center gap-1.5 py-1 pr-2 text-left font-mono text-xs focus-visible:-outline-offset-2";
const ROW_IDLE = "text-muted-foreground hover:bg-accent hover:text-foreground [&_svg]:text-faint";
const NOTE = "px-3 py-1 text-xs text-faint";

interface RenameInputProps {
  name: string;
  /** The new name, or null if it was not changed. `typed` is set if a key ended it, not the focus moving on. */
  onDone: (name: string | null, typed: boolean) => void;
}

/** A file's name in the tree while it is being changed */
function RenameInput({ name, onDone }: RenameInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  // Taking the input away can blur it, which would finish a second time
  const doneRef = useRef(false);

  useEffect(() => {
    const input = inputRef.current!;
    input.focus();
    // The extension mostly stays
    const dot = name.lastIndexOf(".");
    input.setSelectionRange(0, dot > 0 ? dot : name.length);
  }, [name]);

  const finish = (keep: boolean, typed: boolean) => {
    if (doneRef.current) return;
    doneRef.current = true;
    const next = inputRef.current!.value.trim();
    onDone(keep && next && next !== name ? next : null, typed);
  };

  return (
    <input
      ref={inputRef}
      className="-my-px min-w-0 flex-1 rounded-sm border border-input bg-transparent px-1 font-mono text-xs leading-4 text-foreground"
      aria-label={`New name for ${name}`}
      defaultValue={name}
      spellCheck={false}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") finish(true, true);
        else if (event.key === "Escape") finish(false, true);
        else return;
        event.preventDefault();
      }}
      onBlur={(event) => {
        // The window losing the focus also blurs the input, but it gets it back
        if (document.activeElement !== event.target) finish(true, false);
      }}
    />
  );
}

// The file tree of the open folder, shown in the sidebar
export function FileTree(props: FileTreeProps) {
  const { root, entries } = props;
  const listRef = useRef<HTMLDivElement>(null);
  /** A file to put the focus on, after the row that had it went away */
  const [focusNext, setFocusNext] = useState<{ path: string } | null>(null);

  const rows = () => [...(listRef.current?.querySelectorAll<HTMLElement>("[data-file-path]") ?? [])];
  useEffect(() => {
    // Unless something else has taken the focus by now
    if (!focusNext || (document.activeElement && document.activeElement !== document.body)) return;
    rows().find((row) => row.dataset.filePath === focusNext.path)?.focus();
  }, [focusNext]);

  const finishRename = async (path: string, name: string | null, typed: boolean) => {
    props.onRenamingChange(null);
    if (typed) setFocusNext({ path });
    const renamed = name && (await props.onRename(path, name));
    if (renamed && typed) setFocusNext({ path: renamed });
  };

  const remove = async (path: string) => {
    const paths = rows().map((row) => row.dataset.filePath!);
    const index = paths.indexOf(path);
    const neighbour = paths[index + 1] ?? paths[index - 1];
    if ((await props.onDelete(path)) && neighbour) setFocusNext({ path: neighbour });
  };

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
      if (entry.path === props.renaming) {
        return (
          <div key={entry.path} className={cn(ROW, "[&_svg]:text-faint")} style={indent}>
            <Music className="size-3 shrink-0" />
            <RenameInput name={entry.name} onDone={(name, typed) => finishRename(entry.path, name, typed)} />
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
          aria-keyshortcuts="F2 Delete"
          onClick={() => props.onOpenPath(entry.path)}
          onKeyDown={(event) => {
            if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
            if (event.key === "F2") props.onRenamingChange(entry.path);
            else if (event.key === "Delete") remove(entry.path);
            else return;
            event.preventDefault();
          }}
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
      <div ref={listRef} className="flex-1 overflow-y-auto pt-1 pb-2">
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
