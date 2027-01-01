// Runs the workspace the way the app does, with a plain stand-in for the editor
import { act, renderHook } from "@testing-library/react";
import { useWorkspace } from "../hooks/useWorkspace";
import { ROOT } from "./fakeDisk";

export const BLANK = "// blank";

/** An editor that keeps code and an undo history for each tab, and reports edits to the one on show */
export function fakeEditor() {
  const tabs = new Map<string, { code: string; past: string[] }>();
  const editor = {
    shown: "",
    onEdit: (_code: string) => {},
    change(id: string, code: string) {
      const tab = tabs.get(id);
      if (!tab) return;
      tab.past.push(tab.code);
      tab.code = code;
      if (id === editor.shown) editor.onEdit(code);
    },
    type: (code: string) => editor.change(editor.shown, code),
    undo() {
      const tab = tabs.get(editor.shown)!;
      tab.code = tab.past.pop() ?? tab.code;
      editor.onEdit(tab.code);
    },
    show(id: string, code: string) {
      editor.shown = id;
      // Like the real one, which starts over if the code is not what it had
      if (tabs.get(id)?.code !== code) tabs.set(id, { code, past: [] });
    },
    close: (id: string) => void tabs.delete(id),
    code: () => tabs.get(editor.shown)?.code,
  };
  return editor;
}

/** The options of the workspace, connected to an editor, and what it logs */
export function workspaceOptions(editor: ReturnType<typeof fakeEditor>) {
  const logs: string[] = [];
  return {
    logs,
    options: {
      blankCode: BLANK,
      showDocument: editor.show,
      reloadDocument: editor.change,
      closeDocument: editor.close,
      log: (message: string) => void logs.push(message),
    },
  };
}

/** Lets everything that is waiting on the disk finish */
export const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));

export async function startWorkspace() {
  const editor = fakeEditor();
  const { logs, options } = workspaceOptions(editor);
  const { result, unmount } = renderHook(() => useWorkspace(options));
  editor.onEdit = (code) => result.current.edit(code);
  const first = result.current.activeDocument;
  editor.show(first.id, first.code);
  await settle();
  return {
    editor,
    logs,
    unmount,
    /** The workspace as of the last render */
    get now() {
      return result.current;
    },
    names: () => result.current.documents.map(({ name }) => name),
    open: (name: string) => act(() => result.current.openPath(`${ROOT}\\${name}`)),
    type: (code: string) => act(() => editor.type(code)),
    focus: async () => {
      act(() => void window.dispatchEvent(new Event("focus")));
      await settle();
    },
  };
}
