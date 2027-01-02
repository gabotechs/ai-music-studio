#!/usr/bin/env node
/**
 * Standalone Hono dev server entrypoint (designed for `tsx watch`).
 *
 * Unlike `studio:play`, this does not shut down when the browser disconnects,
 * so Vite HMR reloads and manual refreshes work seamlessly.
 */
import { DEFAULT_DEV_SERVER_PORT } from '../@common/ports.ts';
import { createStudioServer } from './server.ts';

const HOST = '127.0.0.1';
const PORT = Number(process.env.STRUDEL_PORT || DEFAULT_DEV_SERVER_PORT);

const studio = createStudioServer({ host: HOST, port: PORT });

let shuttingDown = false;
const shutdown = async () => {
  if (shuttingDown) return;
  shuttingDown = true;
  await Promise.race([studio.close(), new Promise((r) => setTimeout(r, 500))]);
  process.exit(0);
};

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());

await studio.start();
console.log(`Hono API server listening on http://${HOST}:${PORT}`);
