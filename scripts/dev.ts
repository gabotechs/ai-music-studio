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
import { Launcher } from 'chrome-launcher';
import {
  DEFAULT_DEV_SERVER_PORT,
  DEFAULT_DEV_UI_PORT,
} from '../src/@common/ports.ts';

const SERVER_PORT = Number(process.env.STRUDEL_PORT || DEFAULT_DEV_SERVER_PORT);
const UI_PORT = DEFAULT_DEV_UI_PORT;
const UI_URL = `http://127.0.0.1:${UI_PORT}`;
const SERVER_URL = `http://127.0.0.1:${SERVER_PORT}`;
const targetArg = process.argv[2];

function resolveCdpPort(): number | null {
  const raw = process.env.STUDIO_CDP_PORT;
  if (raw !== undefined) {
    const parsed = Number(raw);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return targetArg ? 9222 : null;
}

const CDP_PORT = resolveCdpPort();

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

const uiEnv: NodeJS.ProcessEnv = {
  ...process.env,
  ...(CDP_PORT !== null ? { STUDIO_CDP_PORT: String(CDP_PORT) } : {}),
};

const uiProc = spawn(localBin('vite'), ['--port', String(UI_PORT)], {
  stdio: ['ignore', 'pipe', 'pipe'],
  env: uiEnv,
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

if (targetArg) {
  const absPath = await resolveTrackPath(targetArg);
  await Promise.all([waitForUrl(`${SERVER_URL}/status`), waitForUrl(UI_URL)]);
  const url = `${UI_URL}/?file=${encodeURIComponent(absPath)}`;
  const chromePath = Launcher.getFirstInstallation();
  if (chromePath) {
    const profileDir = path.join(
      os.tmpdir(),
      'ai-music-studio-chrome-dev-profile',
    );
    const chromeFlags = [
      `--user-data-dir=${profileDir}`,
      '--autoplay-policy=no-user-gesture-required',
      '--no-first-run',
      '--no-default-browser-check',
      ...(CDP_PORT !== null
        ? [
            `--remote-debugging-port=${CDP_PORT}`,
            '--remote-debugging-address=127.0.0.1',
          ]
        : []),
      `--app=${url}`,
      '--window-size=1100,720',
    ];
    const chrome = spawn(chromePath, chromeFlags, { stdio: 'ignore' });
    children.push(chrome);
    console.log(`\x1b[32m[dev]\x1b[0m Opened ${url}`);
    console.log(`\x1b[32m[dev]\x1b[0m Perf telemetry: ${UI_URL}/__dev/perf`);
    if (CDP_PORT !== null) {
      console.log(
        `\x1b[32m[dev]\x1b[0m Chrome DevTools Protocol: http://127.0.0.1:${CDP_PORT}`,
      );
    }
  } else {
    console.log(`\x1b[32m[dev]\x1b[0m Ready at ${url}`);
  }
} else {
  console.log(`\x1b[32m[dev]\x1b[0m Perf telemetry: ${UI_URL}/__dev/perf`);
}
