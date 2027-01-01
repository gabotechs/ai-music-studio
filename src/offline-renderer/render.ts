/**
 * Offline Strudel patch renderer using `OfflineAudioContext` + `superdough`,
 * with 1-indexed bar-range seeking, warm-up pre-roll trimming, and lane/orbit
 * solo & mute filtering.
 */
import {
  evaluate,
  initAudio,
  initStrudel,
  registerSynthSounds,
  samples,
  setAudioContext,
  setSuperdoughAudioController,
  superdough,
} from '@strudel/web';
import { laneNameForValue } from '../@common/lane';
import {
  type BarRange,
  DEFAULT_RENDER_DURATION_SEC,
  MAX_PREROLL_BARS,
  MAX_RENDER_DURATION_SEC,
  MIN_RENDER_DURATION_SEC,
  type RenderJob,
  type RenderMeta,
  type SampleMap,
} from '../@common/protocol';
import {
  audioBufferToMono,
  computeAudioMetrics,
  encodeWavBuffer,
} from '../@common/wav';

/**
 * Small offline render lead-in trimmed from the final WAV so events on beat 1
 * never hit `superdough`'s `Orbit.duck(t)` negative `t - 0.01` stop-time crash.
 */
export const RENDER_LEAD_IN_SEC = 0.02;

interface RenderTiming {
  startCycle: number;
  endCycle: number;
  prerollCycles: number;
  queryStartCycle: number;
  outputDurationSec: number;
  totalRenderDurationSec: number;
  trimStartSec: number;
}

export interface RenderOfflineResult {
  wav: ArrayBuffer;
  meta: RenderMeta;
}

const ORBIT_SELECTOR_RE = /^orbit\s*:\s*(\d+)$/i;

/** Extracts the Strudel orbit number from a hap value (defaults to `1`). */
export function hapOrbit(value: Record<string, unknown>): number {
  const raw = value.orbit;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.trunc(raw);
  }
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) {
      return Math.trunc(parsed);
    }
  }
  return 1;
}

function matchesStemSelector(
  lane: string,
  orbit: number,
  selector: string,
): boolean {
  const trimmed = selector.trim();
  if (!trimmed) return false;
  const orbitMatch = ORBIT_SELECTOR_RE.exec(trimmed);
  if (orbitMatch) {
    return orbit === Number(orbitMatch[1]);
  }
  return lane.toLowerCase() === trimmed.toLowerCase();
}

/**
 * Determines whether a hap is audible given optional `--solo` and `--mute` selectors.
 * Matches the studio mixer semantics: when `solo` is non-empty, only matching
 * haps pass (unless explicitly muted); otherwise all non-muted haps pass.
 */
export function isHapAudibleForFilter(
  lane: string,
  orbit: number,
  solo?: readonly string[],
  mute?: readonly string[],
): boolean {
  if (mute?.some((sel) => matchesStemSelector(lane, orbit, sel))) {
    return false;
  }
  if (solo?.length) {
    return solo.some((sel) => matchesStemSelector(lane, orbit, sel));
  }
  return true;
}

/** Computes exact query, pre-roll, and trim timing for an offline render pass. */
export function computeRenderTiming(options: {
  bars?: BarRange;
  durationSec?: number;
  prerollBars?: number;
  cps: number;
}): RenderTiming {
  const cps =
    Number.isFinite(options.cps) && options.cps > 0 ? options.cps : 0.5;

  if (options.bars) {
    const { startBar, endBar } = options.bars;
    if (
      !Number.isInteger(startBar) ||
      !Number.isInteger(endBar) ||
      startBar < 1 ||
      endBar < startBar
    ) {
      throw new Error(`Invalid bar range ${startBar}-${endBar}.`);
    }

    const startCycle = startBar - 1;
    const endCycle = endBar;
    const outputDurationSec = (endCycle - startCycle) / cps;
    if (outputDurationSec > MAX_RENDER_DURATION_SEC) {
      throw new Error(
        `Bar range ${startBar}-${endBar} (${outputDurationSec.toFixed(1)}s at ${(cps * 240).toFixed(1)} BPM) exceeds maximum render duration of ${MAX_RENDER_DURATION_SEC}s.`,
      );
    }

    const requestedPreroll =
      options.prerollBars !== undefined
        ? Math.max(
            0,
            Math.min(MAX_PREROLL_BARS, Math.trunc(options.prerollBars)),
          )
        : startCycle > 0
          ? 1
          : 0;
    const prerollCycles = Math.min(startCycle, requestedPreroll);
    const queryStartCycle = startCycle - prerollCycles;
    const trimStartSec = RENDER_LEAD_IN_SEC + prerollCycles / cps;
    const totalRenderDurationSec =
      RENDER_LEAD_IN_SEC + (endCycle - queryStartCycle) / cps;

    return {
      startCycle,
      endCycle,
      prerollCycles,
      queryStartCycle,
      outputDurationSec,
      totalRenderDurationSec,
      trimStartSec,
    };
  }

  const rawDuration =
    typeof options.durationSec === 'number' &&
    Number.isFinite(options.durationSec)
      ? options.durationSec
      : DEFAULT_RENDER_DURATION_SEC;
  const outputDurationSec = Math.min(
    MAX_RENDER_DURATION_SEC,
    Math.max(MIN_RENDER_DURATION_SEC, rawDuration),
  );
  const endCycle = outputDurationSec * cps;

  return {
    startCycle: 0,
    endCycle,
    prerollCycles: 0,
    queryStartCycle: 0,
    outputDurationSec,
    totalRenderDurationSec: RENDER_LEAD_IN_SEC + outputDurationSec,
    trimStartSec: RENDER_LEAD_IN_SEC,
  };
}

