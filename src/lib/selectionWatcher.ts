// Works out where the button over a selection goes (see components/Editor.tsx),
// and waits until the selection is finished before it says so.
import { StateEffect } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

/**
 * Distances in pixels from the edges of the pane. Each axis is measured from
 * the edge that makes the button grow into the pane and not out of it.
 */
export type SelectionAnchor = ({ left: number } | { right: number }) & ({ top: number } | { bottom: number });

/** How long a selection must stay the same to count as finished */
const SETTLE_MS = 200;
/** Between the selected text and the button */
const GAP = 6;
/** Room the button needs above or below the text */
const ROOM = 40;

function anchorFor(view: EditorView, pane: HTMLElement): SelectionAnchor | null {
  const { state } = view;
  const { from, to, head, empty } = state.selection.main;
  if (empty || !view.hasFocus || !state.sliceDoc(from, to).trim()) return null;

  const box = pane.getBoundingClientRect();
  // Selecting a whole line ends at the start of the next one, which is not part of it
  const end = state.doc.lineAt(to).from === to ? to - 1 : to;
  const start = { coords: view.coordsAtPos(from, 1), below: false };
  const finish = { coords: view.coordsAtPos(end, -1), below: true };
  // The end where the pointer or cursor is comes first, if it is on screen
  for (const { coords, below } of head === from ? [start, finish] : [finish, start]) {
    if (!coords || coords.bottom <= box.top || coords.top >= box.bottom) continue;
    const x = Math.min(Math.max(coords.left - box.left, GAP), box.width - GAP);
    const roomAbove = coords.top - box.top >= ROOM;
    const roomBelow = box.bottom - coords.bottom >= ROOM;
    // Away from the selected text, unless there is only room over it
    const goBelow = below ? roomBelow || !roomAbove : !roomAbove;
    return {
      ...(x > box.width / 2 ? { right: box.width - x } : { left: x }),
      ...(goBelow ? { top: coords.bottom - box.top + GAP } : { bottom: box.bottom - coords.top + GAP }),
    };
  }
  // The selection runs past both edges of the pane, or is scrolled out of it
  const top = view.lineBlockAtHeight(box.top - view.documentTop);
  return top.to > from && top.from < to ? { right: 2 * GAP, top: 2 * GAP } : null;
}

/**
 * Reports where the button belongs each time a selection is finished, and null
 * as soon as it changes. Adds a listener to the view's current state, so states
 * made from that one are watched as well.
 */
export function watchSelection(
  view: EditorView,
  pane: HTMLElement,
  onAnchor: (anchor: SelectionAnchor | null) => void
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let dragging = false;
  const listeners = new AbortController();
  const { signal } = listeners;

  const settle = () => {
    clearTimeout(timer);
    if (!dragging) timer = setTimeout(() => onAnchor(anchorFor(view, pane)), SETTLE_MS);
  };
  const hide = () => {
    clearTimeout(timer);
    onAnchor(null);
  };
  /** Hides the button until things have been still for a moment */
  const refresh = () => {
    hide();
    settle();
  };

  view.dispatch({
    effects: StateEffect.appendConfig.of(
      EditorView.updateListener.of((update) => {
        if (update.selectionSet || update.docChanged || update.focusChanged) refresh();
        // Inline visuals push the code around when a pattern starts
        else if (update.geometryChanged) settle();
      })
    ),
  });

  view.dom.addEventListener(
    "pointerdown",
    () => {
      dragging = true;
      clearTimeout(timer);
    },
    { signal, capture: true }
  );
  const release = () => {
    if (!dragging) return;
    dragging = false;
    settle();
  };
  window.addEventListener("pointerup", release, { signal, capture: true });
  window.addEventListener("pointercancel", release, { signal, capture: true });
  view.dom.addEventListener("keydown", (event) => event.key === "Escape" && hide(), { signal });
  // Scroll events do not bubble, and the element that scrolls is inside the pane
  pane.addEventListener("scroll", refresh, { signal, capture: true });

  return {
    refresh,
    destroy: () => {
      clearTimeout(timer);
      listeners.abort();
    },
  };
}
