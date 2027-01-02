import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import type { ScoreSystem } from "../strudel/engrave";
import { buildScore, type Score } from "../strudel/score";
import { PaneHeader, PaneTitle } from "./Pane";

interface SheetMusicProps {
  playing: boolean;
  /** The pattern that played last, or undefined before the first one */
  getPattern: () => object | undefined;
  /** Current position in cycles */
  getPosition: () => number;
  onClose: () => void;
}

const BARS = 4;

interface Page {
  pattern: object;
  /** The cycle in the first bar */
  from: number;
  /** Null if the pattern could not be read */
  score: Score | null;
}

type Engraver = typeof import("../strudel/engrave");

function readPage(pattern: object, from: number): Page {
  try {
    return { pattern, from, score: buildScore(pattern, from, BARS) };
  } catch (error) {
    console.error("Failed to write down the pattern:", error);
    return { pattern, from, score: null };
  }
}

// Shows what is playing as sheet music, four cycles at a time, and turns the
// page along with the pattern
export function SheetMusic({ playing, getPattern, getPosition, onClose }: SheetMusicProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const systemsRef = useRef<ScoreSystem[]>([]);
  const engraverRef = useRef<Engraver | null>(null);
  const [engraver, setEngraver] = useState<Engraver | null>(null);
  const [failed, setFailed] = useState(false);
  const [width, setWidth] = useState(0);
  const [page, setPage] = useState<Page | null>(null);

  useEffect(() => {
    let closed = false;
    void (async () => {
      try {
        const loaded = await import("../strudel/engrave");
        await loaded.fontsReady();
        if (closed) return;
        engraverRef.current = loaded;
        setEngraver(loaded);
      } catch (error) {
        console.error("Failed to load the music engraver:", error);
        if (!closed) setFailed(true);
      }
    })();
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    // Not the page itself, which VexFlow gives a width of its own
    observer.observe(scrollRef.current!);
    return () => {
      closed = true;
      observer.disconnect();
    };
  }, []);

  // Follows the pattern. The playhead is moved directly, so that nothing renders per frame.
  useEffect(() => {
    let frame = 0;
    let shown: { pattern: object; from: number } | null = null;
    let lastTop: number | null = null;
    const tick = () => {
      if (playing) frame = requestAnimationFrame(tick);
      const pattern = getPattern();
      if (!pattern) return;
      const position = Math.max(0, getPosition());
      const from = Math.floor(position / BARS) * BARS;
      if (playing && (shown?.pattern !== pattern || shown.from !== from)) {
        shown = { pattern, from };
        setPage(readPage(pattern, from));
      } else if (!playing) {
        // Stopping leaves the page where it was
        setPage((last) => (last?.pattern === pattern ? last : readPage(pattern, 0)));
      }
      const playhead = playheadRef.current!;
      const place = playing ? engraverRef.current?.locate(systemsRef.current, position - from) : null;
      playhead.hidden = !place;
      if (!place) return;
      playhead.style.transform = `translate(${place.x}px, ${place.top}px)`;
      playhead.style.height = `${place.height}px`;
      if (place.top !== lastTop) {
        lastTop = place.top;
        scrollRef.current!.scrollTo({ top: place.top });
      }
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [playing, getPattern, getPosition]);

  // Most patterns repeat, and a page that looks the same is not drawn again
  const score = page?.score;
  const content = score ? JSON.stringify(score) : "";
  useEffect(() => {
    if (!engraver || width === 0) return;
    systemsRef.current = [];
    pageRef.current!.replaceChildren();
    if (!content) return;
    try {
      systemsRef.current = engraver.engrave(pageRef.current!, JSON.parse(content), width);
    } catch (error) {
      console.error("Failed to draw the sheet music:", error);
      pageRef.current!.replaceChildren();
      setFailed(true);
      return;
    }
    setFailed(false);
  }, [engraver, content, width]);

  const cycles = page && `cycles ${page.from + 1} to ${page.from + BARS}`;
  const message = failed || (page && !score)
    ? "This pattern could not be written as sheet music."
    : !page
      ? "Nothing has played yet. Press Ctrl+Enter to play."
      : score!.staves.length === 0
        ? `There are no notes in ${cycles}.`
        : null;

  return (
    <section data-pane="sheet-music" className="flex h-(--sheet-music-height) max-h-[70%] min-h-20 flex-col bg-panel">
      <PaneHeader>
        <PaneTitle>
          Sheet music
          {cycles && <span className="ml-2 font-normal text-faint">{cycles}</span>}
        </PaneTitle>
        <Hint label="Hide sheet music" shortcut="Ctrl+Shift+M">
          <Button variant="ghost" size="icon" aria-label="Hide sheet music" onClick={onClose}>
            <X />
          </Button>
        </Hint>
      </PaneHeader>
      <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-auto px-3 pb-2 [scrollbar-gutter:stable]">
        {message && <p className="py-0.5 text-xs text-faint">{message}</p>}
        <div className="relative">
          <div ref={playheadRef} hidden className="absolute top-0 left-0 w-0.5 -translate-x-1/2 bg-primary/70" />
          <div ref={pageRef} role="img" aria-label="Sheet music of the playing pattern" />
        </div>
      </div>
    </section>
  );
}
