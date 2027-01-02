// Mounts the editor with the real Strudel packages. An upgrade that changes what
// the editor relies on should fail here, since Strudel has no types to check.
import "../test/webAudio";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { codemirrorSettings } from "@strudel/codemirror";
import { createRef } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { Editor, type EditorHandle } from "./Editor";

const props = {
  onCodeChange: vi.fn(),
  onHistoryChange: vi.fn(),
  onPlayingChange: vi.fn(),
  onPlayedCodeChange: vi.fn(),
  onEvalError: vi.fn(),
  onAskAboutSelection: vi.fn(),
};

const FIRST = 's("sawtooth sine")';

function mount(code = FIRST) {
  const ref = createRef<EditorHandle>();
  const { container } = render(<Editor ref={ref} initialDocument={{ id: "first", code }} {...props} />);
  const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;
  return { editor: ref.current!, view, container };
}
const play = (editor: EditorHandle, code: string, id: string | null = "first") => act(() => editor.play(code, id));

beforeEach(() => {
  Object.values(props).forEach((mock) => mock.mockReset());
  // No sample pack has any sounds, and the synths are enough here
  vi.stubGlobal("fetch", async () => new Response("{}"));
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

it("starts on the document it is given, and reports edits", () => {
  const { editor, view } = mount();
  expect(editor.getCode()).toBe(FIRST);
  view.dispatch({ changes: { from: 0, insert: "// " } });
  expect(editor.getCode()).toBe(`// ${FIRST}`);
  expect(props.onCodeChange).toHaveBeenLastCalledWith(`// ${FIRST}`);
  editor.setCode("first", "silence");
  expect(editor.getCode()).toBe("silence");
});

it("keeps the undo history and cursor of each document", () => {
  const { editor, view } = mount();
  view.dispatch({ changes: { from: 0, insert: "// " }, selection: { anchor: 2 }, userEvent: "input" });
  editor.showDocument("second", "silence");
  expect(editor.getCode()).toBe("silence");
  // There is nothing to undo in a document that was just opened
  undo(view);
  expect(editor.getCode()).toBe("silence");

  editor.showDocument("first", `// ${FIRST}`);
  expect(view.state.selection.main.head).toBe(2);
  undo(view);
  expect(editor.getCode()).toBe(FIRST);
});

it("types a tab with Tab and takes indentation off with Shift+Tab, in every document", () => {
  const { editor, view } = mount();
  // False when the editor handled the key, so the focus stays where it is
  const tab = (shiftKey = false) => fireEvent.keyDown(view.contentDOM, { key: "Tab", keyCode: 9, shiftKey });
  expect(tab()).toBe(false);
  expect(editor.getCode()).toBe(`\t${FIRST}`);
  expect(tab(true)).toBe(false);
  expect(editor.getCode()).toBe(FIRST);

  editor.showDocument("second", "a\nb");
  view.dispatch({ selection: { anchor: 1 } });
  tab();
  expect(editor.getCode()).toBe("a\t\nb");
  editor.setCode("second", "a\nb");
  view.dispatch({ selection: { anchor: 0, head: 3 } });
  tab();
  expect(editor.getCode()).toBe("  a\n  b");
});

it("undoes and redoes, and says when there is something to", () => {
  const { editor, view } = mount();
  const reported = props.onHistoryChange;
  view.dispatch({ changes: { from: 0, insert: "// " }, userEvent: "input" });
  expect(reported).toHaveBeenLastCalledWith({ canUndo: true, canRedo: false });
  editor.undo();
  expect(editor.getCode()).toBe(FIRST);
  expect(reported).toHaveBeenLastCalledWith({ canUndo: false, canRedo: true });
  editor.redo();
  expect(editor.getCode()).toBe(`// ${FIRST}`);
  expect(reported).toHaveBeenLastCalledWith({ canUndo: true, canRedo: false });

  // It follows the document on show
  editor.showDocument("second", "silence");
  expect(reported).toHaveBeenLastCalledWith({ canUndo: false, canRedo: false });
  editor.showDocument("first", `// ${FIRST}`);
  expect(reported).toHaveBeenLastCalledWith({ canUndo: true, canRedo: false });
});

it("plays good code, and says which code is playing", async () => {
  const { editor } = mount();
  expect(await play(editor, FIRST)).toBeNull();
  expect(props.onPlayedCodeChange).toHaveBeenLastCalledWith(FIRST);
  expect(props.onPlayingChange).toHaveBeenLastCalledWith(true);
  expect(editor.now()).toEqual(expect.any(Number));
  await act(async () => editor.stop());
  expect(props.onPlayingChange).toHaveBeenLastCalledWith(false);
});

it("reports an error, and clears it when the code works again", async () => {
  const { editor } = mount();
  await play(editor, FIRST);
  expect(await play(editor, "s(")).toMatch(/unexpected token/i);
  expect(props.onEvalError).toHaveBeenLastCalledWith({ documentId: "first", message: expect.any(String) });
  expect(props.onPlayedCodeChange).toHaveBeenLastCalledWith(FIRST);
  expect(await play(editor, "missing()", "other")).toContain("missing is not defined");
  expect(props.onEvalError).toHaveBeenLastCalledWith({ documentId: "other", message: expect.any(String) });
  await play(editor, FIRST);
  expect(props.onEvalError).toHaveBeenLastCalledWith(null);
});

it("reads and sets the tempo of the scheduler", async () => {
  const { editor } = mount();
  editor.setCps(0.75);
  expect(editor.getCps()).toBe(0.75);
  await play(editor, `setcps(0.6)\n${FIRST}`);
  expect(editor.getCps()).toBe(0.6);
});

it("shows visuals and sliders only in the document that plays", async () => {
  const code = 's("sine").gain(slider(0.5))._punchcard()';
  const { editor, container } = mount(code);
  const marks = () => [container.querySelectorAll(".cm-slider").length, container.querySelectorAll(".cm-editor canvas").length];
  await play(editor, code);
  expect(marks()).toEqual([1, 1]);
  editor.showDocument("second", "silence");
  expect(marks()).toEqual([0, 0]);
});

it("shows several visuals, each below its own pattern", async () => {
  const code = '$: note("c3")._pianoroll()\n$: s("sine")._scope()\n$: s("saw")._scope()';
  const { editor, container } = mount(code);
  await play(editor, code);
  const shown = [...container.querySelector(".cm-content")!.children].map((element) => element.id || element.textContent);
  expect(shown.filter(Boolean)).toEqual([
    '$: note("c3")._pianoroll()',
    expect.stringContaining("_pianoroll_0"),
    '$: s("sine")._scope()',
    expect.stringContaining("_scope_0"),
    '$: s("saw")._scope()',
    expect.stringContaining("_scope_1"),
  ]);
});

it("shows the marks of a document that was run from elsewhere once it is opened", async () => {
  const { editor, container } = mount("silence");
  const code = 's("sine").gain(slider(0.5))._punchcard()';
  expect(await play(editor, code, "second")).toBeNull();
  expect(editor.getCode()).toBe("silence");
  expect(container.querySelector(".cm-slider")).toBeNull();
  editor.showDocument("second", code);
  expect(container.querySelectorAll(".cm-slider")).toHaveLength(1);
  expect(container.querySelectorAll(".cm-editor canvas")).toHaveLength(1);
});

it("highlights the notes that are playing", async () => {
  const { editor, container } = mount('s("sine")');
  await play(editor, 's("sine")');
  await waitFor(() => {
    const mark = [...container.querySelectorAll<HTMLElement>(".cm-line span[style]")].find((span) =>
      span.style.outline.includes("solid")
    );
    expect(mark?.textContent).toBe("sine");
  });
});

it("applies settings and remembers them", () => {
  const { editor, container } = mount();
  editor.updateSettings({ isLineNumbersDisplayed: false, fontSize: 21 });
  expect(container.querySelector(".cm-lineNumbers")).toBeNull();
  expect(container.querySelector<HTMLElement>(".cm-editor")!.parentElement!.style.fontSize).toBe("21px");
  expect(codemirrorSettings.get()).toMatchObject({ isLineNumbersDisplayed: false, fontSize: 21 });
  editor.updateSettings({ isLineNumbersDisplayed: true });
  expect(container.querySelector(".cm-lineNumbers")).not.toBeNull();
});

it("inserts a sound where the cursor is, as one step to undo", () => {
  const { editor, view } = mount('s("sine ")');
  view.dispatch({ selection: { anchor: 8 } });
  editor.insertSound({ name: "RolandTR808_bd", machine: { bank: "RolandTR808", part: "bd" } }, 1);
  expect(editor.getCode()).toBe('s("sine RolandTR808_bd:1")');
  expect(view.state.selection.main.head).toBe('s("sine RolandTR808_bd:1'.length);
  undo(view);
  expect(editor.getCode()).toBe('s("sine ")');
});
