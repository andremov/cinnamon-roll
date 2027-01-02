// The Edit commands, for menus drawn by the page. They act on whatever has
// the focus, as the keyboard shortcuts do, so the focus has to be back where
// it was before the menu opened.
import { EditorView } from "@codemirror/view";

const focused = () => (document.activeElement instanceof HTMLElement ? document.activeElement : document.body);

export const cut = () => void document.execCommand("cut");
export const copy = () => void document.execCommand("copy");

// Pages are not allowed to run the browser's own paste command. The window is
// allowed to read the clipboard (see src-tauri/src/lib.rs), so this does it by hand.
export async function paste() {
  const target = focused();
  try {
    const text = await navigator.clipboard.readText();
    if (!text) return;
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", text);
    // The code editor handles the event itself; plain fields leave it alone
    const event = new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true });
    if (target.dispatchEvent(event)) document.execCommand("insertText", false, text);
  } catch (err) {
    console.error("Failed to paste:", err);
  }
}

/** Undoes or redoes typing in a plain text field. False if none has the focus, which leaves it to the code editor. */
export function undoInField(command: "undo" | "redo"): boolean {
  if (!focused().matches("input, textarea")) return false;
  document.execCommand(command);
  return true;
}

export function selectAll() {
  // The code editor only draws the lines in view, so the browser cannot select the rest
  const editor = EditorView.findFromDOM(focused());
  if (editor) editor.dispatch({ selection: { anchor: 0, head: editor.state.doc.length } });
  else document.execCommand("selectAll");
}
