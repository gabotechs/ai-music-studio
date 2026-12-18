/**
 * Loopback-only Hono control server for AI Music Studio.
 *
 * Serves the built React UI (`dist/`), dynamically exposes local audio samples
 * under `/samples/strudel.json` and `/samples/*`, pushes `play` / `stop`
 * commands to the connected browser engine via SSE (`/events`), and waits for
 * evaluation + audio status acknowledgements via `POST /ack`.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Hono } from 'hono';
import { streamSSE, type SSEStreamingApi } from 'hono/streaming';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import type {
  EngineAck,
  ErrorResponse,
  FileResponse,
  PlayCommand,
  PlayRequest,
  SampleMap,
  SaveRequest,
  SaveResponse,
  StopCommand,
  StudioEventName,
  StudioStatus,
} from '../shared/protocol.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..', '..');
const samplesDir = path.join(rootDir, 'samples');

const AUDIO_EXTS = new Set(['.wav', '.mp3', '.ogg', '.flac', '.m4a', '.webm']);
const AUDIO_MIME: Record<string, string> = {
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.webm': 'audio/webm',
};

async function buildSampleMap(baseUrl: string): Promise<SampleMap> {
  const map: SampleMap = { _base: `${baseUrl}/samples/` };
  let entries;
  try {
    entries = await fs.readdir(samplesDir, { withFileTypes: true });
  } catch {
    return map;
  }

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!AUDIO_EXTS.has(ext)) continue;
      map[path.basename(entry.name, ext)] = entry.name;
    } else if (entry.isDirectory()) {
      const files = (await fs.readdir(path.join(samplesDir, entry.name)))
        .filter((f) => !f.startsWith('.') && AUDIO_EXTS.has(path.extname(f).toLowerCase()))
        .sort();
      if (files.length > 0) {
        map[entry.name] = files.map((f) => `${entry.name}/${f}`);
      }
    }
  }
  return map;
}

/**
 * Creates the loopback-only Hono studio server with SSE command streaming,
 * workspace `.strudel` file read/save endpoints, and dynamic local sample serving.
 */
