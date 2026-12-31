import { useState, type ReactNode } from "react";

export const SIDEBAR_TABS = ["files", "assistant"] as const;
export type SidebarTab = (typeof SIDEBAR_TABS)[number];

const TAB_NAMES: Record<SidebarTab, string> = { files: "Files", assistant: "Assistant" };

interface SidebarProps {
  open: boolean;
  tab: SidebarTab;
  onTabChange: (tab: SidebarTab) => void;
  /**
   * Renders both views. Each one puts its own buttons in the header by
   * rendering them into `actions` while it is the view on show.
   */
  children: (actions: HTMLElement | null) => ReactNode;
}

// The pane on the right, which switches between the file tree and the
// assistant. It stays mounted while hidden so the conversation is kept.
export function Sidebar({ open, tab, onTabChange, children }: SidebarProps) {
  const [actions, setActions] = useState<HTMLElement | null>(null);

  return (
    <aside className="sidebar" hidden={!open}>
      <header className="pane-header sidebar-header">
        <div className="sidebar-tabs" role="tablist" aria-label="Sidebar">
          {SIDEBAR_TABS.map((name) => (
            <button
              key={name}
              className={`sidebar-tab ${name === tab ? "is-active" : ""}`}
              role="tab"
              aria-selected={name === tab}
              onClick={() => onTabChange(name)}
            >
              {TAB_NAMES[name]}
            </button>
          ))}
        </div>
        <div className="sidebar-actions" ref={setActions} />
      </header>
      {children(actions)}
    </aside>
  );
}
