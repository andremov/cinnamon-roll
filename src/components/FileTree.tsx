import { createPortal } from "react-dom";
import { baseName, isTauri, type DirEntry } from "../native";
import { Icon } from "./Icon";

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

// The file tree of the open folder, shown in the sidebar
export function FileTree(props: FileTreeProps) {
  const { root, entries } = props;

  const renderDir = (path: string, depth: number) => {
    const list = entries[path];
    if (!list) return <div className="tree-note" style={{ paddingLeft: 12 + depth * 14 }}>Loading...</div>;
    if (list.length === 0 && depth === 0) return <div className="tree-note">No patterns in this folder yet</div>;
    return list.map((entry) => {
      const indent = { paddingLeft: 12 + depth * 14 };
      if (entry.is_dir) {
        const open = props.expanded.has(entry.path);
        return (
          <div key={entry.path}>
            <button className="tree-row" style={indent} onClick={() => props.onToggleDir(entry.path)}>
              <span className="tree-icon">
                <Icon name={open ? "chevron-down" : "chevron-right"} size={12} />
              </span>
              <span className="tree-name">{entry.name}</span>
            </button>
            {open && renderDir(entry.path, depth + 1)}
          </div>
        );
      }
      return (
        <button
          key={entry.path}
          className={`tree-row tree-file ${entry.path === props.currentPath ? "tree-current" : ""}`}
          style={indent}
          data-file-path={entry.path}
          title={entry.path}
          onClick={() => props.onOpenPath(entry.path)}
        >
          <span className="tree-icon">
            <Icon name="pattern" size={12} />
          </span>
          <span className="tree-name">{entry.name}</span>
        </button>
      );
    });
  };

  return (
    <div className="files" hidden={!props.active}>
      {props.active &&
        props.actions &&
        createPortal(
          <>
            <button
              className="icon-button"
              title="New pattern (Ctrl+N)"
              aria-label="New pattern"
              onClick={props.onNewFile}
            >
              <Icon name="plus" />
            </button>
            {root && (
              <>
                <button className="icon-button" title="Refresh" aria-label="Refresh" onClick={props.onRefresh}>
                  <Icon name="refresh" />
                </button>
                <button
                  className="icon-button"
                  title="Open another folder (Ctrl+Shift+O)"
                  aria-label="Open another folder"
                  onClick={props.onOpenFolder}
                >
                  <Icon name="folder" />
                </button>
              </>
            )}
          </>,
          props.actions
        )}
      {root && (
        <div className="files-folder" title={root}>
          {baseName(root)}
        </div>
      )}
      <div className="files-tree">
        {root ? (
          renderDir(root, 0)
        ) : (
          <div className="files-empty">
            <p>{isTauri ? "Open a folder to see your patterns here." : "Folders need the desktop app."}</p>
            {isTauri && (
              <button className="button" onClick={props.onOpenFolder}>
                Open Folder...
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
