import { renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { useMenus, type MenuActions, type MenuEntry } from "./useMenus";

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
