import { useState, useCallback, useRef, useEffect } from "react";

interface TransportProps {
  isPlaying: boolean;
  bpm: number;
  currentCycle: number;
  onPlay: () => void;
  onStop: () => void;
  onBpmChange: (bpm: number) => void;
  onSave: () => void;
  onSaveAs: () => void;
  currentFile: string | null;
}

export function Transport({
  isPlaying,
  bpm,
  currentCycle,
  onPlay,
  onStop,
  onBpmChange,
  onSave,
  onSaveAs,
  currentFile,
}: TransportProps) {
  const [bpmInput, setBpmInput] = useState(String(Math.round(bpm)));
  const pulseRef = useRef<HTMLDivElement>(null);

  // Sync BPM input when external changes happen
  useEffect(() => {
    setBpmInput(String(Math.round(bpm)));
  }, [bpm]);

  // Pulse animation on cycle change
  useEffect(() => {
    if (!isPlaying || !pulseRef.current) return;
    const el = pulseRef.current;
    el.classList.remove("beat-pulse");
    // Force reflow
    void el.offsetWidth;
    el.classList.add("beat-pulse");
  }, [currentCycle, isPlaying]);

  const handleBpmChange = useCallback(
    (value: string) => {
      setBpmInput(value);
      const parsed = parseFloat(value);
      if (!isNaN(parsed) && parsed > 0 && parsed <= 999) {
        onBpmChange(parsed);
      }
    },
    [onBpmChange]
  );

  const fileName = currentFile
    ? currentFile.split(/[\\/]/).pop() ?? "Untitled"
    : "Untitled";

  return (
    <div className="transport">
      <div className="transport-left">
        <button
          className={`transport-btn play-btn ${isPlaying ? "active" : ""}`}
          onClick={isPlaying ? onStop : onPlay}
          title={isPlaying ? "Stop (Ctrl+.)" : "Play (Ctrl+Enter)"}
        >
          {isPlaying ? (
            <svg width="14" height="14" viewBox="0 0 14 14">
              <rect x="1" y="1" width="12" height="12" fill="currentColor" />
            </svg>
          ) : (
            <svg width="14" height="14" viewBox="0 0 14 14">
              <polygon points="2,0 14,7 2,14" fill="currentColor" />
            </svg>
          )}
        </button>

        <div ref={pulseRef} className="beat-indicator" data-active={isPlaying}>
          <div className="beat-dot" />
        </div>

        <div className="bpm-control">
          <label className="bpm-label">BPM</label>
          <input
            type="number"
            className="bpm-input"
            value={bpmInput}
            onChange={(e) => handleBpmChange(e.target.value)}
            min={20}
            max={999}
            step={1}
          />
        </div>

        <div className="cycle-display">
          <span className="cycle-label">CYC</span>
          <span className="cycle-value">{currentCycle}</span>
        </div>
      </div>

      <div className="transport-center">
        <span className="file-name">{fileName}</span>
      </div>

      <div className="transport-right">
        <button
          className="transport-btn text-btn"
          onClick={onSave}
          title="Save (Ctrl+S)"
        >
          Save
        </button>
        <button
          className="transport-btn text-btn"
          onClick={onSaveAs}
          title="Save As"
        >
          Save As
        </button>
      </div>

      <style>{`
        .transport {
          display: flex;
          align-items: center;
          justify-content: space-between;
          height: var(--transport-height);
          padding: 0 12px;
          background: var(--bg-secondary);
          border-bottom: 1px solid var(--border-subtle);
          user-select: none;
          gap: 12px;
        }

        .transport-left,
        .transport-right {
          display: flex;
          align-items: center;
          gap: 10px;
        }

        .transport-center {
          flex: 1;
          text-align: center;
        }

        .file-name {
          font-family: var(--font-code);
          font-size: 12px;
          color: var(--text-secondary);
        }

        .transport-btn {
          display: flex;
          align-items: center;
          justify-content: center;
          width: 30px;
          height: 30px;
          border-radius: var(--radius-sm);
          color: var(--text-secondary);
          transition: all 0.15s ease;
        }

        .transport-btn:hover {
          background: var(--bg-surface);
          color: var(--text-primary);
        }

        .play-btn.active {
          color: var(--accent);
          animation: pulse-glow 1s ease-in-out infinite;
        }

        .text-btn {
          width: auto;
          padding: 0 10px;
          font-family: var(--font-ui);
          font-size: 12px;
          font-weight: 500;
        }

        @keyframes pulse-glow {
          0%, 100% { background: transparent; }
          50% { background: var(--accent-glow); }
        }

        .beat-indicator {
          width: 8px;
          height: 8px;
          display: flex;
          align-items: center;
          justify-content: center;
        }

        .beat-dot {
          width: 6px;
          height: 6px;
          border-radius: 50%;
          background: var(--border);
          transition: background 0.1s ease;
        }

        .beat-indicator[data-active="true"] .beat-dot {
          background: var(--accent);
        }

        .beat-indicator.beat-pulse .beat-dot {
          animation: beat-flash 0.15s ease-out;
        }

        @keyframes beat-flash {
          0% {
            background: var(--accent);
            box-shadow: 0 0 8px var(--accent);
            transform: scale(1.5);
          }
          100% {
            background: var(--accent);
            box-shadow: none;
            transform: scale(1);
          }
        }

        .bpm-control {
          display: flex;
          align-items: center;
          gap: 4px;
        }

        .bpm-label,
        .cycle-label {
          font-family: var(--font-ui);
          font-size: 10px;
          font-weight: 600;
          color: var(--text-muted);
          letter-spacing: 0.05em;
          text-transform: uppercase;
        }

        .bpm-input {
          width: 48px;
          padding: 2px 4px;
          font-size: 13px;
          color: var(--text-primary);
          background: var(--bg-surface);
          border: 1px solid var(--border-subtle);
          border-radius: var(--radius-sm);
          text-align: center;
          -moz-appearance: textfield;
        }

        .bpm-input::-webkit-inner-spin-button,
        .bpm-input::-webkit-outer-spin-button {
          -webkit-appearance: none;
        }

        .bpm-input:focus {
          border-color: var(--accent);
          outline: none;
        }

        .cycle-display {
          display: flex;
          align-items: center;
          gap: 4px;
        }

        .cycle-value {
          font-family: var(--font-code);
          font-size: 13px;
          color: var(--text-secondary);
          min-width: 28px;
          text-align: center;
        }
      `}</style>
    </div>
  );
}
