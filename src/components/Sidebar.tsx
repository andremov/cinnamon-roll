interface SidebarProps {
  open: boolean;
  onToggle: () => void;
  files: string[];
  currentFile: string | null;
  onLoadPattern: (path: string) => void;
  onNewPattern: () => void;
}

export function Sidebar({
  open,
  onToggle,
  files,
  currentFile,
  onLoadPattern,
  onNewPattern,
}: SidebarProps) {
  return (
    <div className={`sidebar ${open ? "sidebar-open" : "sidebar-closed"}`}>
      <div className="sidebar-header">
        <span className="sidebar-title">PATTERNS</span>
        <button
          className="sidebar-toggle"
          onClick={onToggle}
          title={open ? "Collapse sidebar" : "Expand sidebar"}
        >
          {open ? "◂" : "▸"}
        </button>
      </div>

      {open && (
        <>
          <button className="sidebar-new" onClick={onNewPattern}>
            + New Pattern
          </button>

          <div className="sidebar-list">
            {files.length === 0 && (
              <div className="sidebar-empty">No patterns found</div>
            )}
            {files.map((file) => (
              <button
                key={file}
                className={`sidebar-item ${
                  file === currentFile ? "sidebar-item-active" : ""
                }`}
                onClick={() => onLoadPattern(file)}
                title={file}
              >
                <span className="sidebar-icon">♫</span>
                <span className="sidebar-filename">{file}</span>
              </button>
            ))}
          </div>

          <div className="sidebar-footer">
            <div className="sidebar-shortcut">Ctrl+Enter — Play</div>
            <div className="sidebar-shortcut">Ctrl+. — Stop</div>
            <div className="sidebar-shortcut">Ctrl+S — Save</div>
          </div>
        </>
      )}

      <style>{`
        .sidebar {
          display: flex;
          flex-direction: column;
          height: 100%;
          background: var(--bg-secondary);
          border-right: 1px solid var(--border-subtle);
          overflow: hidden;
          transition: width 0.2s ease;
        }

        .sidebar-open {
          width: var(--sidebar-width);
        }

        .sidebar-closed {
          width: 32px;
        }

        .sidebar-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 10px 10px;
          border-bottom: 1px solid var(--border-subtle);
        }

        .sidebar-title {
          font-family: var(--font-ui);
          font-size: 10px;
          font-weight: 700;
          letter-spacing: 0.12em;
          color: var(--text-muted);
        }

        .sidebar-closed .sidebar-title {
          display: none;
        }

        .sidebar-toggle {
          width: 20px;
          height: 20px;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 10px;
          color: var(--text-muted);
          border-radius: var(--radius-sm);
          transition: all 0.15s ease;
        }

        .sidebar-toggle:hover {
          background: var(--bg-surface);
          color: var(--text-primary);
        }

        .sidebar-new {
          margin: 8px 10px;
          padding: 6px 12px;
          font-family: var(--font-ui);
          font-size: 12px;
          font-weight: 500;
          color: var(--accent);
          border: 1px solid var(--accent-dim);
          border-radius: var(--radius-md);
          text-align: left;
          transition: all 0.15s ease;
        }

        .sidebar-new:hover {
          background: var(--accent-glow);
          border-color: var(--accent);
        }

        .sidebar-list {
          flex: 1;
          overflow-y: auto;
          padding: 4px 0;
        }

        .sidebar-empty {
          padding: 16px;
          font-family: var(--font-code);
          font-size: 11px;
          color: var(--text-muted);
          text-align: center;
        }

        .sidebar-item {
          display: flex;
          align-items: center;
          gap: 6px;
          width: 100%;
          padding: 6px 12px;
          font-family: var(--font-code);
          font-size: 12px;
          color: var(--text-secondary);
          text-align: left;
          transition: all 0.1s ease;
          border-left: 2px solid transparent;
        }

        .sidebar-item:hover {
          background: var(--bg-surface);
          color: var(--text-primary);
        }

        .sidebar-item-active {
          color: var(--accent);
          border-left-color: var(--accent);
          background: var(--accent-glow);
        }

        .sidebar-icon {
          flex-shrink: 0;
          font-size: 11px;
          opacity: 0.5;
        }

        .sidebar-filename {
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        .sidebar-footer {
          padding: 10px 12px;
          border-top: 1px solid var(--border-subtle);
        }

        .sidebar-shortcut {
          font-family: var(--font-code);
          font-size: 10px;
          color: var(--text-muted);
          line-height: 1.8;
        }
      `}</style>
    </div>
  );
}
