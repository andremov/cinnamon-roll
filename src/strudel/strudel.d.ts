declare module "@strudel/core" {
  export class Cyclist {
    constructor(options: {
      interval: number;
      onTrigger: (hap: any, deadline: number, duration: number, cps: number) => void;
      onToggle: (playing: boolean) => void;
      getTime: () => number;
      latency?: number;
    });
    start(): void;
    stop(): void;
    setPattern(pattern: any, autostart?: boolean): void;
    setCps(cps: number): void;
    now(): number;
  }

  export const controls: Record<string, (...args: any[]) => any>;

  export class Pattern {
    queryArc(begin: number, end: number): any[];
  }

  export class Hap {
    whole: { begin: number; end: number } | null;
    part: { begin: number; end: number };
    value: Record<string, any>;
    context: Record<string, any>;
    hasOnset(): boolean;
  }

  export const silence: Pattern;
  export function repl(options: any): any;
  export function evalScope(...modules: any[]): Promise<any[]>;
}

declare module "@strudel/transpiler" {
  export function transpiler(
    code: string,
    options?: {
      wrapAsync?: boolean;
      addReturn?: boolean;
      simpleLocs?: boolean;
    }
  ): { output: string; miniLocations?: any[]; widgets?: any[] };
}

declare module "@strudel/webaudio" {
  export function webaudioOutput(
    hap: any,
    deadline: number,
    duration: number,
    cps: number,
    t: number
  ): void;
  export function getAudioContext(): AudioContext;
  export function initAudioOnFirstClick(): void;
  export function initAudio(options?: any): Promise<void>;
  export function getAnalyserById(
    id: number | string,
    fftSize?: number,
    smoothingTimeConstant?: number
  ): AnalyserNode;
  export function registerSynthSounds(): void;
  export function registerZZFXSounds(): void;
  export function samples(
    sampleMap: string | Record<string, any>,
    baseUrl?: string,
    options?: Record<string, any>
  ): Promise<void>;
}

declare module "@strudel/mini" {
  export function mini(input: string): any;
  export const m: typeof mini;
}

declare module "@strudel/tonal" {
  // Side-effect import — registers tonal methods on Pattern prototype
}

declare module "@strudel/codemirror" {
  import { Extension } from "@codemirror/state";
  export function strudelExtension(): Extension;
}
