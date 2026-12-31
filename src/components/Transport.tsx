interface TransportProps {
  playing: boolean;
  recording: boolean;
  bpm: number;
  cycle: number;
  fileName: string;
  dirty: boolean;
  panelOpen: boolean;
  agentOpen: boolean;
  onPlay: () => void;
  onStop: () => void;
  onToggleRecording: () => void;
  onBpmChange: (bpm: number) => void;
  onTogglePanel: () => void;
  onToggleAgent: () => void;
}

// The thin bar above the editor
export function Transport(props: TransportProps) {
  return (
    <div className="transport">
      <div className="transport-group">
        {props.playing ? (
          <button className="transport-button is-active" title="Stop (Ctrl+.)" onClick={props.onStop}>
            ■
          </button>
        ) : (
          <button className="transport-button" title="Play (Ctrl+Enter)" onClick={props.onPlay}>
            ▶
          </button>
        )}
        <button
          className={`transport-button transport-record ${props.recording ? "is-recording" : ""}`}
          title={props.recording ? "Stop recording and save" : "Record to a WAV file"}
          onClick={props.onToggleRecording}
        >
          ●
        </button>
        <label className="transport-field">
          <span>BPM</span>
          <input
            type="number"
            min={20}
            max={400}
            value={Math.round(props.bpm)}
            onChange={(event) => {
              const bpm = Number(event.target.value);
              if (bpm >= 20 && bpm <= 400) props.onBpmChange(bpm);
            }}
          />
        </label>
        <span className="transport-field">
          <span>CYC</span>
          <output>{props.cycle}</output>
        </span>
      </div>
      <div className="transport-file" title={props.dirty ? "Unsaved changes" : undefined}>
        {props.fileName}
        {props.dirty && <span className="transport-dirty"> ●</span>}
      </div>
      <div className="transport-group">
        <button
          className={`transport-button ${props.panelOpen ? "is-active" : ""}`}
          title="Toggle panel (Ctrl+J)"
          onClick={props.onTogglePanel}
        >
          ▤
        </button>
        <button
          className={`transport-button ${props.agentOpen ? "is-active" : ""}`}
          title="Toggle assistant (Ctrl+Shift+A)"
          onClick={props.onToggleAgent}
        >
          ✦
        </button>
      </div>
    </div>
  );
}
