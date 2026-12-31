import { cn } from "@/lib/utils";
import { useCallback, useState, type KeyboardEvent, type PointerEvent } from "react";

interface ResizableOptions {
  /** Where the size is remembered between launches */
  storageKey: string;
  initial: number;
  min: number;
  max: number;
  /** "x" for a pane that changes width, "y" for one that changes height */
  axis: "x" | "y";
  /** Set when dragging towards the top or left makes the pane bigger */
  inverted?: boolean;
}

const KEY_STEP = 16;

function readSize(options: ResizableOptions): number {
  const stored = Number(localStorage.getItem(options.storageKey));
  return stored >= options.min && stored <= options.max ? stored : options.initial;
}

// A pane size the user can drag, kept in localStorage
export function useResizable(options: ResizableOptions) {
  const { storageKey, initial, min, max, axis, inverted } = options;
  const [size, setSize] = useState(() => readSize(options));

  const apply = useCallback(
    (next: number) => {
      const clamped = Math.round(Math.min(max, Math.max(min, next)));
      setSize(clamped);
      localStorage.setItem(storageKey, String(clamped));
    },
    [storageKey, min, max]
  );

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const start = axis === "x" ? event.clientX : event.clientY;
    const startSize = size;
    handle.setPointerCapture(event.pointerId);
    handle.toggleAttribute("data-dragging", true);
    const onMove = (move: globalThis.PointerEvent) => {
      const delta = (axis === "x" ? move.clientX : move.clientY) - start;
      apply(startSize + (inverted ? -delta : delta));
    };
    const onEnd = () => {
      handle.toggleAttribute("data-dragging", false);
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onEnd);
      handle.removeEventListener("pointercancel", onEnd);
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onEnd);
    handle.addEventListener("pointercancel", onEnd);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const grow = axis === "x" ? "ArrowRight" : "ArrowDown";
    const shrink = axis === "x" ? "ArrowLeft" : "ArrowUp";
    if (event.key !== grow && event.key !== shrink) return;
    event.preventDefault();
    const step = (event.key === grow) !== Boolean(inverted) ? KEY_STEP : -KEY_STEP;
    apply(size + step);
  };

  const handle = (
    <div
      // The line between two panes. Its ::after is a wider strip to grab than the line that shows.
      className={cn(
        "relative z-2 shrink-0 bg-hairline transition-colors after:absolute after:content-['']",
        "hover:bg-primary focus-visible:bg-primary focus-visible:outline-none data-dragging:bg-primary",
        // Between Afterhours' floating panels the handle is the gap itself
        axis === "x"
          ? "w-px cursor-col-resize after:inset-y-0 after:-inset-x-1 afterhours:w-1.5 afterhours:rounded-full afterhours:bg-transparent" : "h-px cursor-row-resize after:inset-x-0 after:-inset-y-1"
      )}
      role="separator"
      aria-orientation={axis === "x" ? "vertical" : "horizontal"}
      aria-valuenow={size}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      title="Drag to resize. Double-click to reset."
      onPointerDown={onPointerDown}
      onDoubleClick={() => apply(initial)}
      onKeyDown={onKeyDown}
    />
  );

  return { size, handle };
}
