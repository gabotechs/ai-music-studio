/**
 * Isolated Strudel snippet player for auditioning samples in the Sample Editor.
 *
 * Uses its own `Cyclist` scheduler and local transpiled evaluation scope so
 * auditioning a snippet is completely decoupled from the song's REPL, transport
 * state, playhead position, and timeline store.
 */
import {
  Cyclist,
  getAudioContext,
  type StrudelPattern,
  silence,
  transpiler,
  webaudioOutput,
} from '@strudel/web';
import { ensureAudio, refreshLocalSamples } from '../../studio-engine/strudel';

export interface StrudelAuditionPlayerOptions {
  /** Called whenever the audition scheduler starts or stops. */
  onStateChange?: (playing: boolean) => void;
  /** Override audio preparation (used in tests without Web Audio). */
  prepareAudio?: () => Promise<void>;
  /** Override time source for the audition `Cyclist` (defaults to Web Audio time). */
  getTime?: () => number;
  /** Override trigger output (defaults to `webaudioOutput`). */
  onTrigger?: typeof webaudioOutput;
}

export interface StrudelAuditionPlayer {
  play(code: string): Promise<void>;
  stop(): void;
  isPlaying(): boolean;
}

function unwrapNumericValue(val: unknown): number {
  const raw =
    val && typeof val === 'object' && '_Pattern' in val && '__pure' in val
      ? (val as { __pure: unknown }).__pure
      : val;
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? num : 0.5;
}

async function evaluateAuditionSnippet(
  code: string,
  cyclist: Cyclist,
): Promise<StrudelPattern> {
  const { output } = transpiler(code, {
    emitMiniLocations: false,
    emitWidgets: false,
  });

  const setCps = (val: unknown) => {
    cyclist.setCps(unwrapNumericValue(val));
    return silence;
  };
  const setCpm = (val: unknown) => {
    cyclist.setCps(unwrapNumericValue(val) / 60);
    return silence;
  };
  const hushLocal = () => {
    cyclist.stop();
    return silence;
  };

  // Evaluate with tempo/hush helpers bound strictly to this audition cyclist
  // so snippets cannot mutate the main song REPL.
  const runner = new Function(
    'setcps',
    'setCps',
    'setcpm',
    'setCpm',
    'hush',
    `"use strict"; return (async () => { ${output} })();`,
  ) as (
    setcps: typeof setCps,
    setCpsFn: typeof setCps,
    setcpm: typeof setCpm,
    setCpmFn: typeof setCpm,
    hush: typeof hushLocal,
  ) => Promise<unknown>;

  const result = await runner(setCps, setCps, setCpm, setCpm, hushLocal);
  if (
    !result ||
    typeof result !== 'object' ||
    typeof (result as StrudelPattern).queryArc !== 'function'
  ) {
    throw new Error(
      'Audition snippet did not produce a playable Strudel pattern.',
    );
  }
  return result as StrudelPattern;
}

/** Creates an isolated Strudel snippet player with its own `Cyclist` scheduler. */
export function createStrudelAuditionPlayer(
  options: StrudelAuditionPlayerOptions = {},
): StrudelAuditionPlayer {
  const {
    onStateChange,
    prepareAudio = async () => {
      await ensureAudio();
      await refreshLocalSamples();
    },
    getTime = () => getAudioContext()?.currentTime ?? 0,
    onTrigger = webaudioOutput,
  } = options;

  let cyclist: Cyclist | null = null;

  function getOrCreateCyclist(): Cyclist {
    if (!cyclist) {
      cyclist = new Cyclist({
        onTrigger,
        getTime,
        onToggle: (started) => {
          onStateChange?.(started);
        },
      });
    }
    return cyclist;
  }

  return {
    async play(code: string) {
      await prepareAudio();
      const instance = getOrCreateCyclist();
      instance.setCps(0.5);
      const pattern = await evaluateAuditionSnippet(code, instance);
      await instance.setPattern(pattern, true);
    },

    stop() {
      cyclist?.stop();
    },

    isPlaying() {
      return Boolean(cyclist?.started);
    },
  };
}
