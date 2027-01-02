import { useEffect, useMemo, useRef } from "react";
import { Menu, type MenuItemOptions, type PredefinedMenuItemOptions } from "@tauri-apps/api/menu";
import { copy, cut, paste, selectAll, undoInField } from "../lib/clipboard";
import type { PatternAction, PatternActions } from "../lib/patternActions";
import { baseName, closeWindow, isMac, isTauri } from "../native";

export interface MenuActions {
  newFile: () => void;
  openFile: () => void;
  importFiles: () => void;
  openFolder: () => void;
  openPath: (path: string) => void;
  /** Starts typing a new name in the file tree */
  renameFile: (path: string) => void;
  duplicateFile: (path: string) => void;
  deleteFile: (path: string) => void;
  refresh: () => void;
  save: () => void;
  saveAs: () => void;
  /** Undo and redo in the code editor */
  undo: () => void;
  redo: () => void;
  play: () => void;
  stop: () => void;
  toggleRecording: () => void;
  toggleSidebar: () => void;
  togglePanel: () => void;
  toggleSheetMusic: () => void;
  toggleFiles: () => void;
  toggleSounds: () => void;
  toggleAgent: () => void;
  closeTab: () => void;
  askAboutSelection: () => void;
  /** What can be added to the code at a point in the window */
  patternActionsAt: (point: Point) => PatternActions;
  applyPatternAction: (action: PatternAction) => void;
  openSettings: () => void;
}

/** The actions that are about one file in the tree */
type FileAction = "openPath" | "renameFile" | "duplicateFile" | "deleteFile";
type PatternMenuAction = "patternActionsAt" | "applyPatternAction";

export interface Point {
  x: number;
  y: number;
}

export interface MenuItem {
  label: string;
  /** Written as "Ctrl+Shift+O". Shown only: the window binds the keys. */
  shortcut?: string;
  run: () => void;
  /** The system's own version of this item, for the macOS menu bar */
  system?: "Cut" | "Copy" | "Paste" | "SelectAll";
  /** Set where the window handles the keys even when there is a system menu bar */
  boundByWindow?: boolean;
}
export type MenuEntry = MenuItem | "separator";

/** A menu inside a right-click menu */
export interface Submenu {
  label: string;
  entries: MenuEntry[];
}
export type ContextMenuEntry = MenuEntry | Submenu;

export interface MenuGroup {
  label: string;
  entries: MenuEntry[];
}

/** macOS keeps its menus at the top of the screen. Elsewhere the top bar draws them. */
export const systemMenuBar = isTauri && isMac;

const CLIPBOARD: MenuItem[] = [
  { label: "Cut", shortcut: "Ctrl+X", run: cut, system: "Cut" },
  { label: "Copy", shortcut: "Ctrl+C", run: copy, system: "Copy" },
  { label: "Paste", shortcut: "Ctrl+V", run: paste, system: "Paste" },
  { label: "Select All", shortcut: "Ctrl+A", run: selectAll, system: "SelectAll" },
];

function toSystemItem(entry: MenuEntry): MenuItemOptions | PredefinedMenuItemOptions {
  if (entry === "separator") return { item: "Separator" };
  if (entry.system) return { item: entry.system };
  return {
    text: entry.label,
    // A second binding for the same keys would run the action twice
    accelerator: entry.boundByWindow ? undefined : entry.shortcut?.replace("Ctrl", "CmdOrCtrl"),
    action: () => entry.run(),
  };
}

