import { useRef, useEffect, useCallback } from "react";

interface VisualizerProps {
  analyserNode: AnalyserNode | null;
  activeHaps: Array<{
    hap: {
      whole: { begin: number; end: number } | null;
      value: Record<string, any>;
      hasOnset?: () => boolean;
    };
    deadline: number;
    duration: number;
    cps: number;
    timestamp: number;
  }>;
  isPlaying: boolean;
  cps: number;
}

// Color palette for instruments
const COLORS = [
  "#00e5cc", // teal (default)
  "#c792ea", // purple
  "#f78c6c", // orange
  "#c3e88d", // green
  "#82aaff", // blue
  "#ff5370", // red
  "#ffcb6b", // yellow
  "#89ddff", // cyan
  "#f07178", // coral
  "#b2ccd6", // gray-blue
];

function hashColor(name: string): string {
  if (!name) return COLORS[0];
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = ((hash << 5) - hash + name.charCodeAt(i)) | 0;
  }
  return COLORS[Math.abs(hash) % COLORS.length];
}

function noteToMidi(value: Record<string, any>): number | null {
  const note = value.note ?? value.n;
  if (typeof note === "number") return note;
  if (typeof note === "string") {
    // Simple note name to MIDI conversion
    const match = note.match(/^([a-gA-G])([#b]?)(\d+)?$/);
    if (match) {
      const names: Record<string, number> = {
        c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11,
      };
      const base = names[match[1].toLowerCase()] ?? 0;
      const sharp = match[2] === "#" ? 1 : match[2] === "b" ? -1 : 0;
      const octave = match[3] ? parseInt(match[3]) : 4;
      return base + sharp + (octave + 1) * 12;
    }
  }
  return null;
}

export function Visualizer({
  analyserNode,
  activeHaps,
  isPlaying,
  cps,
}: VisualizerProps) {
  const pianoCanvasRef = useRef<HTMLCanvasElement>(null);
  const waveCanvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const animFrameRef = useRef<number>(0);
  const sizeRef = useRef({ pianoW: 0, pianoH: 0, waveW: 0, waveH: 0 });

  // Resize observer
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const observer = new ResizeObserver(() => {
      const pianoCanvas = pianoCanvasRef.current;
      const waveCanvas = waveCanvasRef.current;
      if (!pianoCanvas || !waveCanvas) return;

      const pianoRect = pianoCanvas.parentElement!.getBoundingClientRect();
      const waveRect = waveCanvas.parentElement!.getBoundingClientRect();

      const dpr = window.devicePixelRatio || 1;
      pianoCanvas.width = pianoRect.width * dpr;
      pianoCanvas.height = pianoRect.height * dpr;
      pianoCanvas.style.width = `${pianoRect.width}px`;
      pianoCanvas.style.height = `${pianoRect.height}px`;

      waveCanvas.width = waveRect.width * dpr;
      waveCanvas.height = waveRect.height * dpr;
      waveCanvas.style.width = `${waveRect.width}px`;
      waveCanvas.style.height = `${waveRect.height}px`;

      sizeRef.current = {
        pianoW: pianoCanvas.width,
        pianoH: pianoCanvas.height,
        waveW: waveCanvas.width,
        waveH: waveCanvas.height,
      };
    });

    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  const drawPianoRoll = useCallback(
    (ctx: CanvasRenderingContext2D) => {
      const { pianoW: w, pianoH: h } = sizeRef.current;
      const dpr = window.devicePixelRatio || 1;

      ctx.clearRect(0, 0, w, h);

      // Background
      ctx.fillStyle = "#0a0a0f";
      ctx.fillRect(0, 0, w, h);

      // Grid lines
      ctx.strokeStyle = "#1a1a2a";
      ctx.lineWidth = dpr;

      // Vertical beat grid (4 divisions per cycle)
      for (let i = 0; i <= 4; i++) {
        const x = (i / 4) * w;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }

      // Horizontal pitch grid
      for (let i = 0; i <= 8; i++) {
        const y = (i / 8) * h;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      if (activeHaps.length === 0) {
        // Idle state text
        ctx.fillStyle = "#2a2a3a";
        ctx.font = `${14 * dpr}px "Syne", sans-serif`;
        ctx.textAlign = "center";
        ctx.fillText("Piano Roll", w / 2, h / 2);
        return;
      }

      // Determine MIDI range from active haps
      let minNote = 127;
      let maxNote = 0;

      const hapData: Array<{
        begin: number;
        end: number;
        midi: number;
        sound: string;
      }> = [];

      const now = performance.now();

      for (const { hap, timestamp } of activeHaps) {
        if (now - timestamp > 4000) continue;

        const midi = noteToMidi(hap.value);
        const whole = hap.whole;
        if (midi === null && !whole) continue;

        const noteVal = midi ?? 60;
        minNote = Math.min(minNote, noteVal);
        maxNote = Math.max(maxNote, noteVal);

        if (whole) {
          hapData.push({
            begin: whole.begin % 1,
            end: whole.end % 1 || 1,
            midi: noteVal,
            sound: hap.value.s ?? hap.value.sound ?? "",
          });
        }
      }

      // Ensure a reasonable range
      if (minNote > maxNote) {
        minNote = 48;
        maxNote = 72;
      }
      const range = Math.max(maxNote - minNote + 1, 12);
      minNote = Math.max(0, minNote - 2);

      const noteHeight = h / range;
      const barHeight = Math.max(noteHeight * 0.7, 3 * dpr);

      // Draw events
      for (const { begin, end, midi, sound } of hapData) {
        const color = hashColor(sound);
        const x = begin * w;
        const barW = Math.max((end - begin) * w, 4 * dpr);
        const y = h - (midi - minNote + 1) * noteHeight;

        ctx.fillStyle = color;
        ctx.globalAlpha = 0.85;
        ctx.fillRect(x, y, barW, barHeight);

        // Glow effect
        ctx.globalAlpha = 0.3;
        ctx.shadowColor = color;
        ctx.shadowBlur = 6 * dpr;
        ctx.fillRect(x, y, barW, barHeight);
        ctx.shadowBlur = 0;
        ctx.globalAlpha = 1;
      }
    },
    [activeHaps]
  );

  const drawWaveform = useCallback(
    (ctx: CanvasRenderingContext2D) => {
      const { waveW: w, waveH: h } = sizeRef.current;
      const dpr = window.devicePixelRatio || 1;

      ctx.clearRect(0, 0, w, h);

      // Background
      ctx.fillStyle = "#0a0a0f";
      ctx.fillRect(0, 0, w, h);

      // Center line
      ctx.strokeStyle = "#1a1a2a";
      ctx.lineWidth = dpr;
      ctx.beginPath();
      ctx.moveTo(0, h / 2);
      ctx.lineTo(w, h / 2);
      ctx.stroke();

      if (!analyserNode) {
        ctx.fillStyle = "#2a2a3a";
        ctx.font = `${12 * dpr}px "Syne", sans-serif`;
        ctx.textAlign = "center";
        ctx.fillText("Waveform", w / 2, h / 2 - 8 * dpr);
        return;
      }

      const bufferLength = analyserNode.frequencyBinCount;
      const dataArray = new Uint8Array(bufferLength);
      analyserNode.getByteTimeDomainData(dataArray);

      // Draw waveform
      ctx.beginPath();
      ctx.strokeStyle = "#00e5cc";
      ctx.lineWidth = 2 * dpr;
      ctx.shadowColor = "#00e5cc";
      ctx.shadowBlur = 4 * dpr;

      const sliceWidth = w / bufferLength;
      let x = 0;

      for (let i = 0; i < bufferLength; i++) {
        const v = dataArray[i] / 128.0;
        const y = (v * h) / 2;

        if (i === 0) {
          ctx.moveTo(x, y);
        } else {
          ctx.lineTo(x, y);
        }
        x += sliceWidth;
      }

      ctx.stroke();
      ctx.shadowBlur = 0;
    },
    [analyserNode]
  );

  // Animation loop
  useEffect(() => {
    const draw = () => {
      const pianoCtx = pianoCanvasRef.current?.getContext("2d");
      const waveCtx = waveCanvasRef.current?.getContext("2d");

      if (pianoCtx) drawPianoRoll(pianoCtx);
      if (waveCtx) drawWaveform(waveCtx);

      animFrameRef.current = requestAnimationFrame(draw);
    };

    animFrameRef.current = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(animFrameRef.current);
  }, [drawPianoRoll, drawWaveform]);

  return (
    <div ref={containerRef} className="visualizer">
      <div className="visualizer-section piano-roll">
        <div className="visualizer-label">PIANO ROLL</div>
        <canvas ref={pianoCanvasRef} />
      </div>
      <div className="visualizer-section waveform">
        <div className="visualizer-label">WAVEFORM</div>
        <canvas ref={waveCanvasRef} />
      </div>

      <style>{`
        .visualizer {
          display: flex;
          flex-direction: column;
          height: 100%;
          background: var(--bg-primary);
        }

        .visualizer-section {
          flex: 1;
          position: relative;
          min-height: 0;
          overflow: hidden;
        }

        .piano-roll {
          flex: 2;
          border-bottom: 1px solid var(--border-subtle);
        }

        .waveform {
          flex: 1;
        }

        .visualizer-label {
          position: absolute;
          top: 6px;
          left: 8px;
          font-family: var(--font-ui);
          font-size: 9px;
          font-weight: 700;
          letter-spacing: 0.1em;
          color: var(--text-muted);
          z-index: 1;
          pointer-events: none;
        }

        .visualizer-section canvas {
          display: block;
          width: 100%;
          height: 100%;
        }
      `}</style>
    </div>
  );
}
