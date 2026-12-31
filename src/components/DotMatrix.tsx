import { useMemo, type CSSProperties } from "react";

export type DotMatrixPattern = "ripple" | "wave" | "orbit" | "sparkle";

interface DotMatrixProps {
  pattern: DotMatrixPattern;
  /** Dots per side */
  size?: number;
  className?: string;
}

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
export function DotMatrix({ pattern, size = 5, className }: DotMatrixProps) {
  const phases = useMemo(() => {
    const result: number[] = [];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) result.push(phaseOf(pattern, x, y, size));
    }
    return result;
  }, [pattern, size]);

  return (
    <span
      className={`dot-matrix dot-matrix-${pattern} ${className ?? ""}`}
      style={{ "--dot-matrix-size": size } as CSSProperties}
      aria-hidden="true"
    >
      {phases.map((phase, index) => (
        <span key={index} style={{ "--dot-phase": phase.toFixed(3) } as CSSProperties} />
      ))}
    </span>
  );
}
