/**
 * Loopback-only Hono control server for AI Music Studio.
 *
 * Serves the built React UI (`dist/`), dynamically exposes local audio samples
 * under `/samples/strudel.json` and `/samples/*`, pushes `play` / `stop`
 * commands to the connected browser engine via SSE (`/events`), and waits for
 * evaluation + audio status acknowledgements via `POST /ack`.
 */
import fs from 'node:fs/promises';
import { watch, type FSWatcher } from 'node:fs';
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
const projectsDir = path.join(rootDir, 'projects');

const AUDIO_EXTS = new Set(['.wav', '.mp3', '.ogg', '.flac', '.m4a', '.webm']);
const AUDIO_MIME: Record<string, string> = {
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.webm': 'audio/webm',
};

/**
 * If `activeFile` lives inside `projects/<name>/...`, returns the project's
 * name and its local `samples/` directory path.
 */
function resolveActiveProjectSamples(activeFile: string | null): { projectName: string; dir: string } | null {
  if (!activeFile) return null;
  const resolved = path.resolve(rootDir, activeFile);
  if (!resolved.startsWith(projectsDir + path.sep)) return null;
  const rel = path.relative(projectsDir, resolved);
  const projectName = rel.split(path.sep)[0];
  if (!projectName || projectName.startsWith('.')) return null;
  return { projectName, dir: path.join(projectsDir, projectName, 'samples') };
}

/** Scans a single samples directory (flat files + 1-level kit folders) into `map`. */
async function scanSampleDir(dir: string, urlPrefix: string, map: SampleMap): Promise<void> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!AUDIO_EXTS.has(ext)) continue;
      map[path.basename(entry.name, ext)] = `${urlPrefix}${entry.name}`;
    } else if (entry.isDirectory()) {
      const files = (await fs.readdir(path.join(dir, entry.name)))
        .filter((f) => !f.startsWith('.') && AUDIO_EXTS.has(path.extname(f).toLowerCase()))
        .sort();
      if (files.length > 0) {
        map[entry.name] = files.map((f) => `${urlPrefix}${entry.name}/${f}`);
      }
    }
  }
}

/**
 * Builds the merged Strudel sample map: shared `samples/` first, then
 * project-local `projects/<name>/samples/` (which overrides shared sounds
 * with the same name).
 */
async function buildSampleMap(baseUrl: string, activeFile: string | null): Promise<SampleMap> {
  const map: SampleMap = { _base: `${baseUrl}/samples/` };
  await scanSampleDir(samplesDir, '', map);
  const project = resolveActiveProjectSamples(activeFile);
  if (project) {
    await scanSampleDir(project.dir, `__project/${project.projectName}/`, map);
  }
  return map;
}

export interface StudioServerOptions {
  host?: string;
  port?: number;
  /** Called when the active browser client disconnects and does not reconnect within a short reload grace period. */
  onClientDisconnect?: () => void;
}

/**
 * Creates the loopback-only Hono studio server with SSE command streaming,
 * workspace `.strudel` file read/save endpoints, and dynamic local sample serving.
 */
