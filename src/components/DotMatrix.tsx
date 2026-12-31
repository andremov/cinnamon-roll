import { useMemo, type CSSProperties } from "react";
import { cn } from "@/lib/utils";

export type DotMatrixPattern = "ripple" | "wave" | "orbit" | "sparkle";

interface DotMatrixProps {
  pattern: DotMatrixPattern;
  /** Dots per side */
  size?: number;
  /** Large is for showing on its own; small sits beside a line of text */
  scale?: "small" | "large";
  className?: string;
}

/** Dot size and gap in pixels, and the seconds one pass of the pattern takes */
const SCALES = {
  small: { dot: 2, seconds: 1.4 },
  large: { dot: 4, seconds: 3.2 },
};

/**
 * Where in the cycle a dot lights up, from 0 to 1. Every dot runs the same
 * animation, so the pattern comes only from how the dots are offset in time.
 */
function phaseOf(pattern: DotMatrixPattern, x: number, y: number, size: number): number {
  const center = (size - 1) / 2;
  const dx = x - center;
  const dy = y - center;
  switch (pattern) {
    case "ripple":
      // Rings moving out from the middle
      return Math.hypot(dx, dy) / (Math.hypot(center, center) || 1);
    case "wave":
      // A diagonal sweep, like text being written across the grid
      return (x + y * 0.5) / (size * 1.5);
    case "orbit":
      // A radar arm turning around the middle
      return (Math.atan2(dy, dx) + Math.PI) / (2 * Math.PI);
    case "sparkle": {
      // Scattered, but the same on every render
      const hash = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
      return hash - Math.floor(hash);
    }
  }
}

/** A small square grid of dots that light up in a moving pattern */
export function DotMatrix({ pattern, size = 5, scale = "small", className }: DotMatrixProps) {
  const { dot, seconds } = SCALES[scale];
  const phases = useMemo(() => {
    const result: number[] = [];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) result.push(phaseOf(pattern, x, y, size));
    }
    return result;
  }, [pattern, size]);

  return (
    <span
      className={cn("inline-grid shrink-0 gap-(--dot-size)", className)}
      style={
        {
          "--dot-size": `${dot}px`,
          // The radar arm reads better turning a little faster
          "--dot-duration": `${pattern === "orbit" ? seconds * 0.8 : seconds}s`,
          gridTemplateColumns: `repeat(${size}, ${dot}px)`,
        } as CSSProperties
      }
      aria-hidden="true"
    >
      {phases.map((phase, index) => (
        <span
          key={index}
          // A negative delay starts each dot part-way through, so nothing waits to begin
          className="size-(--dot-size) animate-dot rounded-full bg-primary opacity-[0.16] [animation-delay:calc((var(--dot-phase)-1)*var(--dot-duration))] motion-reduce:animate-none motion-reduce:opacity-[calc(0.25+var(--dot-phase)*0.6)]"
          style={{ "--dot-phase": phase.toFixed(3) } as CSSProperties}
        />
      ))}
    </span>
  );
}
