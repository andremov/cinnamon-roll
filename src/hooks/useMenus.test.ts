import { renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useMenus, type MenuActions, type MenuEntry, type MenuItem } from "./useMenus";

const labels = (entries: MenuEntry[]) => entries.map((entry) => (entry === "separator" ? "-" : entry.label));

it("only mentions the assistant while it is turned on", () => {
  const editor = document.createElement("div");
  editor.dataset.pane = "editor";
  const { result, rerender } = renderHook(({ assistant }) => useMenus({} as MenuActions, { assistant }), {
    initialProps: { assistant: false },
  });
  const all = () => [
    ...result.current.main.flatMap((group) => labels(group.entries)),
    ...labels(result.current.contextMenu(editor)),
  ];
  expect(all().filter((label) => label.includes("Assistant"))).toEqual([]);
  expect(labels(result.current.contextMenu(editor))).toEqual(["Cut", "Copy", "Paste", "Select All", "-", "Play", "Stop"]);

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
