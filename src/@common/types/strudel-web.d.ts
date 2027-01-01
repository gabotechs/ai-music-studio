declare module '@strudel/web' {
  export interface StrudelScheduler {
    now?: () => number;
    cps?: number;
    started?: boolean;
    pattern?: StrudelPattern;
    lastBegin?: number;
    lastEnd?: number;
    num_ticks_since_cps_change?: number;
    num_cycles_at_cps_change?: number;
    start?: () => Promise<void>;
    pause?: () => void;
    stop?: () => void;
    setPattern?: (pattern: StrudelPattern, autoplay?: boolean) => Promise<void>;
  }

  export interface StrudelRepl {
    scheduler?: StrudelScheduler;
    state?: {
      scheduler?: StrudelScheduler;
      pattern?: StrudelPattern;
      started?: boolean;
    };
  }

  export interface StrudelSourceLocation {
    start: number;
    end: number;
  }

  export interface StrudelHap {
    hasOnset: () => boolean;
    whole: {
      begin: { valueOf: () => number };
      end: { valueOf: () => number };
    };
    duration: { valueOf: () => number };
    value: Record<string, unknown>;
    context?: {
      locations?: StrudelSourceLocation[];
      [key: string]: unknown;
    };
  }

  export interface StrudelPattern {
    queryArc?: (begin: number, end: number) => StrudelHap[];
  }

  export class Pattern implements StrudelPattern {
    queryArc?: (begin: number, end: number) => StrudelHap[];
    [key: string]: unknown;
  }

  export interface InitStrudelOptions {
    audioContext?: AudioContext;
    defaultOutput?: typeof webaudioOutput;
    onEvalError?: (err: unknown) => void;
    prebake?: () => Promise<void> | void;
  }

  export interface CyclistOptions {
    interval?: number;
    onTrigger?: (
      hap: StrudelHap,
      deadline: number,
      duration: number,
      cps: number,
      targetTime: number,
    ) => Promise<void> | void;
    onToggle?: (started: boolean) => void;
    onError?: (err: unknown) => void;
    getTime: () => number;
    latency?: number;
  }

  export class Cyclist implements StrudelScheduler {
    constructor(options: CyclistOptions);
    started: boolean;
    cps: number;
    pattern?: StrudelPattern;
    now(): number;
    start(): Promise<void>;
    pause(): void;
    stop(): void;
    setPattern(pattern: StrudelPattern, autoplay?: boolean): Promise<void>;
    setCps(cps?: number): void;
  }

  export function initStrudel(
    options?: InitStrudelOptions,
  ): Promise<StrudelRepl>;
  export function evaluate(
    code: string,
    autoplay?: boolean,
  ): Promise<StrudelPattern | undefined>;
  export function transpiler(
    code: string,
    options?: Record<string, unknown>,
  ): { output: string };
  export function webaudioOutput(
    hap: StrudelHap,
    deadline: number,
    duration: number,
    cps: number,
    targetTime: number,
  ): Promise<void>;
  export const silence: StrudelPattern;
  export function hush(): void;
  export function initAudio(): Promise<void>;
  export function getAudioContext(): AudioContext | null;
  export function setAudioContext(ctx: AudioContext): void;
  export function setSuperdoughAudioController(controller: unknown): unknown;
  export function superdough(
    value: Record<string, unknown>,
    onsetSec: number,
    durationSec: number,
    cps: number,
  ): Promise<void>;
  export function registerSynthSounds(): void;
  export function samples(map: Record<string, unknown>): Promise<void>;
}

declare module '@strudel/core' {
  import type { StrudelPattern, StrudelScheduler } from '@strudel/web';
  export function evalScope(...modules: unknown[]): Promise<unknown>;
  export function repl(options?: {
    transpiler?: (
      code: string,
      options?: Record<string, unknown>,
    ) => { output: string };
    defaultOutput?: (...args: unknown[]) => unknown;
    getTime?: () => number;
    onEvalError?: (err: unknown) => void;
  }): {
    scheduler: StrudelScheduler;
    evaluate: (
      code: string,
      autoplay?: boolean,
    ) => Promise<StrudelPattern | undefined>;
  };
}

declare module '@strudel/mini' {
  export function miniAllStrings(): void;
}

declare module '@strudel/tonal' {
  export const tonal: unknown;
}

declare module '@strudel/transpiler' {
  export function transpiler(
    code: string,
    options?: Record<string, unknown>,
  ): { output: string };
}
