/**
 * Pure-Node Strudel validation command (`ai-music-studio check`) powered
 * directly by `@strudel/core`, `@strudel/mini`, `@strudel/tonal`, and
 * `@strudel/transpiler` — zero headless Chrome required.
 */
import fs from 'node:fs/promises';
import module from 'node:module';
import path from 'node:path';
import type { Command } from 'commander';
import { laneNameForValue } from '../../@common/lane.ts';
import type { BarRange, SampleMap } from '../../@common/protocol.ts';
import { createStudioServer } from '../../backend/server.ts';
import { parseBarRanges } from '../@common/barRange.ts';
import { resolveTrackPath } from '../@common/config.ts';

const DEFAULT_CHECK_BARS: BarRange = { startBar: 1, endBar: 32 };

/** Built-in synth/noise sound names registered by `superdough`. */
const BUILTIN_SYNTH_SOUNDS = new Set([
  'sine',
  'sin',
  'sawtooth',
  'saw',
  'square',
  'sqr',
  'triangle',
  'tri',
  'supersaw',
  'pulse',
  'sbd',
  'bytebeat',
  'user',
  'one',
  'bus',
  'white',
  'pink',
  'brown',
  'crackle',
  'zzfx',
  'z_sine',
  'z_sawtooth',
  'z_triangle',
  'z_square',
  'z_tan',
  'z_noise',
]);

export interface CheckSectionSummary {
  bars: BarRange;
  hapCount: number;
  activeLanes: string[];
  silentBars: number[];
}

export interface CheckTrackResult {
  ok: true;
  bpm: number;
  cps: number;
  bars: BarRange[];
  hapCount: number;
  activeLanes: string[];
  silentBars: number[];
  unknownSounds: string[];
  sections?: CheckSectionSummary[];
}

let strudelReadyPromise: Promise<{
  repl: typeof import('@strudel/core').repl;
  transpiler: typeof import('@strudel/transpiler').transpiler;
}> | null = null;

/** Runs `fn` while suppressing Strudel's noisy module-init / eval stdout logs. */
async function withQuietConsole<T>(fn: () => Promise<T>): Promise<T> {
  const origLog = console.log;
  const origWarn = console.warn;
  console.log = () => {};
  console.warn = () => {};
  try {
    return await fn();
  } finally {
    console.log = origLog;
    console.warn = origWarn;
  }
}

let kabelsalatHookRegistered = false;

/**
 * `@kabelsalat/web@0.4.1` (imported by `@strudel/core@1.2.6`) ships `"type": "module"`
 * with `"main": "dist/index.js"` (a UMD bundle) and no `"exports"` map, so Node's
 * ESM loader fails to find named exports like `SalatRepl`. Redirect bare imports
 * to its ESM entrypoint `dist/index.mjs`.
 */
function ensureKabelsalatEsmResolution() {
  if (kabelsalatHookRegistered) return;
  kabelsalatHookRegistered = true;
  if (typeof module.registerHooks === 'function') {
    module.registerHooks({
      resolve(specifier, context, nextResolve) {
        if (specifier === '@kabelsalat/web') {
          return nextResolve('@kabelsalat/web/dist/index.mjs', context);
        }
        return nextResolve(specifier, context);
      },
    });
  } else if (typeof module.register === 'function') {
    module.register(
      `data:text/javascript,${encodeURIComponent(
        `export function resolve(specifier, context, nextResolve) {
          if (specifier === '@kabelsalat/web') {
            return nextResolve('@kabelsalat/web/dist/index.mjs', context);
          }
          return nextResolve(specifier, context);
        }`,
      )}`,
    );
  }
}

function loadNodeStrudel() {
  if (!strudelReadyPromise) {
    ensureKabelsalatEsmResolution();
    strudelReadyPromise = withQuietConsole(async () => {
      const [core, mini, tonal, transpilerMod] = await Promise.all([
        import('@strudel/core'),
        import('@strudel/mini'),
        import('@strudel/tonal'),
        import('@strudel/transpiler'),
      ]);
      mini.miniAllStrings();
      await core.evalScope(core, mini, tonal, {
        samples: async () => {},
        hush: () => {},
      });
      return { repl: core.repl, transpiler: transpilerMod.transpiler };
    });
  }
  return strudelReadyPromise;
}

async function listKnownSampleNames(file?: string): Promise<Set<string>> {
  const known = new Set<string>(BUILTIN_SYNTH_SOUNDS);
  const studio = createStudioServer();
  try {
    const res = await studio.app.request('/samples/strudel.json');
    if (res.ok) {
      const map = (await res.json()) as SampleMap;
      for (const key of Object.keys(map)) {
        if (key !== '_base') known.add(key.toLowerCase());
      }
    }
  } finally {
    await studio.close();
  }

  if (file) {
    const projectSamplesDir = path.join(path.dirname(file), 'samples');
    try {
      const entries = await fs.readdir(projectSamplesDir, {
        withFileTypes: true,
      });
      for (const entry of entries) {
        if (entry.name.startsWith('.')) continue;
        if (entry.isDirectory()) {
          known.add(entry.name.toLowerCase());
        } else {
          const ext = path.extname(entry.name).toLowerCase();
          if (
            ext === '.wav' ||
            ext === '.mp3' ||
            ext === '.ogg' ||
            ext === '.flac' ||
            ext === '.m4a' ||
            ext === '.aiff' ||
            ext === '.aif'
          ) {
            known.add(path.basename(entry.name, ext).toLowerCase());
          }
        }
      }
    } catch {
      // No project-local samples directory.
    }
  }

  return known;
}

