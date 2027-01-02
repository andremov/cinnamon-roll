import { useState, type ReactNode } from "react";
import { Bot, Files, Music2, type LucideIcon } from "lucide-react";
import { Hint } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { PaneHeader } from "./Pane";

export const SIDEBAR_TABS = ["files", "sounds", "assistant"] as const;
export type SidebarTab = (typeof SIDEBAR_TABS)[number];

const TABS: Record<SidebarTab, { name: string; shortcut: string; Icon: LucideIcon }> = {
  files: { name: "Files", shortcut: "Ctrl+Shift+E", Icon: Files },
  sounds: { name: "Sounds", shortcut: "Ctrl+Shift+U", Icon: Music2 },
  assistant: { name: "Assistant", shortcut: "Ctrl+Shift+A", Icon: Bot },
};

interface SidebarProps {
  open: boolean;
  /** The views to choose from */
  tabs: readonly SidebarTab[];
  tab: SidebarTab;
  onTabChange: (tab: SidebarTab) => void;
  /**
   * Renders every view. Each one puts its own buttons in the header by
   * rendering them into `actions` while it is the view on show.
   */
  children: (actions: HTMLElement | null) => ReactNode;
}

// The pane on the right, which switches between the file tree, the
// sounds and, if it is turned on, the assistant. It stays mounted while hidden so the conversation is kept.
export function Sidebar({ open, tabs, tab, onTabChange, children }: SidebarProps) {
  const [actions, setActions] = useState<HTMLElement | null>(null);

  return (
    <aside
      className="flex min-h-0 w-(--sidebar-width) max-w-[60vw] shrink-0 flex-col bg-panel afterhours:overflow-hidden afterhours:rounded-lg afterhours:border afterhours:border-hairline"
      hidden={!open}
    >
      <PaneHeader className="@container border-b border-hairline pl-1.5 afterhours:border-transparent">
        <div
          className="flex flex-1 gap-0.5 self-stretch afterhours:items-center afterhours:gap-1"
          role="tablist"
          aria-label="Sidebar"
        >
          {tabs.map((id) => {
            const { name, shortcut, Icon } = TABS[id];
            return (
              <Hint key={id} label={name} shortcut={shortcut}>
                <button
                  className={cn(
                    // The line under the active tab sits on the header's own border
                    "-mb-px flex items-center gap-1.5 border-b-2 px-2 text-xs font-semibold whitespace-nowrap hover:text-foreground",
                    "afterhours:mb-0 afterhours:h-6 afterhours:rounded-full afterhours:border-b-0 afterhours:px-3",
                    id === tab ? "border-primary text-foreground afterhours:bg-card" : "border-transparent text-faint"
                  )}
                  role="tab"
                  aria-selected={id === tab}
                  onClick={() => onTabChange(id)}
                >
                  {/* In a narrow sidebar only the active tab has room for its name */}
                  {id !== tab && <Icon className="hidden size-3.5 @max-[300px]:block" aria-hidden />}
                  <span className={cn(id !== tab && "@max-[300px]:sr-only")}>{name}</span>
                </button>
              </Hint>
            );
          })}
        </div>
        <div className="flex gap-0.5" ref={setActions} />
      </PaneHeader>
      {children(actions)}
    </aside>
  );
}
