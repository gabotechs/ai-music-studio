#!/usr/bin/env node
import { spawn } from 'node:child_process';
/**
 * CLI controller for the AI Music Studio local Strudel runtime and sample
 * version management, built with Commander.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Command } from 'commander';
import { findChrome } from '../backend/chrome.ts';
import { getProjectsDir, getSamplesDir } from '../backend/paths.ts';
import { createProject } from '../backend/projects.ts';
import {
  parseBarRange,
  parseRenderMetaHeader,
  parseStemList,
} from '../backend/renderOptions.ts';
import {
  amendSample,
  commitSample,
  deleteSample,
  initSample,
} from '../backend/sampleStore.ts';
import { createStudioServer } from '../backend/server.ts';
import {
  type BarRange,
  MAX_PREROLL_BARS,
  type RenderMeta,
  type RenderRequest,
  type StudioStatus,
} from '../shared/protocol.ts';

const HOST = '127.0.0.1';
const PORT = Number(process.env.STRUDEL_PORT || 4322);
const BASE_URL = `http://${HOST}:${PORT}`;

async function resolveTrackPath(input: string): Promise<string> {
  const absPath = path.resolve(input);
  try {
    const stat = await fs.stat(absPath);
    return stat.isDirectory() ? path.join(absPath, 'track.strudel') : absPath;
  } catch {}

  const projectPath = path.join(getProjectsDir(), input);
  try {
    const stat = await fs.stat(projectPath);
    return stat.isDirectory()
      ? path.join(projectPath, 'track.strudel')
      : projectPath;
  } catch {}

  return absPath;
}

function resolveSamplesTargetDir(opts: {
  dir?: string;
  project?: string;
}): string {
  if (opts.dir) return path.resolve(opts.dir);
  if (opts.project) return path.join(getProjectsDir(), opts.project, 'samples');
  return getSamplesDir();
}

async function notifySamplesChanged(): Promise<void> {
  try {
    await fetch(`${BASE_URL}/samples/notify`, { method: 'POST' });
  } catch {
    // Studio server may not be running; ignore silently.
  }
}

async function waitForConnection(timeoutMs = 15000): Promise<StudioStatus> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE_URL}/status`);
      const data = (await res.json()) as StudioStatus;
      if (data.connected && data.audioState !== 'uninitialized') return data;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Timed out waiting for browser engine to connect.');
}

async function cmdPlay(file: string) {
  const absPath = await resolveTrackPath(file);
  const chromePath = await findChrome();
  const profileDir = path.join(os.tmpdir(), 'ai-music-studio-chrome-profile');
  let chrome: ReturnType<typeof spawn> | null = null;
  let shuttingDown = false;

  const studio = createStudioServer({
    host: HOST,
    port: PORT,
    onClientDisconnect: () => void shutdown(),
  });

  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    chrome?.kill('SIGTERM');
    await Promise.race([
      studio.close(),
      new Promise((r) => setTimeout(r, 500)),
    ]);
    process.exit(0);
  };

  await studio.start();
  console.log(`AI Music Studio listening on ${BASE_URL}`);

  chrome = spawn(
    chromePath,
    [
      `--user-data-dir=${profileDir}`,
      '--autoplay-policy=no-user-gesture-required',
      '--no-first-run',
      '--no-default-browser-check',
      `--app=${BASE_URL}/?file=${encodeURIComponent(absPath)}`,
      '--window-size=860,600',
    ],
    { stdio: 'ignore' },
  );
  chrome.on('exit', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());

  const status = await waitForConnection();
  console.log(`Engine connected (audioState=${status.audioState})`);
  console.log(`Loaded ${absPath} (press Play in the studio to start playback)`);
  console.log(
    `Watching ${absPath} for changes... (Ctrl+C or close window to stop)`,
  );
}

const program = new Command();

program
  .name('ai-music-studio')
  .description(
    'CLI for AI Music Studio playback, projects, and sample versioning',
  )
  .version('0.1.0');

program
  .command('new <name>')
  .description(
    'Scaffold a new song project under the studio projects directory',
  )
  .action(async (rawName: string) => {
    const projectsDir = getProjectsDir();
    const project = await createProject(projectsDir, rawName);
    console.log(`Created project: ${path.join(projectsDir, project.name)}`);
    console.log(`Next: npm run studio:play -- ${project.name}`);
  });

program
  .command('play <path>')
  .description('Start the studio (1:1 server + browser) and load a track')
  .action(async (file: string) => {
    await cmdPlay(file);
  });

program
  .command('stop')
  .description('Silence playback (hush())')
  .action(async () => {
    const res = await fetch(`${BASE_URL}/stop`, { method: 'POST' });
    console.log(JSON.stringify(await res.json(), null, 2));
    if (!res.ok) process.exit(1);
  });

program
  .command('status')
  .description('Query connection, playback, and Web Audio state')
  .action(async () => {
    const res = await fetch(`${BASE_URL}/status`);
    console.log(JSON.stringify(await res.json(), null, 2));
  });

const collectOption = (value: string, previous: string[]): string[] => [
  ...previous,
  value,
];

async function postRender(
  url: string,
  body: RenderRequest,
): Promise<{ wav: Buffer; meta?: RenderMeta }> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(await res.text());
  }
  const wav = Buffer.from(await res.arrayBuffer());
  const meta = parseRenderMetaHeader(res.headers.get('x-render-meta'));
  return { wav, meta };
}

program
  .command('render [path]')
  .description(
    'Render a .strudel track or inline snippet offline to a .wav file via headless Chrome',
  )
  .option(
    '-c, --code <strudel>',
    'Inline Strudel code to render (e.g. an isolated melody)',
  )
  .option(
    '-d, --duration <seconds>',
    'Duration in seconds to render (0.5 - 120)',
    '8',
  )
  .option(
    '-b, --bars <range>',
    '1-indexed bar or inclusive range to render (e.g. "10" or "9-12")',
  )
  .option(
    '--preroll <bars>',
    `Warm-up bars rendered before --bars start and trimmed out (0 - ${MAX_PREROLL_BARS}; defaults to 1 when startBar > 1)`,
  )
  .option(
    '--solo <lanes>',
    'Comma-separated lane names or orbit:<n> selectors to solo (repeatable)',
    collectOption,
    [],
  )
  .option(
    '--mute <lanes>',
    'Comma-separated lane names or orbit:<n> selectors to mute (repeatable)',
    collectOption,
    [],
  )
  .option('-o, --out <file>', 'Output .wav file path (defaults to a temp file)')
  .action(
    async (
      targetPath: string | undefined,
      opts: {
        code?: string;
        duration: string;
        bars?: string;
        preroll?: string;
        solo: string[];
        mute: string[];
        out?: string;
      },
      command: Command,
    ) => {
      if (!targetPath && !opts.code) {
        throw new Error('Error: Provide a track <path> or --code "<strudel>".');
      }

      if (opts.bars && command.getOptionValueSource('duration') === 'cli') {
        throw new Error('Error: Cannot combine --bars with --duration.');
      }

      const bars: BarRange | undefined = opts.bars
        ? parseBarRange(opts.bars)
        : undefined;

      let prerollBars: number | undefined;
      if (opts.preroll !== undefined) {
        const parsed = Number(opts.preroll);
        if (
          !Number.isInteger(parsed) ||
          parsed < 0 ||
          parsed > MAX_PREROLL_BARS
        ) {
          throw new Error(
            `Error: Invalid --preroll "${opts.preroll}" (expected integer 0-${MAX_PREROLL_BARS}).`,
          );
        }
        prerollBars = parsed;
      }

      const durationSec = Number(opts.duration);
      if (!bars && (!Number.isFinite(durationSec) || durationSec <= 0)) {
        throw new Error(`Error: Invalid --duration "${opts.duration}".`);
      }

      const solo = parseStemList(opts.solo);
      const mute = parseStemList(opts.mute);

      const file = targetPath ? await resolveTrackPath(targetPath) : undefined;
      const reqBody: RenderRequest = {
        ...(opts.code ? { code: opts.code } : {}),
        ...(file ? { file } : {}),
        ...(!bars ? { durationSec } : {}),
        ...(bars ? { bars } : {}),
        ...(prerollBars !== undefined ? { prerollBars } : {}),
        ...(solo.length > 0 ? { solo } : {}),
        ...(mute.length > 0 ? { mute } : {}),
      };

      let ephemeralServer: ReturnType<typeof createStudioServer> | null = null;
      let targetUrl = `${BASE_URL}/render`;

      try {
        let result: { wav: Buffer; meta?: RenderMeta };
        try {
          result = await postRender(targetUrl, reqBody);
        } catch (err) {
          // Only fall back to an ephemeral server on connection errors.
          if (!(err instanceof TypeError)) throw err;
          const tempPort = 4323 + Math.floor(Math.random() * 1000);
          ephemeralServer = createStudioServer({ host: HOST, port: tempPort });
          await ephemeralServer.start();
          targetUrl = `http://${HOST}:${tempPort}/render`;
          result = await postRender(targetUrl, reqBody);
        }

        const outPath = opts.out
          ? path.resolve(opts.out)
          : path.join(os.tmpdir(), `ai-music-studio-render-${Date.now()}.wav`);

        await fs.mkdir(path.dirname(outPath), { recursive: true });
        await fs.writeFile(outPath, result.wav);

        console.log(
          JSON.stringify(
            {
              ok: true,
              file: outPath,
              bytes: result.wav.byteLength,
              durationSec,
              ...result.meta,
            },
            null,
            2,
          ),
        );
      } finally {
        await ephemeralServer?.close();
      }
    },
  );

const sampleCmd = program
  .command('sample')
  .description('Manage versioned audio samples (.wav + .yaml)');

sampleCmd
  .command('init <name> <wavPath>')
  .description('Initialize a new versioned sample (v1) from a .wav file')
  .option('-d, --description <desc>', 'Sample description', '')
  .option(
    '-p, --project <project>',
    'Target project name (uses <project>/samples)',
  )
  .option('--dir <dir>', 'Explicit samples directory path')
  .action(
    async (
      name: string,
      wavPath: string,
      opts: { description?: string; project?: string; dir?: string },
    ) => {
      const samplesDir = resolveSamplesTargetDir(opts);
      const res = await initSample({
        samplesDir,
        name,
        wavPath,
        description: opts.description,
      });
      await notifySamplesChanged();
      console.log(JSON.stringify(res, null, 2));
    },
  );

sampleCmd
  .command('commit <name> <wavPath>')
  .description('Commit a new revision (vN+1) to an existing sample')
  .option('-d, --description <desc>', 'Revision description', '')
  .option(
    '-p, --project <project>',
    'Target project name (uses <project>/samples)',
  )
  .option('--dir <dir>', 'Explicit samples directory path')
  .action(
    async (
      name: string,
      wavPath: string,
      opts: { description?: string; project?: string; dir?: string },
    ) => {
      const samplesDir = resolveSamplesTargetDir(opts);
      const res = await commitSample({
        samplesDir,
        name,
        wavPath,
        description: opts.description,
      });
      await notifySamplesChanged();
      console.log(JSON.stringify(res, null, 2));
    },
  );

sampleCmd
  .command('amend <name> <wavPath>')
  .alias('ammend')
  .description('Overwrite the latest revision of an existing sample')
  .option('-d, --description <desc>', 'Updated revision description')
  .option(
    '-p, --project <project>',
    'Target project name (uses <project>/samples)',
  )
  .option('--dir <dir>', 'Explicit samples directory path')
  .action(
    async (
      name: string,
      wavPath: string,
      opts: { description?: string; project?: string; dir?: string },
    ) => {
      const samplesDir = resolveSamplesTargetDir(opts);
      const res = await amendSample({
        samplesDir,
        name,
        wavPath,
        description: opts.description,
      });
      await notifySamplesChanged();
      console.log(JSON.stringify(res, null, 2));
    },
  );

sampleCmd
  .command('delete <name>')
  .description(
    'Delete a sample, its .yaml sidecar, and all versioned .wav files',
  )
  .option(
    '-p, --project <project>',
    'Target project name (uses <project>/samples)',
  )
  .option('--dir <dir>', 'Explicit samples directory path')
  .action(async (name: string, opts: { project?: string; dir?: string }) => {
    const samplesDir = resolveSamplesTargetDir(opts);
    const res = await deleteSample(samplesDir, name);
    await notifySamplesChanged();
    console.log(JSON.stringify(res, null, 2));
  });

program.parseAsync(process.argv).catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
