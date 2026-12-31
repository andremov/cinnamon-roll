// Runs the playing pattern again a moment after its code changes, so that edits
// are heard and seen without pressing Ctrl+Enter (see components/Editor.tsx).

const LIVE_UPDATE_KEY = "strudel-desktop.liveUpdate";
/** How long the code must stay the same before it runs */
const SETTLE_MS = 500;

/** Off unless turned on, since code that is unfinished but valid gets played too */
export function getLiveUpdate(): boolean {
  return localStorage.getItem(LIVE_UPDATE_KEY) === "1";
}

export function setLiveUpdate(on: boolean) {
  localStorage.setItem(LIVE_UPDATE_KEY, on ? "1" : "0");
}

interface LiveUpdateOptions {
  /** The editor's element, where sliders are dragged */
  root: HTMLElement;
  /** The code on show if it belongs to the playing pattern and differs from it, or null */
  getChangedCode: () => string | null;
  /** Throws if the code cannot be parsed */
  parse: (code: string) => void;
  /** Swaps the playing pattern for this code */
  run: (code: string) => Promise<unknown>;
}

export function createLiveUpdate({ root, getChangedCode, parse, run }: LiveUpdateOptions) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pointerDown = false;
  let running = false;
  /** The code that ran last, whether or not it worked, so that it is not run over and over */
  let lastRun: string | null = null;
  const listeners = new AbortController();
  const { signal } = listeners;

  const update = async () => {
    const code = getChangedCode();
    // Running the code rebuilds the sliders, which would end a drag. Letting go tries again.
    if (!getLiveUpdate() || pointerDown || running || !code?.trim() || code === lastRun) return;
    try {
      parse(code);
    } catch {
      return; // Still being typed
    }
    running = true;
    try {
      await run(code);
    } finally {
      running = false;
      schedule();
    }
  };
  const schedule = () => {
    clearTimeout(timer);
    if (!signal.aborted) timer = setTimeout(update, SETTLE_MS);
  };

  root.addEventListener("pointerdown", () => (pointerDown = true), { signal, capture: true });
  const release = () => {
    if (!pointerDown) return;
    pointerDown = false;
    schedule();
  };
  window.addEventListener("pointerup", release, { signal, capture: true });
  window.addEventListener("pointercancel", release, { signal, capture: true });

  return {
    /** The code may have changed */
    schedule,
    /** Code is about to run, from here or from the play command */
    noteRun: (code: string) => {
      lastRun = code;
    },
    destroy: () => {
      clearTimeout(timer);
      listeners.abort();
    },
  };
}
