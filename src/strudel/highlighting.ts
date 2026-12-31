import {
  StateEffect,
  StateField,
  type Extension,
} from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView } from "@codemirror/view";

// Effect to push active highlight ranges into the editor
export const highlightEffect = StateEffect.define<
  Array<{ from: number; to: number }>
>();

// Clear all highlights
export const clearHighlights = StateEffect.define<null>();

const highlightMark = Decoration.mark({
  class: "strudel-highlight",
});

// StateField that manages the current set of highlight decorations
export const highlightField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(decorations, tr) {
    for (const effect of tr.effects) {
      if (effect.is(clearHighlights)) {
        return Decoration.none;
      }
      if (effect.is(highlightEffect)) {
        if (effect.value.length === 0) {
          return Decoration.none;
        }
        // Sort ranges by from position (required by CodeMirror)
        const sorted = effect.value
          .filter((r) => r.from >= 0 && r.to <= tr.state.doc.length && r.from < r.to)
          .sort((a, b) => a.from - b.from);

        if (sorted.length === 0) return Decoration.none;

        return Decoration.set(
          sorted.map((r) => highlightMark.range(r.from, r.to))
        );
      }
    }
    return decorations;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// CSS for the highlight mark
const highlightTheme = EditorView.baseTheme({
  ".strudel-highlight": {
    backgroundColor: "rgba(0, 229, 204, 0.15)",
    borderBottom: "2px solid rgba(0, 229, 204, 0.6)",
    borderRadius: "2px",
    transition: "background-color 0.1s ease",
  },
});

// Extension bundle for Strudel live highlighting
export function strudelHighlighting(): Extension {
  return [highlightField, highlightTheme];
}

// Strudel reports locations as plain character offsets; older versions used
// { offset } objects, so both shapes are accepted.
type LocationPoint = number | { offset: number };

function toOffset(point: LocationPoint): number {
  return typeof point === "number" ? point : point.offset;
}

// Helper: extract highlight ranges from hap context locations
export function extractLocations(
  haps: Array<{ context?: { locations?: Array<{ start: LocationPoint; end: LocationPoint }> } }>,
  docLength: number
): Array<{ from: number; to: number }> {
  const ranges: Array<{ from: number; to: number }> = [];

  for (const hap of haps) {
    const locations = hap.context?.locations;
    if (!locations) continue;

    for (const loc of locations) {
      const from = toOffset(loc.start);
      const to = toOffset(loc.end);
      if (from >= 0 && to <= docLength && from < to) {
        ranges.push({ from, to });
      }
    }
  }

  return ranges;
}