export function createStudioServer({ host = '127.0.0.1', port = 4322 } = {}) {
  const app = new Hono();
  const clients = new Set<SSEStreamingApi>();
  const pending = new Map<string, { resolve: (ack: EngineAck) => void; timer: NodeJS.Timeout }>();
  let seq = 0;

  const state = {
    connected: false,
    playing: false,
    audioState: 'uninitialized',
    activeFile: null as string | null,
    revision: 0,
    localSamples: [] as string[],
    error: null as string | null,
  };

  function sendCommand(
    event: Extract<StudioEventName, 'play'>,
    payload: Omit<PlayCommand, 'id'>,
    timeoutMs?: number,
  ): Promise<EngineAck>;
  function sendCommand(
    event: Extract<StudioEventName, 'stop'>,
    payload: Omit<StopCommand, 'id'>,
    timeoutMs?: number,
  ): Promise<EngineAck>;
  function sendCommand(
    event: StudioEventName,
    payload: Record<string, unknown>,
    timeoutMs = 10000,
  ): Promise<EngineAck> {
    if (clients.size === 0) {
      return Promise.reject(new Error('No browser engine connected. Run studio:start first.'));
    }
    const id = String(++seq);
    const data = JSON.stringify({ id, ...payload });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Timed out waiting for browser ack on "${event}"`));
      }, timeoutMs);
      pending.set(id, { resolve, timer });
      for (const stream of clients) {
        stream.writeSSE({ event, data }).catch(() => {});
      }
    });
  }

  app.get('/samples/strudel.json', async (c) => {
    const map = await buildSampleMap(`http://${host}:${port}`);
    c.header('Access-Control-Allow-Origin', '*');
    c.header('Cache-Control', 'no-store');
    return c.json(map);
  });

  app.get('/samples/*', async (c) => {
    const rel = decodeURIComponent(c.req.path.slice('/samples/'.length));
    const filePath = path.resolve(samplesDir, rel);
    if (!filePath.startsWith(samplesDir + path.sep)) {
      return c.text('Forbidden', 403);
    }
    try {
      const content = await fs.readFile(filePath);
      const ext = path.extname(filePath).toLowerCase();
      return c.body(content, 200, {
        'Content-Type': AUDIO_MIME[ext] || 'application/octet-stream',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store',
      });
    } catch {
      return c.text('Not found', 404);
    }
  });

  app.get('/events', (c) =>
    streamSSE(c, async (stream) => {
      clients.add(stream);
      state.connected = true;
      await stream.writeSSE({ event: 'connected', data: '{}' });
      await new Promise<void>((resolve) => {
        stream.onAbort(() => {
          clients.delete(stream);
          state.connected = clients.size > 0;
          resolve();
        });
      });
    }),
  );

  app.post('/ack', async (c) => {
    const ack = await c.req.json<EngineAck>();
    if (ack.audioState) state.audioState = ack.audioState;
    if (typeof ack.playing === 'boolean') state.playing = ack.playing;
    if (ack.activeFile !== undefined) state.activeFile = ack.activeFile;
    if (typeof ack.revision === 'number') state.revision = ack.revision;
    if (ack.localSamples) state.localSamples = ack.localSamples;
    state.error = ack.ok ? null : (ack.error || 'Unknown error');

    const entry = pending.get(ack.id);
    if (entry) {
      clearTimeout(entry.timer);
      pending.delete(ack.id);
      entry.resolve(ack);
    }
    return c.json({ ok: true });
  });

  app.get('/status', (c) => {
    const status: StudioStatus = { ...state, clients: clients.size };
    return c.json(status);
  });

  app.post('/play', async (c) => {
    const body = await c.req.json<PlayRequest>();
    let code = body.code;
    if (!code && body.file) {
      code = await fs.readFile(path.resolve(body.file), 'utf8');
    }
    if (!code) {
      return c.json<ErrorResponse>({ ok: false, error: 'Missing "code" or "file"' }, 400);
    }
    try {
      const ack = await sendCommand('play', { code, file: body.file || null });
      return c.json(ack, ack.ok ? 200 : 422);
    } catch (err) {
      return c.json<ErrorResponse>({ ok: false, error: err instanceof Error ? err.message : String(err) }, 500);
    }
  });

  app.post('/stop', async (c) => {
    try {
      const ack = await sendCommand('stop', {}, 5000);
      return c.json(ack, ack.ok ? 200 : 500);
    } catch (err) {
      return c.json<ErrorResponse>({ ok: false, error: err instanceof Error ? err.message : String(err) }, 500);
    }
  });

  app.get('/file', async (c) => {
    const reqPath = c.req.query('path');
    if (!reqPath) {
      return c.json<ErrorResponse>({ ok: false, error: 'Missing "path" query parameter' }, 400);
    }
    const target = path.resolve(rootDir, reqPath);
    if (!target.startsWith(rootDir + path.sep)) {
      return c.json<ErrorResponse>({ ok: false, error: 'Refusing to read outside the studio workspace' }, 403);
    }
    try {
      const code = await fs.readFile(target, 'utf8');
      return c.json<FileResponse>({ ok: true, file: target, code });
    } catch {
      return c.json<ErrorResponse>({ ok: false, error: 'File not found' }, 404);
    }
  });

  app.post('/save', async (c) => {
    const body = await c.req.json<SaveRequest>();
    if (!body.file || typeof body.code !== 'string') {
      return c.json<ErrorResponse>({ ok: false, error: 'Missing "file" or "code"' }, 400);
    }
    const target = path.resolve(body.file);
    if (!target.startsWith(rootDir + path.sep)) {
      return c.json<ErrorResponse>({ ok: false, error: 'Refusing to write outside the studio workspace' }, 403);
    }
    await fs.writeFile(target, body.code, 'utf8');
    return c.json<SaveResponse>({ ok: true, file: target });
  });

  // Serve built React app from dist/
  app.use('/*', serveStatic({ root: './dist' }));

  let server: ReturnType<typeof serve> | null = null;
  return {
    start: () =>
      new Promise<{ host: string; port: number }>((resolve) => {
        server = serve({ fetch: app.fetch, hostname: host, port }, () => resolve({ host, port }));
      }),
    close: () =>
      new Promise<void>((resolve) => {
        if (!server) return resolve();
        server.close(() => resolve());
      }),
  };
}
