#!/usr/bin/env node
/**
 * CLI controller for the AI Music Studio local Strudel runtime.
 *
 * Commands:
 *   start [--headless]  Start the Hono loopback server and launch Chrome with autoplay enabled.
 *   play <file>         Send a `.strudel` file to the running engine for live evaluation.
 *   stop                Silence playback (`hush()`).
 *   status              Query connection, playback, and Web Audio state.
 */
import fs from 'node:fs/promises';
import { watch } from 'node:fs';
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

async function waitForConnection(timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE_URL}/status`);
      const data = (await res.json()) as StudioStatus;
      if (data.connected && data.audioState !== 'uninitialized') {
        return data;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Timed out waiting for browser engine to connect.');
}

async function cmdStart(args: string[]) {
  const headless = args.includes('--headless');
  const chromePath = await findChrome();
  const profileDir = path.join(os.tmpdir(), 'ai-music-studio-chrome-profile');

  const studio = createStudioServer({ host: HOST, port: PORT });
  await studio.start();
  console.log(`AI Music Studio server listening on ${BASE_URL}`);

  const chromeArgs = [
    `--user-data-dir=${profileDir}`,
    '--autoplay-policy=no-user-gesture-required',
    '--no-first-run',
    '--no-default-browser-check',
  ];
  if (headless) {
    chromeArgs.push('--headless=new', BASE_URL);
  } else {
    chromeArgs.push(`--app=${BASE_URL}`, '--window-size=860,600');
  }

  const chrome = spawn(chromePath, chromeArgs, { stdio: 'ignore' });

  const shutdown = async () => {
    chrome.kill('SIGTERM');
    await studio.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  const status = await waitForConnection();
  console.log(`Engine connected (audioState=${status.audioState}, headless=${headless})`);
}

async function cmdPlay(args: string[]) {
  const file = args[0];
  if (!file) {
    console.error('Usage: npm run studio:play -- <track.strudel>');
    process.exit(1);
  }
  const absPath = path.resolve(file);
  const code = await fs.readFile(absPath, 'utf8');
  const body: PlayRequest = { code, file: absPath };
  const res = await fetch(`${BASE_URL}/play`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  console.log(JSON.stringify(data, null, 2));
  if (!res.ok) process.exit(1);
}

async function cmdWatch(args: string[]) {
  const file = args[0];
  if (!file) {
    console.error('Usage: npm run studio:watch -- <track.strudel>');
    process.exit(1);
  }
  const absPath = path.resolve(file);
  let lastCode = '';
  let timer: NodeJS.Timeout | null = null;

  async function push() {
    try {
      const code = await fs.readFile(absPath, 'utf8');
      if (code === lastCode) return;
      lastCode = code;
      const res = await fetch(`${BASE_URL}/play`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, file: absPath }),
      });
      const data = await res.json();
      console.log(`[${new Date().toLocaleTimeString()}]`, JSON.stringify(data));
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
    }
  }

  await push();
  console.log(`Watching ${absPath} for changes...`);
  watch(absPath, () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(push, 150);
  });
}

async function cmdStop() {
  const res = await fetch(`${BASE_URL}/stop`, { method: 'POST' });
  const data = await res.json();
  console.log(JSON.stringify(data, null, 2));
  if (!res.ok) process.exit(1);
}

async function cmdStatus() {
  const res = await fetch(`${BASE_URL}/status`);
  const data = await res.json();
  console.log(JSON.stringify(data, null, 2));
}

const [cmd, ...rest] = process.argv.slice(2);
try {
  if (cmd === 'start') await cmdStart(rest);
  else if (cmd === 'play') await cmdPlay(rest);
  else if (cmd === 'watch') await cmdWatch(rest);
  else if (cmd === 'stop') await cmdStop();
  else if (cmd === 'status') await cmdStatus();
  else {
    console.error('Usage: tsx server/cli.ts <start [--headless] | play <file> | watch <file> | stop | status>');
    process.exit(1);
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
