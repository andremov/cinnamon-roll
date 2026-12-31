import { useEffect, useRef } from "react";
import { isDirty, type OpenDocument } from "../hooks/useWorkspace";
import { Icon } from "./Icon";

interface TabBarProps {
  documents: OpenDocument[];
  activeId: string;
  onActivate: (id: string) => void;
  onClose: (id: string) => void;
  onNew: () => void;
}

// One tab for each open pattern, above the editor
export function TabBar({ documents, activeId, onActivate, onClose, onNew }: TabBarProps) {
  const listRef = useRef<HTMLDivElement>(null);

  // Keep the active tab in view when there are more tabs than fit
  useEffect(() => {
    listRef.current?.querySelector(".tab.is-active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeId, documents.length]);

  return (
    <div className="tabbar">
      <div className="tabs" role="tablist" aria-label="Open patterns" ref={listRef}>
        {documents.map((document) => {
          const active = document.id === activeId;
          const dirty = isDirty(document);
          return (
            <div
              key={document.id}
              className={`tab ${active ? "is-active" : ""} ${dirty ? "is-dirty" : ""}`}
              title={document.path ?? "Not saved to a file yet"}
              onMouseDown={(event) => {
                // Middle click closes, as it does in a browser
                if (event.button === 1) event.preventDefault();
              }}
              onAuxClick={(event) => {
                if (event.button === 1) onClose(document.id);
              }}
            >
              <button className="tab-name" role="tab" aria-selected={active} onClick={() => onActivate(document.id)}>
                {document.name}
              </button>
              <button
                className="tab-close"
                title={dirty ? "Unsaved changes. Close (Ctrl+W)" : "Close (Ctrl+W)"}
                aria-label={`Close ${document.name}`}
                onClick={() => onClose(document.id)}
              >
                <span className="tab-dirty" />
                <Icon name="close" size={12} />
              </button>
            </div>
          );
        })}
      </div>
      <button className="icon-button" title="New pattern (Ctrl+N)" aria-label="New pattern" onClick={onNew}>
        <Icon name="plus" />
      </button>
    </div>
  );
}
