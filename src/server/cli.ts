#!/usr/bin/env node
/**
 * CLI controller for the AI Music Studio local Strudel runtime.
 *
 * Commands:
 *   new <name>   Scaffold a new song project under `projects/<name>/`.
 *   play <path>  Start the studio (1:1 server + browser) and play a track.
 *   stop         Silence playback (`hush()`).
 *   status       Query connection, playback, and Web Audio state.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createStudioServer } from './server.ts';
import { getProjectsDir } from './paths.ts';
import { createProject } from './projects.ts';
import type { PlayRequest, StudioStatus } from '../shared/protocol.ts';

const HOST = '127.0.0.1';
const PORT = Number(process.env.STRUDEL_PORT || 4322);
const BASE_URL = `http://${HOST}:${PORT}`;

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/Chromium',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
].filter((p): p is string => Boolean(p));

async function findChrome(): Promise<string> {
  for (const candidate of CHROME_CANDIDATES) {
    try {
      await fs.access(candidate);
      return candidate;
    } catch {}
  }
  throw new Error('Could not find Chrome/Chromium. Set CHROME_PATH to your browser binary.');
}

async function resolveTrackPath(input: string): Promise<string> {
  const absPath = path.resolve(input);
  try {
    const stat = await fs.stat(absPath);
    return stat.isDirectory() ? path.join(absPath, 'track.strudel') : absPath;
  } catch {}

  const projectPath = path.join(getProjectsDir(), input);
  try {
    const stat = await fs.stat(projectPath);
    return stat.isDirectory() ? path.join(projectPath, 'track.strudel') : projectPath;
  } catch {}

  return absPath;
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

async function cmdPlay(args: string[]) {
  const file = args[0];
  if (!file) {
    console.error('Usage: npm run studio:play -- <track.strudel | projects/<name>>');
    process.exit(1);
  }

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
    await Promise.race([studio.close(), new Promise((r) => setTimeout(r, 500))]);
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
  console.log(`Watching ${absPath} for changes... (Ctrl+C or close window to stop)`);
}

async function cmdNew(args: string[]) {
  const rawName = args[0];
  if (!rawName) {
    console.error('Usage: npm run studio:new -- <project-name>');
    process.exit(1);
  }
  const projectsDir = getProjectsDir();
  const project = await createProject(projectsDir, rawName);
  console.log(`Created project: ${path.join(projectsDir, project.name)}`);
  console.log(`Next: npm run studio:play -- ${project.name}`);
}

async function cmdStop() {
  const res = await fetch(`${BASE_URL}/stop`, { method: 'POST' });
  console.log(JSON.stringify(await res.json(), null, 2));
  if (!res.ok) process.exit(1);
}

async function cmdStatus() {
  const res = await fetch(`${BASE_URL}/status`);
  console.log(JSON.stringify(await res.json(), null, 2));
}

const [cmd, ...rest] = process.argv.slice(2);
try {
  if (cmd === 'new') await cmdNew(rest);
  else if (cmd === 'play') await cmdPlay(rest);
  else if (cmd === 'stop') await cmdStop();
  else if (cmd === 'status') await cmdStatus();
  else {
    console.error('Usage: tsx src/server/cli.ts <new <name> | play <path> | stop | status>');
    process.exit(1);
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
