import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import { FileTree } from "./FileTree";

const ROOT = "C:\\work";
const entry = (name: string) => ({ name, path: `${ROOT}\\${name}`, is_dir: false });

/** The tree over a list of names, which renaming and deleting change */
function start() {
  const calls: string[] = [];
  function Tree() {
    const [names, setNames] = useState(["a.js", "my beat.strudel"]);
    const [renaming, setRenaming] = useState<string | null>(null);
    const nothing = () => {};
    return (
      <FileTree
        active
        actions={null}
        root={ROOT}
        entries={{ [ROOT]: names.map(entry) }}
        expanded={new Set()}
        currentPath={null}
        onOpenFolder={nothing}
        onNewFile={nothing}
        onRefresh={nothing}
        onToggleDir={nothing}
        onOpenPath={(path) => calls.push(`open ${path}`)}
        renaming={renaming}
        onRenamingChange={setRenaming}
        onRename={async (path, name) => {
          calls.push(`rename ${path} ${name}`);
          setNames((prev) => prev.map((old) => (entry(old).path === path ? name : old)));
          return entry(name).path;
        }}
        onDelete={async (path) => {
          calls.push(`delete ${path}`);
          setNames((prev) => prev.filter((name) => entry(name).path !== path));
          return true;
        }}
      />
    );
  }
  render(<Tree />);
  return calls;
}
const row = (name: string) => screen.getByRole("button", { name });
const press = (target: Element, key: string) => act(async () => void fireEvent.keyDown(target, { key }));

async function rename(name: string, typed: string) {
  row(name).focus();
  await press(row(name), "F2");
  const input = screen.getByRole<HTMLInputElement>("textbox");
  const selected = input.value.slice(input.selectionStart!, input.selectionEnd!);
  fireEvent.change(input, { target: { value: typed } });
  return { input, selected };
}

test("F2 renames with the stem selected, and Enter keeps the focus on the file", async () => {
  const calls = start();
  const { input, selected } = await rename("my beat.strudel", "new.strudel");
  expect(document.activeElement).toBe(input);
  expect(selected).toBe("my beat");
  await press(input, "Enter");
  expect(calls).toEqual([`rename ${ROOT}\\my beat.strudel new.strudel`]);
  expect(document.activeElement).toBe(row("new.strudel"));
});

test("Escape leaves the name alone", async () => {
  const calls = start();
  const { input } = await rename("a.js", "b.js");
  await press(input, "Escape");
  expect(calls).toEqual([]);
  expect(document.activeElement).toBe(row("a.js"));
});

test("moving the focus away keeps the new name, once", async () => {
  const calls = start();
  await rename("a.js", "b.js");
  await act(async () => row("my beat.strudel").focus());
  expect(calls).toEqual([`rename ${ROOT}\\a.js b.js`]);
  expect(document.activeElement).toBe(row("my beat.strudel"));
});

test("the window losing the focus does not end it", async () => {
  const calls = start();
  const { input } = await rename("a.js", "b.js");
  vi.spyOn(document, "activeElement", "get").mockReturnValue(input);
  await act(async () => void fireEvent.blur(input));
  expect(calls).toEqual([]);
  expect(screen.getByRole("textbox")).toBe(input);
});

test("Delete deletes the file and moves the focus to its neighbour", async () => {
  const calls = start();
  row("a.js").focus();
  await press(row("a.js"), "Delete");
  expect(calls).toEqual([`delete ${ROOT}\\a.js`]);
  expect(document.activeElement).toBe(row("my beat.strudel"));
});
