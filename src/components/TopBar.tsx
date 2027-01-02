import { useEffect, useState } from "react";
import { Circle, PanelRight, Play, Redo2, Square, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { CycleMeter } from "./CycleMeter";
import { MenuBar } from "./Menus";
import { VolumeControl } from "./VolumeControl";
import type { MenuGroup } from "../hooks/useMenus";
import { ownTitleBar, resizeWindowFromTop } from "../hooks/useTitleBar";
import { isMac } from "../native";
import appIcon from "../../src-tauri/icons/128x128.png";

interface TopBarProps {
  playing: boolean;
  recording: boolean;
  bpm: number;
  sidebarOpen: boolean;
  canUndo: boolean;
  canRedo: boolean;
  getPosition: () => number;
  onPlay: () => void;
  onStop: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onToggleRecording: () => void;
  onBpmChange: (bpm: number) => void;
  onToggleSidebar: () => void;
  /** The main menus. Left out where the system has a menu bar for them. */
  menus?: MenuGroup[];
}

const MIN_BPM = 20;
const MAX_BPM = 400;

// Tempo is committed on Enter or when the field loses focus, so a value can be
// typed without the half-finished number being applied or thrown away.
function TempoField({ bpm, onChange }: { bpm: number; onChange: (bpm: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = String(Math.round(bpm));

  useEffect(() => {
    // Tempo set from pattern code wins over a draft nobody is typing in
    if (document.activeElement?.id !== "tempo") setDraft(null);
  }, [shown]);

  const commit = () => {
    const next = Number(draft);
    if (draft !== null && next >= MIN_BPM && next <= MAX_BPM) onChange(next);
    setDraft(null);
  };

  return (
    <Hint label={`Tempo, ${MIN_BPM} to ${MAX_BPM} beats per minute`}>
      <label className="flex items-baseline gap-[5px] text-[11px] text-faint">
        <input
          id="tempo"
          className="w-[46px] [appearance:textfield] rounded-sm border border-transparent bg-transparent py-[3px] text-right font-mono text-[13px] text-foreground hover:border-border focus:border-primary/50 focus:bg-background focus:px-[5px] focus:outline-none [&::-webkit-inner-spin-button]:appearance-none"
          type="number"
          min={MIN_BPM}
          max={MAX_BPM}
          value={draft ?? shown}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
            else if (event.key === "Escape") {
              setDraft(null);
              event.currentTarget.blur();
            }
          }}
        />
        <span>bpm</span>
      </label>
    </Hint>
  );
}

// The bar across the top of the window: the main menus, playback in the
// middle, and the volume and the sidebar button at the end. On Windows and
// macOS it is also the window's title bar: the window is dragged by it, and the
// system draws its own buttons over one end (see hooks/useTitleBar.ts).
export function TopBar(props: TopBarProps) {
  return (
    // Where the bar is the title bar, the window is dragged by it and the
    // system draws the window's buttons over one end of it. The colour behind
    // those buttons on Windows is set by setTitleBarTheme (see src/theme.ts).
    // WebView2 drags by the app-region style; macOS needs Tauri's attribute.
    <header
      className={cn(
        "grid grid-cols-[minmax(max-content,1fr)_auto_minmax(0,1fr)] items-center gap-4 border-b border-hairline bg-panel px-2.5",
        // Afterhours has no bar: its buttons sit on the window itself
        "afterhours:border-transparent afterhours:bg-transparent",
        "titlebar:relative titlebar:[app-region:drag] menu-open:[app-region:no-drag] titlebar:select-none titlebar:[&_:is(button,input)]:[app-region:no-drag]",
        "titlebar-mac:pl-20 titlebar-windows:pr-[calc(var(--window-controls-width,0px)+6px)]"
      )}
      data-tauri-drag-region={isMac && ownTitleBar ? "" : undefined}
    >
      {ownTitleBar && !isMac && (
        // The window's top edge, which the bar would otherwise swallow
        <div
          className="absolute inset-x-0 top-0 h-1 cursor-ns-resize [app-region:no-drag] maximized:hidden"
          onMouseDown={resizeWindowFromTop}
        />
      )}
      <div className="flex min-w-0 items-center gap-1.5">
        <img src={appIcon} alt="" draggable={false} className="pointer-events-none size-[26px] shrink-0" />
        {props.menus && <MenuBar menus={props.menus} />}
        <div className="flex items-center gap-1">
          <Hint label="Undo" shortcut="Ctrl+Z">
            <Button variant="ghost" size="icon-lg" aria-label="Undo" disabled={!props.canUndo} onClick={props.onUndo}>
              <Undo2 />
            </Button>
          </Hint>
          <Hint label="Redo" shortcut="Ctrl+Shift+Z">
            <Button variant="ghost" size="icon-lg" aria-label="Redo" disabled={!props.canRedo} onClick={props.onRedo}>
              <Redo2 />
            </Button>
          </Hint>
        </div>
      </div>

      <div className="flex items-center gap-2">
        {/* Play is the one control used constantly, so it is the one filled button */}
        {props.playing ? (
          <Hint label="Stop" shortcut="Ctrl+.">
            <Button
              variant="default"
              className="h-[30px] w-11 rounded-md border border-primary bg-highlight-surface text-highlight hover:brightness-100 faceplate:shadow-[0_1.5px_0_var(--color-keycap-edge)] afterhours:rounded-full"
              aria-label="Stop"
              onClick={props.onStop}
            >
              <Square className="size-3.5 fill-current" />
            </Button>
          </Hint>
        ) : (
          <Hint label="Play" shortcut="Ctrl+Enter">
            <Button
              variant="default"
              className="h-[30px] w-11 rounded-md border border-primary faceplate:border-foreground/40 faceplate:shadow-[0_1.5px_0_var(--color-keycap-edge)] afterhours:rounded-full"
              aria-label="Play"
              onClick={props.onPlay}
            >
              <Play className="fill-current" />
            </Button>
          </Hint>
        )}
        <Hint
          label={props.recording ? "Stop recording and save" : "Record to a WAV file"}
          shortcut={props.recording ? undefined : "Ctrl+Shift+R"}
        >
          <Button
            variant="ghost"
            size="icon-lg"
            className={cn(
              "hover:text-destructive",
              props.recording &&
                "animate-pulse bg-destructive/20 text-destructive hover:bg-destructive/20 faceplate:bg-destructive/20 faceplate:text-destructive"
            )}
            aria-label={props.recording ? "Stop recording and save" : "Record to a WAV file"}
            aria-pressed={props.recording}
            onClick={props.onToggleRecording}
          >
            <Circle className="size-3 fill-current" />
          </Button>
        </Hint>
        <span className="mx-1 h-[18px] w-px bg-border" />
        <TempoField bpm={props.bpm} onChange={props.onBpmChange} />
        <CycleMeter playing={props.playing} getPosition={props.getPosition} />
      </div>

      <div className="flex min-w-0 items-center justify-end gap-1.5">
        <VolumeControl />
        <Hint label={props.sidebarOpen ? "Hide sidebar" : "Show sidebar"} shortcut="Ctrl+B">
          <Button
            variant="ghost"
            size="icon-lg"
            className={cn(
              props.sidebarOpen && "text-highlight hover:text-highlight",
              // A key that is held down
              "faceplate:aria-expanded:bg-accent faceplate:aria-expanded:shadow-[inset_0_1.5px_0_var(--color-keycap-edge)]"
            )}
            aria-label={props.sidebarOpen ? "Hide sidebar" : "Show sidebar"}
            aria-expanded={props.sidebarOpen}
            onClick={props.onToggleSidebar}
          >
            <PanelRight />
          </Button>
        </Hint>
      </div>
    </header>
  );
}
