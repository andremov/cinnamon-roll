import { useEffect, useState } from "react";
import { CycleMeter } from "./CycleMeter";
import { Icon } from "./Icon";
import { ownTitleBar, resizeWindowFromTop } from "../hooks/useTitleBar";
import { isMac } from "../native";

interface TopBarProps {
  playing: boolean;
  recording: boolean;
  bpm: number;
  fileName: string;
  /** Full path of the open file, if it has one */
  filePath: string | null;
  dirty: boolean;
  sidebarOpen: boolean;
  agentOpen: boolean;
  getPosition: () => number;
  onPlay: () => void;
  onStop: () => void;
  onToggleRecording: () => void;
  onBpmChange: (bpm: number) => void;
  onToggleSidebar: () => void;
  onToggleAgent: () => void;
  onOpenSettings: () => void;
  /** Opens the main menu at a point in the window. Only given where there is no menu bar. */
  onOpenMenu?: (x: number, y: number) => void;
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
    <label className="tempo" title={`Tempo, ${MIN_BPM} to ${MAX_BPM} beats per minute`}>
      <input
        id="tempo"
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
  );
}

// The bar across the top of the window: the open file, playback, and the
// buttons that show or hide the side panes. On Windows and macOS it is also
// the window's title bar: the window is dragged by it, and the system draws
// its own buttons over one end (see hooks/useTitleBar.ts).
export function TopBar(props: TopBarProps) {
  return (
    // WebView2 drags by the app-region style; macOS needs Tauri's attribute
    <header className="topbar" data-tauri-drag-region={isMac && ownTitleBar ? "" : undefined}>
      {ownTitleBar && !isMac && <div className="topbar-resize" onMouseDown={resizeWindowFromTop} />}
      <div className="topbar-side">
        {props.onOpenMenu && (
          <button
            className="tool-button"
            title="Menu"
            aria-label="Menu"
            aria-haspopup="menu"
            // Keeps the focus where it is, so Edit > Copy still has something to copy
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              const box = event.currentTarget.getBoundingClientRect();
              props.onOpenMenu?.(box.left, box.bottom + 4);
            }}
          >
            <Icon name="menu" />
          </button>
        )}
        <button
          className={`tool-button ${props.sidebarOpen ? "is-active" : ""}`}
          title="Show or hide files (Ctrl+B)"
          aria-label="Show or hide files"
          aria-pressed={props.sidebarOpen}
          onClick={props.onToggleSidebar}
        >
          <Icon name="sidebar" />
        </button>
        <div className="topbar-file" title={props.filePath ?? "Not saved to a file yet"}>
          <span className="topbar-file-name">{props.fileName}</span>
          {props.dirty && <span className="topbar-dirty" title="Unsaved changes (Ctrl+S to save)" />}
        </div>
      </div>

      <div className="transport">
        {props.playing ? (
          <button className="play-button is-playing" title="Stop (Ctrl+.)" aria-label="Stop" onClick={props.onStop}>
            <Icon name="stop" />
          </button>
        ) : (
          <button className="play-button" title="Play (Ctrl+Enter)" aria-label="Play" onClick={props.onPlay}>
            <Icon name="play" />
          </button>
        )}
        <button
          className={`tool-button record-button ${props.recording ? "is-recording" : ""}`}
          title={props.recording ? "Stop recording and save" : "Record to a WAV file (Ctrl+Shift+R)"}
          aria-label={props.recording ? "Stop recording and save" : "Record to a WAV file"}
          aria-pressed={props.recording}
          onClick={props.onToggleRecording}
        >
          <Icon name="record" />
        </button>
        <span className="transport-divider" />
        <TempoField bpm={props.bpm} onChange={props.onBpmChange} />
        <CycleMeter playing={props.playing} getPosition={props.getPosition} />
      </div>

      <div className="topbar-side topbar-end">
        <button
          className="tool-button"
          title="Settings (Ctrl+,)"
          aria-label="Settings"
          onClick={props.onOpenSettings}
        >
          <Icon name="settings" />
        </button>
        <button
          className={`tool-button tool-button-labelled ${props.agentOpen ? "is-active" : ""}`}
          title="Show or hide the assistant (Ctrl+Shift+A)"
          aria-pressed={props.agentOpen}
          onClick={props.onToggleAgent}
        >
          <Icon name="assistant" />
          Assistant
        </button>
      </div>
    </header>
  );
}
