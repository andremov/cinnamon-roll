import type { EditorState, TransactionSpec } from "@codemirror/state";

/**
 * The edit that turns the editor's code into `code` read from disk. It replaces
 * only the part that differs, so that the cursor and the highlights of a
 * playing pattern stay where they were.
 */
export function reloadEdit(state: EditorState, code: string): TransactionSpec {
  const before = state.doc.toString();
  const shorter = Math.min(before.length, code.length);
  let start = 0;
  while (start < shorter && before[start] === code[start]) start++;
  let end = 0;
  while (end < shorter - start && before[before.length - 1 - end] === code[code.length - 1 - end]) end++;
  return {
    changes: { from: start, to: before.length - end, insert: code.slice(start, code.length - end) },
    // Makes it a step of its own for undo, not part of the typing just before it
    userEvent: "reload",
  };
}
