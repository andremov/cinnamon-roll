import { useEffect, useRef } from "react";
import { Menu, type MenuItemOptions, type PredefinedMenuItemOptions } from "@tauri-apps/api/menu";

export interface MenuActions {
  newPattern: () => void;
  openFile: () => void;
  openPattern: (file: string) => void;
  refreshPatterns: () => void;
  save: () => void;
  saveAs: () => void;
  play: () => void;
  stop: () => void;
  toggleSidebar: () => void;
}

type Item = MenuItemOptions | PredefinedMenuItemOptions;

const SEPARATOR: Item = { item: "Separator" };
const CLIPBOARD: Item[] = [
  { item: "Cut" },
  { item: "Copy" },
  { item: "Paste" },
  { item: "SelectAll" },
];

// Menus are native, so they only exist inside the Tauri window
const inTauri = () => "__TAURI_INTERNALS__" in window;

// Installs the top menu bar and the right-click menus.
// Save, Play and Stop have no accelerator here because the editor already
// handles Ctrl+S, Ctrl+Enter and Ctrl+. itself; a second binding would run
// them twice.
export function useMenus(actions: MenuActions) {
  const actionsRef = useRef(actions);
  actionsRef.current = actions;

  useEffect(() => {
    if (!inTauri()) return;
    const run = (name: keyof Omit<MenuActions, "openPattern">) => () => actionsRef.current[name]();

    const playback: Item[] = [
      { id: "play", text: "Play", action: run("play") },
      { id: "stop", text: "Stop", action: run("stop") },
    ];

    Menu.new({
      items: [
        {
          text: "File",
          items: [
            { id: "new", text: "New Pattern", accelerator: "CmdOrCtrl+N", action: run("newPattern") },
            { id: "open", text: "Open...", accelerator: "CmdOrCtrl+O", action: run("openFile") },
            SEPARATOR,
            { id: "save", text: "Save", action: run("save") },
            { id: "save-as", text: "Save As...", accelerator: "CmdOrCtrl+Shift+S", action: run("saveAs") },
            SEPARATOR,
            { item: "Quit" },
          ],
        },
        { text: "Edit", items: CLIPBOARD },
        { text: "Playback", items: playback },
        {
          text: "View",
          items: [
            {
              id: "toggle-sidebar",
              text: "Toggle Sidebar",
              accelerator: "CmdOrCtrl+B",
              action: run("toggleSidebar"),
            },
          ],
        },
      ],
    })
      .then((menu) => menu.setAsAppMenu())
      .catch((err) => console.error("Failed to create app menu:", err));

    const onContextMenu = (event: MouseEvent) => {
      event.preventDefault();
      const target = event.target as Element;
      let items: Item[];

      if (target.closest(".editor-pane")) {
        items = [...CLIPBOARD, SEPARATOR, ...playback];
      } else if (target.closest(".sidebar")) {
        const file = target.closest(".sidebar-item")?.querySelector(".sidebar-filename")?.textContent;
        items = [
          ...(file
            ? [
                { id: "open-pattern", text: `Open ${file}`, action: () => actionsRef.current.openPattern(file) },
                SEPARATOR,
              ]
            : []),
          { id: "ctx-new", text: "New Pattern", action: run("newPattern") },
          { id: "ctx-open", text: "Open File...", action: run("openFile") },
          { id: "ctx-refresh", text: "Refresh List", action: run("refreshPatterns") },
        ];
      } else {
        items = [{ item: "Copy" }];
      }

      Menu.new({ items })
        .then((menu) => menu.popup())
        .catch((err) => console.error("Failed to show context menu:", err));
    };

    document.addEventListener("contextmenu", onContextMenu);
    return () => document.removeEventListener("contextmenu", onContextMenu);
  }, []);
}
