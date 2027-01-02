import { useEffect, useRef, useState, type ElementType } from "react";
import { DropdownMenu, Menubar } from "radix-ui";
import { ChevronRight } from "lucide-react";
import type { ContextMenuEntry, MenuEntry, MenuGroup, Point } from "../hooks/useMenus";

const CONTENT =
  "z-50 max-w-80 min-w-48 rounded-md border bg-popover p-1 text-popover-foreground shadow-[0_8px_24px_var(--color-shade)] select-none animate-in fade-in-0 duration-100";
const ITEM =
  "flex cursor-default items-center gap-6 rounded-sm px-2 py-1 text-[13px] outline-hidden data-highlighted:bg-highlight-surface data-highlighted:text-highlight";

// A menu takes the focus while it is open. This gives it back afterwards and
// only then runs the chosen item, so that Copy still has something to copy.
function useMenuFocus() {
  const openRef = useRef(false);
  const returnToRef = useRef<Element | null>(null);
  const chosenRef = useRef<(() => void) | null>(null);

  return {
    /** Call before the menu opens and after it closes */
    setOpen: (open: boolean) => {
      if (open && !openRef.current) {
        returnToRef.current = document.activeElement;
        chosenRef.current = null;
      }
      openRef.current = open;
      // Stops the top bar dragging the window, so a click there closes the menu
      document.documentElement.toggleAttribute("data-menu-open", open);
    },
    choose: (run: () => void) => {
      chosenRef.current = run;
    },
    onCloseAutoFocus: (event: Event) => {
      event.preventDefault();
      // Moving along the menu bar closes one menu and opens the next
      if (openRef.current) return;
      const chosen = chosenRef.current;
      chosenRef.current = null;
      // A click outside may have put the focus somewhere new, which is left alone
      const lost = !document.activeElement || document.activeElement === document.body;
      if ((chosen || lost) && returnToRef.current instanceof HTMLElement) {
        returnToRef.current.focus({ preventScroll: true });
      }
      chosen?.();
    },
  };
}

interface EntriesProps {
  entries: MenuEntry[];
  Item: ElementType;
  Separator: ElementType;
  onChoose: (run: () => void) => void;
}

function Entries({ entries, Item, Separator, onChoose }: EntriesProps) {
  return entries.map((entry, index) =>
    entry === "separator" ? (
      <Separator key={index} className="-mx-1 my-1 h-px bg-border" />
    ) : (
      <Item key={index} className={ITEM} onSelect={() => onChoose(entry.run)}>
        <span className="flex-1 truncate">{entry.label}</span>
        {entry.shortcut && <kbd className="font-mono text-[11px] opacity-65">{entry.shortcut}</kbd>}
      </Item>
    )
  );
}

/** The main menus, in the top bar */
export function MenuBar({ menus }: { menus: MenuGroup[] }) {
  const [open, setOpen] = useState("");
  const focus = useMenuFocus();
  const change = (next: string) => {
    focus.setOpen(next !== "");
    setOpen(next);
  };
  const changeRef = useRef(change);
  changeRef.current = change;

  useEffect(() => {
    if (!open) return;
    const close = () => changeRef.current("");
    window.addEventListener("blur", close);
    return () => window.removeEventListener("blur", close);
  }, [open]);

  return (
    <Menubar.Root className="flex items-center" aria-label="Main menu" value={open} onValueChange={change}>
      {menus.map((menu) => (
        <Menubar.Menu key={menu.label} value={menu.label}>
          <Menubar.Trigger
            className="h-[30px] rounded-md px-2 text-sm text-muted-foreground hover:bg-accent hover:text-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground"
            // Keeps the focus where it is until the menu opens
            onMouseDown={(event) => event.preventDefault()}
          >
            {menu.label}
          </Menubar.Trigger>
          <Menubar.Portal>
            <Menubar.Content
              className={CONTENT}
              align="start"
              sideOffset={4}
              collisionPadding={6}
              onCloseAutoFocus={focus.onCloseAutoFocus}
            >
              <Entries
                entries={menu.entries}
                Item={Menubar.Item}
                Separator={Menubar.Separator}
                onChoose={focus.choose}
              />
            </Menubar.Content>
          </Menubar.Portal>
        </Menubar.Menu>
      ))}
    </Menubar.Root>
  );
}

/** Entries of the right-click menu, some of which open a menu of their own */
function ContextEntries({ entries, onChoose }: { entries: ContextMenuEntry[]; onChoose: EntriesProps["onChoose"] }) {
  return entries.map((entry, index) =>
    entry !== "separator" && "entries" in entry ? (
      <DropdownMenu.Sub key={index}>
        <DropdownMenu.SubTrigger className={`${ITEM} data-[state=open]:bg-highlight-surface data-[state=open]:text-highlight`}>
          <span className="flex-1 truncate">{entry.label}</span>
          <ChevronRight className="size-3.5 opacity-65" />
        </DropdownMenu.SubTrigger>
        <DropdownMenu.Portal>
          <DropdownMenu.SubContent className={CONTENT} sideOffset={4} collisionPadding={6}>
            <ContextEntries entries={entry.entries} onChoose={onChoose} />
          </DropdownMenu.SubContent>
        </DropdownMenu.Portal>
      </DropdownMenu.Sub>
    ) : (
      <Entries
        key={index}
        entries={[entry]}
        Item={DropdownMenu.Item}
        Separator={DropdownMenu.Separator}
        onChoose={onChoose}
      />
    )
  );
}

/** The right-click menu, for the whole window. `entriesFor` says what is in it for an element, clicked at a point. */
export function ContextMenu({ entriesFor }: { entriesFor: (target: Element, point: Point) => ContextMenuEntry[] }) {
  const [menu, setMenu] = useState({ id: 0, x: 0, y: 0, entries: [] as ContextMenuEntry[] });
  const [open, setOpen] = useState(false);
  const focus = useMenuFocus();
  const change = (next: boolean) => {
    focus.setOpen(next);
    setOpen(next);
  };
  const latest = useRef({ change, entriesFor });
  latest.current = { change, entriesFor };

  useEffect(() => {
    const onContextMenu = (event: MouseEvent) => {
      event.preventDefault();
      const target = event.target as Element;
      if (target.closest('[role="menu"]')) return;
      const entries = latest.current.entriesFor(target, { x: event.clientX, y: event.clientY });
      latest.current.change(entries.length > 0);
      if (entries.length > 0) setMenu(({ id }) => ({ id: id + 1, x: event.clientX, y: event.clientY, entries }));
    };
    const close = () => latest.current.change(false);
    document.addEventListener("contextmenu", onContextMenu);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("contextmenu", onContextMenu);
      window.removeEventListener("blur", close);
    };
  }, []);

  return (
    // A new key for each opening, so the menu is placed afresh
    <DropdownMenu.Root key={menu.id} open={open} onOpenChange={change}>
      <DropdownMenu.Trigger asChild>
        <span aria-hidden className="pointer-events-none fixed size-0" style={{ left: menu.x, top: menu.y }} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className={CONTENT}
          aria-label="Context menu"
          // Beside the pointer, so letting go of the button does not choose the first item
          side="right"
          sideOffset={2}
          align="start"
          collisionPadding={6}
          onCloseAutoFocus={focus.onCloseAutoFocus}
        >
          <ContextEntries entries={menu.entries} onChoose={focus.choose} />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