/**
 * Evaluates Strudel code natively in Node and inspects scheduled haps across
 * the given 1-indexed bar ranges without launching a browser.
 */
export async function checkStrudelCode(options: {
  code: string;
  ranges?: BarRange[];
  knownSounds?: ReadonlySet<string>;
}): Promise<CheckTrackResult> {
  const ranges =
    options.ranges && options.ranges.length > 0
      ? options.ranges
      : [DEFAULT_CHECK_BARS];
  const { repl, transpiler } = await loadNodeStrudel();

  let evalError: unknown = null;
  let cps = 0.5;
  const pattern = await withQuietConsole(async () => {
    const r = repl({
      transpiler,
      defaultOutput: () => {},
      getTime: () => 0,
      onEvalError: (err) => {
        evalError = err;
      },
    });
    const pat = await r.evaluate(options.code, false);
    cps = r.scheduler?.cps ?? 0.5;
    return pat;
  });

  if (evalError) {
    throw evalError;
  }
  if (!pattern || typeof pattern.queryArc !== 'function') {
    throw new Error(
      'Evaluated code did not produce a playable Strudel pattern.',
    );
  }

  const allLanes = new Set<string>();
  const allSilentBars = new Set<number>();
  const unknownSounds = new Set<string>();
  let totalHaps = 0;
  const sections: CheckSectionSummary[] = [];

  for (const bars of ranges) {
    const startCycle = bars.startBar - 1;
    const endCycle = bars.endBar;
    const haps = pattern.queryArc(startCycle, endCycle);
    const secLanes = new Set<string>();
    const activeBars = new Set<number>();
    let secHaps = 0;

    for (const hap of haps) {
      if (!hap.hasOnset()) continue;
      const beginCycle = Number(hap.whole.begin);
      if (beginCycle < startCycle || beginCycle >= endCycle) continue;
      secHaps++;
      totalHaps++;
      const barNum = Math.floor(beginCycle) + 1;
      activeBars.add(barNum);

      const value =
        hap.value && typeof hap.value === 'object'
          ? (hap.value as Record<string, unknown>)
          : {};
      const lane = laneNameForValue(value);
      secLanes.add(lane);
      allLanes.add(lane);

      if (
        options.knownSounds &&
        typeof value.s === 'string' &&
        value.s.trim() !== ''
      ) {
        const rawSound = value.s.trim().toLowerCase();
        const baseSound = rawSound.split(':')[0];
        if (
          !options.knownSounds.has(rawSound) &&
          !options.knownSounds.has(baseSound)
        ) {
          unknownSounds.add(value.s.trim());
        }
      }
    }

    const secSilentBars: number[] = [];
    for (let b = bars.startBar; b <= bars.endBar; b++) {
      if (!activeBars.has(b)) {
        secSilentBars.push(b);
        allSilentBars.add(b);
      }
    }

    sections.push({
      bars,
      hapCount: secHaps,
      activeLanes: Array.from(secLanes),
      silentBars: secSilentBars,
    });
  }

  return {
    ok: true,
    bpm: Math.round(cps * 240 * 100) / 100,
    cps,
    bars: ranges,
    hapCount: totalHaps,
    activeLanes: Array.from(allLanes),
    silentBars: Array.from(allSilentBars).sort((a, b) => a - b),
    unknownSounds: Array.from(unknownSounds),
    ...(ranges.length > 1 ? { sections } : {}),
  };
}

export function registerCheckCommand(program: Command): void {
  program
    .command('check [path]')
    .description(
      'Fast pure-Node Strudel syntax, transpiler, sample-ID, and bar-coverage check (no browser)',
    )
    .option('-c, --code <strudel>', 'Inline Strudel code to validate')
    .option(
      '-b, --bars <ranges>',
      '1-indexed bar range(s) to query (default: "1-32", e.g. "1-72" or "1-8,9-16,29-36")',
    )
    .action(
      async (
        targetPath: string | undefined,
        opts: { code?: string; bars?: string },
      ) => {
        if (!targetPath && !opts.code) {
          throw new Error(
            'Error: Provide a track <path> or --code "<strudel>".',
          );
        }

        const ranges = opts.bars ? parseBarRanges(opts.bars) : undefined;
        const file = targetPath
          ? await resolveTrackPath(targetPath)
          : undefined;
        const code = opts.code ?? (await fs.readFile(file as string, 'utf8'));
        const knownSounds = await listKnownSampleNames(file);

        try {
          const result = await checkStrudelCode({ code, ranges, knownSounds });
          console.log(JSON.stringify(result, null, 2));
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          console.log(JSON.stringify({ ok: false, error: message }, null, 2));
          process.exitCode = 1;
        }
      },
    );
}
