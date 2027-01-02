import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { getChromePath } from 'chrome-launcher';
import type { Command } from 'commander';
import type { StudioStatus } from '../../@common/protocol.ts';
import { createStudioServer } from '../../backend/server.ts';
import { BASE_URL, HOST, PORT, resolveTrackPath } from '../@common/config.ts';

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

export async function launchStudio(file?: string): Promise<void> {
  const absPath = file ? await resolveTrackPath(file) : null;
  const chromePath = getChromePath();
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

  const appUrl = absPath
    ? `${BASE_URL}/?file=${encodeURIComponent(absPath)}`
    : `${BASE_URL}/`;

  chrome = spawn(
    chromePath,
    [
      `--user-data-dir=${profileDir}`,
      '--autoplay-policy=no-user-gesture-required',
      '--no-first-run',
      '--no-default-browser-check',
      `--app=${appUrl}`,
      '--window-size=860,600',
    ],
    { stdio: 'ignore' },
  );
  chrome.on('exit', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());

  const status = await waitForConnection();
  console.log(`Engine connected (audioState=${status.audioState})`);
  if (absPath) {
    console.log(
      `Loaded ${absPath} (press Play in the studio to start playback)`,
    );
    console.log(
      `Watching ${absPath} for changes... (Ctrl+C or close window to stop)`,
    );
  } else {
    console.log('Studio ready (Ctrl+C or close window to stop)');
  }
}

export function registerPlayCommand(program: Command): void {
  program
    .command('play <path>')
    .description('Start the studio (1:1 server + browser) and load a track')
    .action(async (file: string) => {
      await launchStudio(file);
    });
}
