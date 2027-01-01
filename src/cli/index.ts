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
  amendSample,
  commitSample,
  deleteSample,
  initSample,
} from '../backend/sampleStore.ts';
import { createStudioServer } from '../backend/server.ts';
import type { StudioStatus } from '../shared/protocol.ts';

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
    'Duration in seconds to render (0.5 - 60)',
    '8',
  )
  .option('-o, --out <file>', 'Output .wav file path (defaults to a temp file)')
  .action(
    async (
      targetPath: string | undefined,
      opts: { code?: string; duration: string; out?: string },
    ) => {
      if (!targetPath && !opts.code) {
        console.error('Error: Provide a track <path> or --code "<strudel>".');
        process.exit(1);
      }

      const durationSec = Number(opts.duration);
      if (!Number.isFinite(durationSec) || durationSec <= 0) {
        console.error(`Error: Invalid --duration "${opts.duration}".`);
        process.exit(1);
      }

      const file = targetPath ? await resolveTrackPath(targetPath) : undefined;
      const payload = JSON.stringify({ code: opts.code, file, durationSec });

      let ephemeralServer: ReturnType<typeof createStudioServer> | null = null;
      let targetUrl = `${BASE_URL}/render`;

      try {
        let res: Response;
        try {
          res = await fetch(targetUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: payload,
          });
        } catch {
          // Studio server not running; start a temporary local server for this render.
          const tempPort = 4323 + Math.floor(Math.random() * 1000);
          ephemeralServer = createStudioServer({ host: HOST, port: tempPort });
          await ephemeralServer.start();
          targetUrl = `http://${HOST}:${tempPort}/render`;
          res = await fetch(targetUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: payload,
          });
        }

        if (!res.ok) {
          const text = await res.text();
          console.error(text);
          process.exit(1);
        }

        const wav = Buffer.from(await res.arrayBuffer());
        const outPath = opts.out
          ? path.resolve(opts.out)
          : path.join(os.tmpdir(), `ai-music-studio-render-${Date.now()}.wav`);

        await fs.mkdir(path.dirname(outPath), { recursive: true });
        await fs.writeFile(outPath, wav);

        console.log(
          JSON.stringify(
            {
              ok: true,
              file: outPath,
              bytes: wav.byteLength,
              durationSec,
            },
            null,
            2,
          ),
        );
      } finally {
        if (ephemeralServer) {
          await ephemeralServer.close();
        }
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
