#!/usr/bin/env node
import { type ChildProcess, spawn } from 'node:child_process';
/**
 * Unified dev runner: starts the Hono API server (`tsx watch`) and Vite UI
 * server (`vite`) together with clean prefixed logs and graceful shutdown.
 *
 * Usage:
 *   npm run dev
 *   npm run dev -- projects/four-on-the-floor
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const SERVER_PORT = Number(process.env.STRUDEL_PORT || 4322);
const UI_PORT = 5173;
const UI_URL = `http://127.0.0.1:${UI_PORT}`;
const SERVER_URL = `http://127.0.0.1:${SERVER_PORT}`;

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/Chromium',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
].filter((p): p is string => Boolean(p));

async function findChrome(): Promise<string | null> {
  for (const candidate of CHROME_CANDIDATES) {
    try {
      await fs.access(candidate);
      return candidate;
    } catch {}
  }
  return null;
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

async function waitForUrl(url: string, timeoutMs = 15000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

function prefixStream(
  stream: NodeJS.ReadableStream | null,
  label: string,
  color: string,
) {
  if (!stream) return;
  let buffer = '';
  stream.on('data', (chunk: Buffer) => {
    buffer += chunk.toString();
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (line.trim().length === 0) continue;
      process.stdout.write(`${color}[${label}]\x1b[0m ${line}\n`);
    }
  });
}

const binExt = process.platform === 'win32' ? '.cmd' : '';
const localBin = (name: string) =>
  path.resolve('node_modules', '.bin', `${name}${binExt}`);

const children: ChildProcess[] = [];
let shuttingDown = false;

const shutdown = (code = 0) => {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (!child.killed) {
      child.kill('SIGTERM');
    }
  }
  setTimeout(() => process.exit(code), 300);
};

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

const serverProc = spawn(localBin('tsx'), ['watch', 'src/backend/dev.ts'], {
  stdio: ['ignore', 'pipe', 'pipe'],
  env: process.env,
});
prefixStream(serverProc.stdout, 'server', '\x1b[36m');
prefixStream(serverProc.stderr, 'server', '\x1b[36m');
children.push(serverProc);

const uiProc = spawn(localBin('vite'), ['--port', String(UI_PORT)], {
  stdio: ['ignore', 'pipe', 'pipe'],
  env: process.env,
});
prefixStream(uiProc.stdout, 'ui', '\x1b[35m');
prefixStream(uiProc.stderr, 'ui', '\x1b[35m');
children.push(uiProc);

serverProc.on('exit', (code) => {
  if (!shuttingDown) {
    console.error(`[dev] server exited unexpectedly (code ${code ?? 'null'})`);
    shutdown(code ?? 1);
  }
});

uiProc.on('exit', (code) => {
  if (!shuttingDown) {
    console.error(`[dev] ui exited unexpectedly (code ${code ?? 'null'})`);
    shutdown(code ?? 1);
  }
});

const targetArg = process.argv[2];
if (targetArg) {
  const absPath = await resolveTrackPath(targetArg);
  await Promise.all([waitForUrl(`${SERVER_URL}/status`), waitForUrl(UI_URL)]);
  const url = `${UI_URL}/?file=${encodeURIComponent(absPath)}`;
  const chromePath = await findChrome();
  if (chromePath) {
    const profileDir = path.join(
      os.tmpdir(),
      'ai-music-studio-chrome-dev-profile',
    );
    const chrome = spawn(
      chromePath,
      [
        `--user-data-dir=${profileDir}`,
        '--autoplay-policy=no-user-gesture-required',
        '--no-first-run',
        '--no-default-browser-check',
        `--app=${url}`,
        '--window-size=1100,720',
      ],
      { stdio: 'ignore' },
    );
    children.push(chrome);
    console.log(`\x1b[32m[dev]\x1b[0m Opened ${url}`);
  } else {
    console.log(`\x1b[32m[dev]\x1b[0m Ready at ${url}`);
  }
}
