import { useEffect, useRef } from "react";
import { Hint } from "@/components/ui/tooltip";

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
    const steps = root.querySelectorAll<HTMLElement>("[data-step]");
    const show = (cycle: number, step: number) => {
      count.textContent = String(cycle);
      steps.forEach((element, index) => element.toggleAttribute("data-on", index === step));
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
    <Hint label="Cycles played since the pattern started">
      <div className="group ml-2 flex items-center gap-1.5 text-[11px] text-faint" data-playing={playing || undefined} ref={rootRef}>
        <span className="mr-0.5 flex gap-[3px]" aria-hidden="true">
          {Array.from({ length: STEPS }, (_, index) => (
            <span
              key={index}
              data-step
              className="size-[9px] rounded-[2px] bg-border data-on:bg-primary data-on:shadow-[0_0_8px] data-on:shadow-primary/30"
            />
          ))}
        </span>
        <span>cycle</span>
        <output
          ref={countRef}
          className="min-w-[3ch] font-mono text-[13px] text-muted-foreground group-data-playing:text-primary"
        >
          0
        </output>
      </div>
    </Hint>
  );
}
