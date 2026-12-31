import { baseName, isTauri, type DirEntry } from "../native";

interface SidebarProps {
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

// The file tree of the open folder
export function Sidebar(props: SidebarProps) {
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
              <span className="tree-icon">{open ? "▾" : "▸"}</span>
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
          <span className="tree-icon">♫</span>
          <span className="tree-name">{entry.name}</span>
        </button>
      );
    });
  };

  return (
    <aside className="sidebar">
      <header className="sidebar-header">
        <span className="sidebar-title" title={root ?? undefined}>
          {root ? baseName(root) : "No folder"}
        </span>
        <span className="sidebar-actions">
          <button className="icon-button" title="New pattern" onClick={props.onNewFile}>
            +
          </button>
          {root && (
            <button className="icon-button" title="Refresh" onClick={props.onRefresh}>
              ⟳
            </button>
          )}
        </span>
      </header>
      <div className="sidebar-tree">
        {root ? (
          renderDir(root, 0)
        ) : (
          <div className="sidebar-empty">
            <p>{isTauri ? "Open a folder to see your patterns here." : "Folders need the desktop app."}</p>
            {isTauri && (
              <button className="button" onClick={props.onOpenFolder}>
                Open Folder...
              </button>
            )}
          </div>
        )}
      </div>
      {root && (
        <footer className="sidebar-footer">
          <button className="link-button" onClick={props.onOpenFolder}>
            Open another folder...
          </button>
        </footer>
      )}
    </aside>
  );
}
