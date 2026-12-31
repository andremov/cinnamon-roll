import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { PaneHeader } from "./Pane";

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
    <aside
      className="flex min-h-0 w-(--sidebar-width) max-w-[60vw] shrink-0 flex-col bg-panel afterhours:overflow-hidden afterhours:rounded-lg afterhours:border afterhours:border-hairline"
      hidden={!open}
    >
      <PaneHeader className="border-b border-hairline pl-1.5 afterhours:border-transparent">
        <div
          className="flex flex-1 gap-0.5 self-stretch afterhours:items-center afterhours:gap-1"
          role="tablist"
          aria-label="Sidebar"
        >
          {SIDEBAR_TABS.map((name) => (
            <button
              key={name}
              className={cn(
                // The line under the active tab sits on the header's own border
                "-mb-px border-b-2 px-2 text-xs font-semibold hover:text-foreground",
                "afterhours:mb-0 afterhours:h-6 afterhours:rounded-full afterhours:border-b-0 afterhours:px-3",
                name === tab ? "border-primary text-foreground afterhours:bg-card" : "border-transparent text-faint"
              )}
              role="tab"
              aria-selected={name === tab}
              onClick={() => onTabChange(name)}
            >
              {TAB_NAMES[name]}
            </button>
          ))}
        </div>
        <div className="flex gap-0.5" ref={setActions} />
      </PaneHeader>
      {children(actions)}
    </aside>
  );
}