async function loadLocalSamples(renderId?: string): Promise<void> {
  try {
    const url = renderId
      ? `/samples/strudel.json?renderId=${encodeURIComponent(renderId)}`
      : '/samples/strudel.json';
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return;
    const map = (await res.json()) as SampleMap;
    const names = Object.keys(map).filter((k) => k !== '_base');
    if (names.length > 0) {
      await samples(map);
    }
  } catch {
    // Continue rendering with built-in synths if local samples cannot be fetched.
  }
}

/**
 * Evaluates a `.strudel` render job and renders the requested duration or bar
 * range offline (faster than real-time) using `OfflineAudioContext` +
 * `superdough`, returning a 16-bit mono PCM WAV `ArrayBuffer` plus metadata
 * and deterministic PCM/spectral metrics.
 */
export async function renderPatchOffline(
  job: RenderJob,
  sampleRate = 44100,
): Promise<RenderOfflineResult> {
  // Evaluate first against a tiny placeholder OfflineAudioContext so we learn
  // the track's true `cps` (from `setcpm`/`setcps`) before sizing the render buffer.
  const initCtx = new OfflineAudioContext(2, 1, sampleRate);
  let evalError: unknown = null;
  const repl = await initStrudel({
    audioContext: initCtx as unknown as AudioContext,
    onEvalError: (err: unknown) => {
      evalError = err;
    },
  });

  const pattern = await evaluate(job.code, false);

  if (evalError) {
    throw evalError;
  }
  if (!pattern || typeof pattern.queryArc !== 'function') {
    throw new Error(
      'Evaluated code did not produce a playable Strudel pattern.',
    );
  }

  const cps = repl?.scheduler?.cps ?? repl?.state?.scheduler?.cps ?? 0.5;
  const timing = computeRenderTiming({
    bars: job.bars,
    durationSec: job.durationSec,
    prerollBars: job.prerollBars,
    cps,
  });

  const totalFrames = Math.max(
    1,
    Math.ceil(timing.totalRenderDurationSec * sampleRate),
  );
  const offlineCtx = new OfflineAudioContext(2, totalFrames, sampleRate);

  setAudioContext(offlineCtx as unknown as AudioContext);
  setSuperdoughAudioController(null);
  await initAudio();
  registerSynthSounds();
  await loadLocalSamples(job.id);

  const haps = pattern.queryArc(timing.queryStartCycle, timing.endCycle);
  const activeLanes = new Set<string>();

  for (const hap of haps) {
    if (!hap.hasOnset()) continue;
    const beginCycle = Number(hap.whole.begin);
    const value =
      hap.value && typeof hap.value === 'object'
        ? (hap.value as Record<string, unknown>)
        : {};
    const lane = laneNameForValue(value);
    const orbit = hapOrbit(value);

    if (!isHapAudibleForFilter(lane, orbit, job.solo, job.mute)) {
      continue;
    }

    if (beginCycle >= timing.startCycle && beginCycle < timing.endCycle) {
      activeLanes.add(lane);
    }

    const onsetSec =
      RENDER_LEAD_IN_SEC + (beginCycle - timing.queryStartCycle) / cps;
    const hapDurSec = Number(hap.duration) / cps;
    if (onsetSec < 0 || onsetSec >= timing.totalRenderDurationSec) continue;
    await superdough(value, onsetSec, hapDurSec, cps);
  }

  const rendered = await offlineCtx.startRendering();
  const fullMono = audioBufferToMono(rendered);
  const trimFrames = Math.round(timing.trimStartSec * sampleRate);
  const outputFrames = Math.max(
    1,
    Math.round(timing.outputDurationSec * sampleRate),
  );
  const mono = fullMono.subarray(
    Math.min(trimFrames, fullMono.length),
    Math.min(trimFrames + outputFrames, fullMono.length),
  );

  const metrics = computeAudioMetrics(mono, sampleRate);
  const wav = encodeWavBuffer(mono, sampleRate);
  const meta: RenderMeta = {
    bpm: Math.round(cps * 240 * 100) / 100,
    cps,
    durationSec: timing.outputDurationSec,
    ...(job.bars ? { bars: job.bars } : {}),
    ...(timing.prerollCycles > 0 ? { prerollBars: timing.prerollCycles } : {}),
    ...(job.solo && job.solo.length > 0 ? { solo: job.solo } : {}),
    ...(job.mute && job.mute.length > 0 ? { mute: job.mute } : {}),
    activeLanes: Array.from(activeLanes),
    metrics,
  };

  return { wav, meta };
}
