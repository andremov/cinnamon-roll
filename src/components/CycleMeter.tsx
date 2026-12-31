import { useEffect, useRef } from "react";

interface CycleMeterProps {
  playing: boolean;
  /** Current position in cycles */
  getPosition: () => number;
}

const STEPS = 4;

// Shows which cycle is playing and how far through it the pattern is. It
// writes to the DOM directly so the rest of the app does not render per frame.
export function CycleMeter({ playing, getPosition }: CycleMeterProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const countRef = useRef<HTMLOutputElement>(null);
  const getPositionRef = useRef(getPosition);
  getPositionRef.current = getPosition;

  useEffect(() => {
    const root = rootRef.current!;
    const count = countRef.current!;
    const steps = root.querySelectorAll<HTMLElement>(".cycle-step");
    const show = (cycle: number, step: number) => {
      count.textContent = String(cycle);
      steps.forEach((element, index) => element.classList.toggle("is-on", index === step));
    };
    if (!playing) {
      show(0, -1);
      return;
    }
    let frame = 0;
    const tick = () => {
      const position = Math.max(0, getPositionRef.current());
      show(Math.floor(position), Math.floor((position % 1) * STEPS));
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  return (
    <div className={`cycle ${playing ? "is-playing" : ""}`} ref={rootRef} title="Cycles played since the pattern started">
      <span className="cycle-steps" aria-hidden="true">
        {Array.from({ length: STEPS }, (_, index) => (
          <span key={index} className="cycle-step" />
        ))}
      </span>
      <span className="cycle-label">cycle</span>
      <output ref={countRef}>0</output>
    </div>
  );
}
