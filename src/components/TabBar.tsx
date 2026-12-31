import { useEffect, useRef } from "react";
import { isDirty, type OpenDocument } from "../hooks/useWorkspace";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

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
    listRef.current?.querySelector("[data-active]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeId, documents.length]);

  return (
    <div className="flex h-[34px] shrink-0 items-center gap-1 bg-panel pr-1.5 afterhours:pl-1.5">
      <div
        className="flex min-w-0 self-stretch overflow-x-auto [scrollbar-width:none] afterhours:items-center afterhours:gap-1"
        role="tablist"
        aria-label="Open patterns"
        ref={listRef}
      >
        {documents.map((document) => {
          const active = document.id === activeId;
          const dirty = isDirty(document);
          return (
            <div
              key={document.id}
              data-active={active || undefined}
              className={cn(
                "group flex max-w-[220px] shrink-0 items-center border-r border-hairline pr-1.5",
                // Afterhours draws tabs as separate pills
                "afterhours:h-6 afterhours:rounded-full afterhours:border-r-0",
                // The open tab takes the editor's colour, so it reads as part of it
                active
                  ? cn(
                      "bg-[color:var(--background,var(--color-background))] text-foreground shadow-[inset_0_2px_0_var(--color-primary)]",
                      "faceplate:bg-foreground faceplate:text-background faceplate:shadow-none",
                      "tape:shadow-[inset_0_-2px_0_var(--color-primary)]",
                      "afterhours:bg-card afterhours:shadow-none"
                    )
                  : "text-faint hover:text-foreground"
              )}
              onMouseDown={(event) => {
                // Middle click closes, as it does in a browser
                if (event.button === 1) event.preventDefault();
              }}
              onAuxClick={(event) => {
                if (event.button === 1) onClose(document.id);
              }}
            >
              <button
                className="min-w-0 self-stretch truncate pr-1.5 pl-3 font-mono text-xs focus-visible:-outline-offset-2"
                role="tab"
                aria-selected={active}
                title={document.path ?? "Not saved to a file yet"}
                onClick={() => onActivate(document.id)}
              >
                {document.name}
              </button>
              <Hint label={dirty ? "Unsaved changes. Close" : "Close"} shortcut="Ctrl+W">
                {/* The X shows on the open tab and under the pointer. A tab with
                    unsaved changes shows a dot in the same place until then. */}
                <button
                  className={cn(
                    "group/close grid size-[18px] shrink-0 place-items-center rounded-sm text-muted-foreground *:[grid-area:1/1] hover:bg-accent hover:text-foreground",
                    // On Faceplate's black tab
                    active &&
                      "faceplate:text-border faceplate:hover:bg-muted-foreground faceplate:hover:text-background"
                  )}
                  aria-label={`Close ${document.name}`}
                  onClick={() => onClose(document.id)}
                >
                  <span
                    className={cn(
                      "size-[7px] rounded-full bg-warning",
                      active && "faceplate:bg-primary",
                      dirty ? "group-hover:invisible group-focus-visible/close:invisible" : "invisible"
                    )}
                  />
                  <X
                    className={cn(
                      "size-3",
                      !(active && !dirty) && "invisible group-hover:visible group-focus-visible/close:visible"
                    )}
                  />
                </button>
              </Hint>
            </div>
          );
        })}
      </div>
      <Hint label="New pattern" shortcut="Ctrl+N">
        <Button variant="ghost" size="icon" aria-label="New pattern" onClick={onNew}>
          <Plus />
        </Button>
      </Hint>
    </div>
  );
}
