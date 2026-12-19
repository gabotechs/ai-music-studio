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
    if ((await fs.stat(absPath)).isDirectory()) {
      return path.join(absPath, 'track.strudel');
    }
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
      `--app=${BASE_URL}`,
      '--window-size=860,600',
    ],
    { stdio: 'ignore' },
  );
  chrome.on('exit', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());

  const status = await waitForConnection();
  console.log(`Engine connected (audioState=${status.audioState})`);

  const code = await fs.readFile(absPath, 'utf8');
  const body: PlayRequest = { code, file: absPath };
  const res = await fetch(`${BASE_URL}/play`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  console.log(`[${new Date().toLocaleTimeString()}]`, JSON.stringify(await res.json()));
  console.log(`Watching ${absPath} for changes... (Ctrl+C or close window to stop)`);
}

async function cmdNew(args: string[]) {
  const rawName = args[0];
  if (!rawName) {
    console.error('Usage: npm run studio:new -- <project-name>');
    process.exit(1);
  }
  const slug = rawName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!slug) {
    console.error(`Invalid project name: "${rawName}"`);
    process.exit(1);
  }

  const projectDir = path.resolve('projects', slug);
  try {
    await fs.access(projectDir);
    console.error(`Project already exists: ${projectDir}`);
    process.exit(1);
  } catch {}

  await fs.mkdir(path.join(projectDir, 'samples'), { recursive: true });
  await fs.writeFile(path.join(projectDir, 'samples', '.gitkeep'), '', 'utf8');
  await fs.writeFile(
    path.join(projectDir, 'track.strudel'),
    `// ${slug} — AI Music Studio project\nsetcpm(120 / 4)\n\nstack(\n  // Kick\n  note("c2*4").s("sine").penv(24).pdecay(0.06).decay(0.2).sustain(0).gain(0.75),\n  // Hats\n  s("white*8").hpf(7000).decay(0.04).sustain(0).gain(0.1),\n  // Chords\n  note("<[c3,eb3,g3,bb3] [ab2,c3,eb3,g3]>")\n    .s("sawtooth")\n    .lpf(900)\n    .attack(0.02)\n    .decay(0.4)\n    .sustain(0.3)\n    .release(0.3)\n    .gain(0.2)\n)\n`,
    'utf8',
  );
  await fs.writeFile(
    path.join(projectDir, 'notes.md'),
    `# ${slug}\n\n- **BPM:** 120\n- **Key:** C minor\n- **Notes:** Add arrangement ideas, sample references, and mix notes here.\n`,
    'utf8',
  );

  console.log(`Created project: projects/${slug}/`);
  console.log(`Next: npm run studio:play -- projects/${slug}`);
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