// What is in the main menus and the right-click menus. components/Menus.tsx
// draws them, except for the main menus on macOS, which are installed here.
export function useMenus(actions: MenuActions, { assistant }: { assistant: boolean }) {
  const actionsRef = useRef(actions);
  actionsRef.current = actions;

  const menus = useMemo(() => {
    const run = (name: Exclude<keyof MenuActions, FileAction | PatternMenuAction>) => () => actionsRef.current[name]();

    const play: MenuItem = { label: "Play", shortcut: "Ctrl+Enter", run: run("play"), boundByWindow: true };
    const stop: MenuItem = { label: "Stop", shortcut: "Ctrl+.", run: run("stop"), boundByWindow: true };
    const newPattern: MenuItem = { label: "New Pattern", shortcut: "Ctrl+N", run: run("newFile") };
    const openFolder: MenuItem = { label: "Open Folder...", shortcut: "Ctrl+Shift+O", run: run("openFolder") };
    // The editor binds these keys itself, and text fields have their own undo
    const history: MenuItem[] = [
      {
        label: "Undo",
        shortcut: "Ctrl+Z",
        run: () => undoInField("undo") || actionsRef.current.undo(),
        boundByWindow: true,
      },
      {
        label: "Redo",
        shortcut: "Ctrl+Shift+Z",
        run: () => undoInField("redo") || actionsRef.current.redo(),
        boundByWindow: true,
      },
    ];
    const ask: MenuEntry[] = assistant
      ? ["separator", { label: "Ask Assistant About Selection", shortcut: "Ctrl+L", run: run("askAboutSelection") }]
      : [];

    const main: MenuGroup[] = [
      {
        label: "File",
        entries: [
          newPattern,
          { label: "Open File...", shortcut: "Ctrl+O", run: run("openFile") },
          openFolder,
          { label: "Import MIDI or Sheet Music...", run: run("importFiles") },
          { label: "Close Tab", shortcut: "Ctrl+W", run: run("closeTab") },
          "separator",
          { label: "Save", shortcut: "Ctrl+S", run: run("save"), boundByWindow: true },
          { label: "Save As...", shortcut: "Ctrl+Shift+S", run: run("saveAs") },
          "separator",
          { label: "Settings...", shortcut: "Ctrl+,", run: run("openSettings") },
          // The system's own Quit item exits without asking about unsaved edits
          ...(isTauri
            ? (["separator", { label: "Quit", shortcut: "Ctrl+Q", run: closeWindow }] satisfies MenuEntry[])
            : []),
        ],
      },
      { label: "Edit", entries: [...history, "separator", ...CLIPBOARD, ...ask] },
      {
        label: "Playback",
        entries: [
          play,
          stop,
          "separator",
          { label: "Start / Stop Recording", shortcut: "Ctrl+Shift+R", run: run("toggleRecording") },
        ],
      },
      {
        label: "View",
        entries: [
          { label: "Show or Hide Sidebar", shortcut: "Ctrl+B", run: run("toggleSidebar") },
          { label: "Files", shortcut: "Ctrl+Shift+E", run: run("toggleFiles") },
          { label: "Sounds", shortcut: "Ctrl+Shift+U", run: run("toggleSounds") },
          ...(assistant ? [{ label: "Assistant", shortcut: "Ctrl+Shift+A", run: run("toggleAgent") }] : []),
          "separator",
          { label: "Show or Hide Console", shortcut: "Ctrl+J", run: run("togglePanel") },
          { label: "Show or Hide Sheet Music", shortcut: "Ctrl+Shift+M", run: run("toggleSheetMusic") },
        ],
      },
    ];

    const patternMenu = (point: Point): ContextMenuEntry[] => {
      const { visuals, effects, slider } = actionsRef.current.patternActionsAt(point);
      const toItem = (action: PatternAction): MenuItem => ({
        label: action.label,
        run: () => actionsRef.current.applyPatternAction(action),
      });
      const entries: ContextMenuEntry[] = [
        ...(slider ? [toItem(slider)] : []),
        ...(effects.length ? [{ label: "Add Effect", entries: effects.map(toItem) }] : []),
        ...(visuals.length ? [{ label: "Add Visual", entries: visuals.map(toItem) }] : []),
      ];
      return entries.length ? [...entries, "separator"] : [];
    };

    /** The right-click menu for an element, clicked at a point. Empty if there is nothing to do there. */
    const contextMenu = (target: Element, point: Point): ContextMenuEntry[] => {
      if (target.closest('[data-pane="editor"]')) {
        return [...patternMenu(point), ...CLIPBOARD, ...ask, "separator", play, stop];
      }
      // Before the file tree, where a name can be typed
      if (target.closest("textarea, input")) return CLIPBOARD;
      if (target.closest('[data-pane="files"]')) {
        const path = target.closest("[data-file-path]")?.getAttribute("data-file-path");
        const file: MenuEntry[] = path
          ? [
              { label: `Open ${baseName(path)}`, run: () => actionsRef.current.openPath(path) },
              { label: "Rename", shortcut: "F2", run: () => actionsRef.current.renameFile(path) },
              { label: "Duplicate", run: () => actionsRef.current.duplicateFile(path) },
              { label: "Delete", shortcut: "Del", run: () => actionsRef.current.deleteFile(path) },
              "separator",
            ]
          : [];
        return [...file, newPattern, openFolder, { label: "Refresh", run: run("refresh") }];
      }
      return getSelection()?.isCollapsed === false ? CLIPBOARD.filter((item) => item.system === "Copy") : [];
    };

    return { main, contextMenu };
  }, [assistant]);

  useEffect(() => {
    if (!systemMenuBar) return;
    Menu.new({
      items: menus.main.map((group) => ({ text: group.label, items: group.entries.map(toSystemItem) })),
    })
      .then((menu) => menu.setAsAppMenu())
      .catch((err) => console.error("Failed to create app menu:", err));
  }, [menus]);

  return menus;
}
