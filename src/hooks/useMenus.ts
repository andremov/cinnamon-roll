import { useEffect, useRef } from "react";
import { Menu, type MenuItemOptions, type PredefinedMenuItemOptions } from "@tauri-apps/api/menu";
import { baseName, isTauri } from "../native";

export interface MenuActions {
  newFile: () => void;
  openFile: () => void;
  openFolder: () => void;
  openPath: (path: string) => void;
  refresh: () => void;
  save: () => void;
  saveAs: () => void;
  play: () => void;
  stop: () => void;
  toggleRecording: () => void;
  toggleSidebar: () => void;
  togglePanel: () => void;
  toggleAgent: () => void;
  openSettings: () => void;
}

type Item = MenuItemOptions | PredefinedMenuItemOptions;
type SimpleAction = keyof Omit<MenuActions, "openPath">;

const SEPARATOR: Item = { item: "Separator" };
const CLIPBOARD: Item[] = [{ item: "Cut" }, { item: "Copy" }, { item: "Paste" }, { item: "SelectAll" }];

// Installs the top menu bar and the right-click menus. Menus are native, so
// they only exist inside the Tauri window.
// Save, Play and Stop have no accelerator here because the window already
// handles Ctrl+S, Ctrl+Enter and Ctrl+. itself; a second binding would run
// them twice.
export function useMenus(actions: MenuActions) {
  const actionsRef = useRef(actions);
  actionsRef.current = actions;

  useEffect(() => {
    if (!isTauri) return;
    const run = (name: SimpleAction) => () => actionsRef.current[name]();

    const playback: Item[] = [
      { id: "play", text: "Play", action: run("play") },
      { id: "stop", text: "Stop", action: run("stop") },
    ];

    Menu.new({
      items: [
        {
          text: "File",
          items: [
            { id: "new", text: "New Pattern", accelerator: "CmdOrCtrl+N", action: run("newFile") },
            { id: "open", text: "Open File...", accelerator: "CmdOrCtrl+O", action: run("openFile") },
            {
              id: "open-folder",
              text: "Open Folder...",
              accelerator: "CmdOrCtrl+Shift+O",
              action: run("openFolder"),
            },
            SEPARATOR,
            { id: "save", text: "Save", action: run("save") },
            { id: "save-as", text: "Save As...", accelerator: "CmdOrCtrl+Shift+S", action: run("saveAs") },
            SEPARATOR,
            { id: "settings", text: "Settings...", accelerator: "CmdOrCtrl+,", action: run("openSettings") },
            SEPARATOR,
            { item: "Quit" },
          ],
        },
        { text: "Edit", items: CLIPBOARD },
        {
          text: "Playback",
          items: [
            ...playback,
            SEPARATOR,
            {
              id: "record",
              text: "Start / Stop Recording",
              accelerator: "CmdOrCtrl+Shift+R",
              action: run("toggleRecording"),
            },
          ],
        },
        {
          text: "View",
          items: [
            { id: "toggle-sidebar", text: "Show or Hide Files", accelerator: "CmdOrCtrl+B", action: run("toggleSidebar") },
            { id: "toggle-panel", text: "Show or Hide Console", accelerator: "CmdOrCtrl+J", action: run("togglePanel") },
            {
              id: "toggle-agent",
              text: "Show or Hide Assistant",
              accelerator: "CmdOrCtrl+Shift+A",
              action: run("toggleAgent"),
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

      if (target.closest(".editor")) {
        items = [...CLIPBOARD, SEPARATOR, ...playback];
      } else if (target.closest(".sidebar")) {
        const path = target.closest("[data-file-path]")?.getAttribute("data-file-path");
        items = [
          ...(path
            ? [
                {
                  id: "ctx-open-path",
                  text: `Open ${baseName(path)}`,
                  action: () => actionsRef.current.openPath(path),
                },
                SEPARATOR,
              ]
            : []),
          { id: "ctx-new", text: "New Pattern", action: run("newFile") },
          { id: "ctx-open-folder", text: "Open Folder...", action: run("openFolder") },
          { id: "ctx-refresh", text: "Refresh", action: run("refresh") },
        ];
      } else if (target.closest("textarea, input")) {
        items = CLIPBOARD;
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
