import { renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useMenus, type ContextMenuEntry, type MenuActions, type MenuItem, type Submenu } from "./useMenus";

const nothing = () => ({ visuals: [], effects: [], slider: null });
const point = { x: 0, y: 0 };
const labels = (entries: ContextMenuEntry[]) => entries.map((entry) => (entry === "separator" ? "-" : entry.label));

it("only mentions the assistant while it is turned on", () => {
  const editor = document.createElement("div");
  editor.dataset.pane = "editor";
  const { result, rerender } = renderHook(({ assistant }) => useMenus({ patternActionsAt: nothing as MenuActions["patternActionsAt"] } as MenuActions, { assistant }), {
    initialProps: { assistant: false },
  });
  const all = () => [
    ...result.current.main.flatMap((group) => labels(group.entries)),
    ...labels(result.current.contextMenu(editor, point)),
  ];
  expect(all().filter((label) => label.includes("Assistant"))).toEqual([]);
  expect(labels(result.current.contextMenu(editor, point))).toEqual(["Cut", "Copy", "Paste", "Select All", "-", "Play", "Stop"]);

  rerender({ assistant: true });
  expect(all().filter((label) => label.includes("Assistant"))).toHaveLength(3);
});

it("undoes in the code editor, unless a text field has the focus", () => {
  const undo = vi.fn();
  const execCommand = vi.fn();
  Object.assign(document, { execCommand });
  const { result } = renderHook(() => useMenus({ undo } as unknown as MenuActions, { assistant: false }));
  const item = result.current.main
    .flatMap((group) => group.entries)
    .find((entry) => entry !== "separator" && entry.label === "Undo") as MenuItem;
  item.run();
  expect(undo).toHaveBeenCalledTimes(1);

  const field = document.body.appendChild(document.createElement("input"));
  field.focus();
  item.run();
  field.remove();
  expect(undo).toHaveBeenCalledTimes(1);
  expect(execCommand).toHaveBeenCalledWith("undo");
});

it("offers what can be added to the pattern that was clicked", () => {
  const editor = document.createElement("div");
  editor.dataset.pane = "editor";
  const reverb = { label: "Reverb", edit: {} };
  const applyPatternAction = vi.fn();
  const patternActionsAt = vi.fn(() => ({ visuals: [], effects: [reverb], slider: null }));
  const actions = { patternActionsAt, applyPatternAction } as unknown as MenuActions;
  const { result } = renderHook(() => useMenus(actions, { assistant: false }));
  const entries = result.current.contextMenu(editor, { x: 3, y: 4 });
  expect(patternActionsAt).toHaveBeenCalledWith({ x: 3, y: 4 });
  expect(labels(entries).slice(0, 3)).toEqual(["Add Effect", "-", "Cut"]);
  ((entries[0] as Submenu).entries[0] as MenuItem).run();
  expect(applyPatternAction).toHaveBeenCalledWith(reverb);
});
