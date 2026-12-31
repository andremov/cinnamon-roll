import { useEffect, useRef, useState } from "react";
import { LogicalPosition } from "@tauri-apps/api/dpi";
import { Menu, type MenuItemOptions, type PredefinedMenuItemOptions } from "@tauri-apps/api/menu";
import { baseName, closeWindow, isTauri, isWindows } from "../native";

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
  toggleFiles: () => void;
  toggleAgent: () => void;
  closeTab: () => void;
  askAboutSelection: () => void;
  openSettings: () => void;
}

type Item = MenuItemOptions | PredefinedMenuItemOptions;
type SimpleAction = keyof Omit<MenuActions, "openPath">;

const SEPARATOR: Item = { item: "Separator" };
const CLIPBOARD: Item[] = [{ item: "Cut" }, { item: "Copy" }, { item: "Paste" }, { item: "SelectAll" }];

/**
 * True where the menus have no menu bar to live in. On Windows the top bar
 * takes the place of the title bar and the menu bar under it, so the menus
 * open from a button and their shortcuts are bound by the window itself.
 */
export const menuInTopBar = isTauri && isWindows;

// Installs the main menu and the right-click menus. Menus are native, so
// they only exist inside the Tauri window. Returns a function that opens the
// main menu at a point in the window, where it is not a menu bar.
// Save, Play and Stop have no accelerator here because the window already
// handles Ctrl+S, Ctrl+Enter and Ctrl+. itself; a second binding would run
// them twice.
export function useMenus(actions: MenuActions) {
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const [mainMenu, setMainMenu] = useState<Menu | null>(null);

  useEffect(() => {
    if (!isTauri) return;
    const run = (name: SimpleAction) => () => actionsRef.current[name]();

    const playback: Item[] = [
      { id: "play", text: "Play", action: run("play") },
      { id: "stop", text: "Stop", action: run("stop") },
    ];

    const askAboutSelection: Item = {
      id: "ask-about-selection",
      text: "Ask Assistant About Selection",
      accelerator: "CmdOrCtrl+L",
      action: run("askAboutSelection"),
    };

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
            { id: "close-tab", text: "Close Tab", accelerator: "CmdOrCtrl+W", action: run("closeTab") },
            SEPARATOR,
            { id: "save", text: "Save", action: run("save") },
            { id: "save-as", text: "Save As...", accelerator: "CmdOrCtrl+Shift+S", action: run("saveAs") },
            SEPARATOR,
            { id: "settings", text: "Settings...", accelerator: "CmdOrCtrl+,", action: run("openSettings") },
            SEPARATOR,
            // The system's own Quit item exits without asking about unsaved edits
            { id: "quit", text: "Quit", accelerator: "CmdOrCtrl+Q", action: () => closeWindow() },
          ],
        },
        { text: "Edit", items: [...CLIPBOARD, SEPARATOR, askAboutSelection] },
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
            {
              id: "toggle-sidebar",
              text: "Show or Hide Sidebar",
              accelerator: "CmdOrCtrl+B",
              action: run("toggleSidebar"),
            },
            { id: "toggle-files", text: "Files", accelerator: "CmdOrCtrl+Shift+E", action: run("toggleFiles") },
            { id: "toggle-agent", text: "Assistant", accelerator: "CmdOrCtrl+Shift+A", action: run("toggleAgent") },
            SEPARATOR,
            { id: "toggle-panel", text: "Show or Hide Console", accelerator: "CmdOrCtrl+J", action: run("togglePanel") },
          ],
        },
      ],
    })
      .then(async (menu) => {
        if (menuInTopBar) setMainMenu(menu);
        else await menu.setAsAppMenu();
      })
      .catch((err) => console.error("Failed to create app menu:", err));

    const onContextMenu = (event: MouseEvent) => {
      event.preventDefault();
      const target = event.target as Element;
      let items: Item[];

      if (target.closest('[data-pane="editor"]')) {
        // No accelerator here: a second one for the same keys would run the action twice
        const ask: Item = { ...askAboutSelection, id: "ctx-ask-about-selection", accelerator: undefined };
        items = [...CLIPBOARD, SEPARATOR, ask, SEPARATOR, ...playback];
      } else if (target.closest('[data-pane="files"]')) {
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

  if (!mainMenu) return undefined;
  return (x: number, y: number) => {
    mainMenu.popup(new LogicalPosition(x, y)).catch((err) => console.error("Failed to show the menu:", err));
  };
}
