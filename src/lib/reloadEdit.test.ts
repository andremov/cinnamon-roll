import { history, undo } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { expect, test } from "vitest";
import { reloadEdit } from "./reloadEdit";

const reload = (state: EditorState, code: string) => state.update(reloadEdit(state, code)).state;
function undone(state: EditorState) {
  let result = state;
  undo({ state, dispatch: (transaction) => (result = transaction.state) });
  return result.doc.toString();
}

test.each([
  ["abc", "abXc"],
  ["aa", "aaa"],
  ["aaa", "aa"],
  ["", "new"],
  ["old", ""],
  ["one\ntwo", "zero\ntwo\nthree"],
])("turns %j into %j, and undo brings it back", (before, after) => {
  const state = reload(EditorState.create({ doc: before, extensions: history() }), after);
  expect(state.doc.toString()).toBe(after);
  expect(undone(state)).toBe(before);
});

test("keeps the cursor by the code it was in", () => {
  const state = EditorState.create({ doc: "s('bd')\nnote('c')", selection: { anchor: 12 } });
  expect(reload(state, "s('bd hh sd')\nnote('c')").selection.main.head).toBe(18);
});

test("undo takes back the reload alone, not the typing right before it", () => {
  const typed = EditorState.create({ doc: "a", extensions: history() }).update({
    changes: { from: 1, insert: "b" },
    userEvent: "input.type",
  }).state;
  expect(undone(reload(typed, "abc"))).toBe("ab");
});