export function createStudioServer({ host = '127.0.0.1', port = 4322, onClientDisconnect }: StudioServerOptions = {}) {
  const app = new Hono();
  let client: SSEStreamingApi | null = null;
  const pending = new Map<string, { resolve: (ack: EngineAck) => void; timer: NodeJS.Timeout }>();
  let disconnectTimer: NodeJS.Timeout | null = null;
  let seq = 0;

  const state = {
    connected: false,
    playing: false,
    audioState: 'uninitialized',
    activeFile: null as string | null,
    localSamples: [] as string[],
    error: null as string | null,
  };

  let fileWatcher: FSWatcher | null = null;
  let watchedFile: string | null = null;
  let watchTimer: NodeJS.Timeout | null = null;
  let lastSyncedCode: string | null = null;

  /**
   * Watches the parent directory of `filePath` so atomic IDE saves (write + rename)
   * automatically push updated `.strudel` code to the connected browser editor.
   */
  function watchActiveFile(filePath: string | null) {
    if (filePath === watchedFile) return;
    if (fileWatcher) {
      fileWatcher.close();
      fileWatcher = null;
    }
    if (watchTimer) {
      clearTimeout(watchTimer);
      watchTimer = null;
    }
    watchedFile = filePath;
    if (!filePath) return;

    const dir = path.dirname(filePath);
    const base = path.basename(filePath);
    try {
      fileWatcher = watch(dir, (_event, filename) => {
        if (filename && filename !== base) return;
        if (watchTimer) clearTimeout(watchTimer);
        watchTimer = setTimeout(async () => {
          if (!watchedFile || !client) return;
          try {
            const code = await fs.readFile(watchedFile, 'utf8');
            if (code === lastSyncedCode) return;
            lastSyncedCode = code;
            await sendCommand('play', { code, file: watchedFile });
          } catch {
            // Ignore transient read errors during atomic editor saves.
          }
        }, 150);
      });
    } catch {
      // Directory may not exist; ignore.
    }
  }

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
    if (!client) {
      return Promise.reject(new Error('No browser engine connected. Run studio:start first.'));
    }
    const activeClient = client;
    const id = String(++seq);
    const data = JSON.stringify({ id, ...payload });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Timed out waiting for browser ack on "${event}"`));
      }, timeoutMs);
      pending.set(id, { resolve, timer });
      activeClient.writeSSE({ event, data }).catch(() => {});
    });
  }

  app.get('/samples/strudel.json', async (c) => {
    const map = await buildSampleMap(`http://${host}:${port}`, state.activeFile);
    c.header('Access-Control-Allow-Origin', '*');
    c.header('Cache-Control', 'no-store');
    return c.json(map);
  });

  app.get('/samples/*', async (c) => {
    const rel = decodeURIComponent(c.req.path.slice('/samples/'.length));
    let baseDir = samplesDir;
    let relPath = rel;

    if (rel.startsWith('__project/')) {
      const rest = rel.slice('__project/'.length);
      const slashIdx = rest.indexOf('/');
      if (slashIdx <= 0) return c.text('Not found', 404);
      const projectName = rest.slice(0, slashIdx);
      baseDir = path.resolve(projectsDir, projectName, 'samples');
      if (!baseDir.startsWith(projectsDir + path.sep)) {
        return c.text('Forbidden', 403);
      }
      relPath = rest.slice(slashIdx + 1);
    }

    const filePath = path.resolve(baseDir, relPath);
    if (!filePath.startsWith(baseDir + path.sep)) {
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
      if (disconnectTimer) {
        clearTimeout(disconnectTimer);
        disconnectTimer = null;
      }
      if (client) {
        void client.close();
      }
      client = stream;
      state.connected = true;
      await stream.writeSSE({ event: 'connected', data: '{}' });
      await new Promise<void>((resolve) => {
        stream.onAbort(() => {
          if (client === stream) {
            client = null;
            state.connected = false;
            if (onClientDisconnect) {
              disconnectTimer = setTimeout(() => {
                if (!client) onClientDisconnect();
              }, 1500);
            }
          }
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
    const status: StudioStatus = { ...state };
    return c.json(status);
  });

  app.post('/play', async (c) => {
    const body = await c.req.json<PlayRequest>();
    let code = body.code;
    const resolvedFile = body.file ? path.resolve(body.file) : null;
    if (!code && resolvedFile) {
      code = await fs.readFile(resolvedFile, 'utf8');
    }
    if (!code) {
      return c.json<ErrorResponse>({ ok: false, error: 'Missing "code" or "file"' }, 400);
    }
    // Update activeFile before pushing SSE so `/samples/strudel.json` resolves project-local samples.
    state.activeFile = resolvedFile;
    lastSyncedCode = code;
    watchActiveFile(resolvedFile);
    try {
      const ack = await sendCommand('play', { code, file: resolvedFile });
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
      state.activeFile = target;
      lastSyncedCode = code;
      watchActiveFile(target);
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
    lastSyncedCode = body.code;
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
        watchActiveFile(null);
        if (!server) return resolve();
        if ('closeAllConnections' in server) {
          server.closeAllConnections();
        }
        server.close(() => resolve());
      }),
  };
}
