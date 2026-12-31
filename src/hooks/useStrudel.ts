import { useState, useRef, useCallback, useEffect } from "react";
import { createEngine, type StrudelEngine, type Hap } from "../strudel/engine";

interface UseStrudelOptions {
  onError?: (err: string) => void;
  onLog?: (msg: string) => void;
  onEvalSuccess?: () => void;
}

interface ActiveHap {
  hap: Hap;
  deadline: number;
  duration: number;
  cps: number;
  timestamp: number;
}

const MAX_ACTIVE_HAPS = 200;
const HAP_LIFETIME_MS = 4000;

export function useStrudel(options: UseStrudelOptions = {}) {
  const engineRef = useRef<StrudelEngine | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [cps, setCpsState] = useState(0.5);
  const [currentCycle, setCurrentCycle] = useState(0);
  const [analyserNode, setAnalyserNode] = useState<AnalyserNode | null>(null);
  const [activeHaps, setActiveHaps] = useState<ActiveHap[]>([]);

  // Refs for callbacks to avoid stale closures
  const optionsRef = useRef(options);
  optionsRef.current = options;

  // Throttled hap collection
  const hapBufferRef = useRef<ActiveHap[]>([]);
  const hapFlushTimerRef = useRef<number | null>(null);

  const getEngine = useCallback(() => {
    if (!engineRef.current) {
      const engine = createEngine();

      engine.onToggle = (playing) => {
        setIsPlaying(playing);
      };

      engine.onError = (err) => {
        optionsRef.current.onError?.(err);
      };

      engine.onLog = (msg) => {
        optionsRef.current.onLog?.(msg);
      };

      engine.onTrigger = (hap, deadline, duration, hapCps) => {
        const now = performance.now();
        hapBufferRef.current.push({
          hap,
          deadline,
          duration,
          cps: hapCps,
          timestamp: now,
        });

        // Throttle state updates to ~15Hz
        if (hapFlushTimerRef.current === null) {
          hapFlushTimerRef.current = window.setTimeout(() => {
            const cutoff = performance.now() - HAP_LIFETIME_MS;
            const fresh = hapBufferRef.current.filter(
              (h) => h.timestamp > cutoff
            );
            // Keep buffer bounded
            if (fresh.length > MAX_ACTIVE_HAPS) {
              hapBufferRef.current = fresh.slice(-MAX_ACTIVE_HAPS);
            } else {
              hapBufferRef.current = fresh;
            }
            setActiveHaps([...hapBufferRef.current]);
            hapFlushTimerRef.current = null;
          }, 67); // ~15Hz
        }
      };

      engineRef.current = engine;
    }
    return engineRef.current;
  }, []);

  const evaluate = useCallback(
    async (code: string) => {
      const engine = getEngine();
      try {
        await engine.evaluate(code);
        optionsRef.current.onEvalSuccess?.();
      } catch {
        // Error already reported via onError callback
      }
    },
    [getEngine]
  );

  const hush = useCallback(() => {
    const engine = getEngine();
    engine.hush();
    hapBufferRef.current = [];
    setActiveHaps([]);
    setCurrentCycle(0);
  }, [getEngine]);

  const setCps = useCallback(
    (newCps: number) => {
      setCpsState(newCps);
      const engine = getEngine();
      engine.setCps(newCps);
    },
    [getEngine]
  );

  // Update cycle counter from engine
  useEffect(() => {
    const interval = setInterval(() => {
      if (engineRef.current?.isPlaying) {
        setCurrentCycle(engineRef.current.currentCycle);
      }
    }, 100);
    return () => clearInterval(interval);
  }, []);

  // Expose analyser node once engine initializes
  useEffect(() => {
    const checkAnalyser = setInterval(() => {
      if (engineRef.current?.analyserNode && !analyserNode) {
        setAnalyserNode(engineRef.current.analyserNode);
        clearInterval(checkAnalyser);
      }
    }, 200);
    return () => clearInterval(checkAnalyser);
  }, [analyserNode]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (hapFlushTimerRef.current !== null) {
        clearTimeout(hapFlushTimerRef.current);
      }
      engineRef.current?.dispose();
    };
  }, []);

  return {
    isPlaying,
    cps,
    currentCycle,
    analyserNode,
    activeHaps,
    evaluate,
    hush,
    setCps,
  };
}
