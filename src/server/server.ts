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
  CreateProjectRequest,
  CreateProjectResponse,
  DeleteSampleRequest,
  EngineAck,
  ErrorResponse,
  FileResponse,
  PlayCommand,
  PlayRequest,
  ProjectsListResponse,
  ProjectTreeResponse,
  SampleInfo,
  SampleMap,
  SampleScope,
  SaveRequest,
  SaveResponse,
  SaveSampleResponse,
  StopCommand,
  StudioEventName,
  StudioStatus,
  UpdateSampleMetadataRequest,
} from '../shared/protocol.ts';
import { parseSampleYaml, serializeSampleYaml } from '../shared/sampleMetadata.ts';
import { getProjectsDir, getStudioHomeDir } from './paths.ts';
import { createProject, listProjects, ProjectError } from './projects.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..', '..');
const samplesDir = path.join(rootDir, 'samples');
const studioHomeDir = getStudioHomeDir();
const projectsDir = getProjectsDir();

/** Returns true if `target` is inside the studio data directory or the repo workspace. */
function isAllowedWorkspacePath(target: string): boolean {
  return (
    target.startsWith(studioHomeDir + path.sep) ||
    target.startsWith(projectsDir + path.sep) ||
    target.startsWith(rootDir + path.sep)
  );
}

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

/** Scans a samples directory and returns `SampleInfo[]` enriched with `.yaml` metadata. */
async function listSampleInfos(dir: string, urlPrefix: string, scope: SampleScope): Promise<SampleInfo[]> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const infos: Array<SampleInfo & { mtimeMs: number }> = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.') || !entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (!AUDIO_EXTS.has(ext)) continue;

    const id = path.basename(entry.name, ext);
    const audioPath = path.join(dir, entry.name);
    const yamlPath = path.join(dir, `${id}.yaml`);
    let name = id;
    let description = '';
    let hasMetadata = false;
    let version: number | undefined;
    let versions: ReturnType<typeof parseSampleYaml>['versions'];
    let mtimeMs = 0;

    try {
      const stat = await fs.stat(audioPath);
      mtimeMs = stat.mtimeMs;
    } catch {
      // Ignore stat errors
    }

    try {
      const yamlContent = await fs.readFile(yamlPath, 'utf8');
      const parsed = parseSampleYaml(yamlContent, id);
      name = parsed.name || id;
      description = parsed.description;
      version = parsed.version;
      versions = parsed.versions;
      hasMetadata = true;
    } catch {
      // No .yaml sidecar yet
    }

    infos.push({
      id,
      scope,
      url: `/samples/${urlPrefix}${encodeURIComponent(entry.name)}`,
      name,
      description,
      hasMetadata,
      ...(version !== undefined ? { version } : {}),
      ...(versions !== undefined ? { versions } : {}),
      mtimeMs,
    });
  }

  return infos
    .sort((a, b) => b.mtimeMs - a.mtimeMs || a.id.localeCompare(b.id))
    .map(({ mtimeMs: _mtimeMs, ...info }) => info);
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

  app.post('/samples/record', async (c) => {
    const formData = await c.req.formData();
    const audio = formData.get('audio');
    const rawName = String(formData.get('name') ?? '').trim();
    const friendlyName = String(formData.get('friendlyName') ?? rawName).trim();
    const description = String(formData.get('description') ?? '').trim();
    const rawScope = String(formData.get('scope') ?? 'project');

    if (!(audio instanceof File) || audio.size === 0) {
      return c.json<ErrorResponse>({ ok: false, error: 'Missing recorded audio file' }, 400);
    }

    const sanitizedName = rawName
      .replace(/\.wav$/i, '')
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '');

    if (!sanitizedName) {
      return c.json<ErrorResponse>({ ok: false, error: 'Invalid sample name' }, 400);
    }

    const project = resolveActiveProjectSamples(state.activeFile);
    const scope: SampleScope = rawScope === 'project' && project ? 'project' : 'shared';
    const targetDir = scope === 'project' && project ? project.dir : samplesDir;
    const targetFile = path.resolve(targetDir, `${sanitizedName}.wav`);
    const metadataFile = path.resolve(targetDir, `${sanitizedName}.yaml`);

    if (!targetFile.startsWith(targetDir + path.sep)) {
      return c.json<ErrorResponse>({ ok: false, error: 'Refusing to write outside samples directory' }, 403);
    }

    await fs.mkdir(targetDir, { recursive: true });
    const bytes = new Uint8Array(await audio.arrayBuffer());
    await fs.writeFile(targetFile, bytes);

    // Save immutable v1 snapshot in .versions/<id>/v1.wav so edits can always be undone.
    const versionDir = path.join(targetDir, '.versions', sanitizedName);
    await fs.mkdir(versionDir, { recursive: true });
    await fs.writeFile(path.join(versionDir, 'v1.wav'), bytes);

    const createdAt = new Date().toISOString();
    await fs.writeFile(
      metadataFile,
      serializeSampleYaml({
        name: friendlyName || sanitizedName,
        description,
        version: 1,
        versions: [{ version: 1, createdAt, note: 'Original recording' }],
      }),
      'utf8',
    );

    return c.json<SaveSampleResponse>({
      ok: true,
      name: sanitizedName,
      file: targetFile,
      scope,
    });
  });

  app.post('/samples/metadata', async (c) => {
    const body = await c.req.json<UpdateSampleMetadataRequest>();
    const sanitizedId = String(body.id ?? '')
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, '');
    if (!sanitizedId) {
      return c.json<ErrorResponse>({ ok: false, error: 'Invalid sample id' }, 400);
    }

    const project = resolveActiveProjectSamples(state.activeFile);
    const scope: SampleScope = body.scope === 'project' && project ? 'project' : 'shared';
    const targetDir = scope === 'project' && project ? project.dir : samplesDir;
    const metadataFile = path.resolve(targetDir, `${sanitizedId}.yaml`);

    if (!metadataFile.startsWith(targetDir + path.sep)) {
      return c.json<ErrorResponse>({ ok: false, error: 'Refusing to write outside samples directory' }, 403);
    }

    await fs.mkdir(targetDir, { recursive: true });
    let existingVersion: number | undefined;
    let existingVersions: ReturnType<typeof parseSampleYaml>['versions'];
    try {
      const existing = parseSampleYaml(await fs.readFile(metadataFile, 'utf8'), sanitizedId);
      existingVersion = existing.version;
      existingVersions = existing.versions;
    } catch {
      // No existing .yaml sidecar
    }

    await fs.writeFile(
      metadataFile,
      serializeSampleYaml({
        name: String(body.name ?? '').trim() || sanitizedId,
        description: String(body.description ?? '').trim(),
        ...(existingVersion !== undefined ? { version: existingVersion } : {}),
        ...(existingVersions !== undefined ? { versions: existingVersions } : {}),
      }),
      'utf8',
    );

    return c.json({ ok: true });
  });

  app.post('/samples/delete', async (c) => {
    const body = await c.req.json<DeleteSampleRequest>();
    const sanitizedId = String(body.id ?? '')
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, '');
    if (!sanitizedId) {
      return c.json<ErrorResponse>({ ok: false, error: 'Invalid sample id' }, 400);
    }

    const project = resolveActiveProjectSamples(state.activeFile);
    const scope: SampleScope = body.scope === 'project' && project ? 'project' : 'shared';
    const targetDir = scope === 'project' && project ? project.dir : samplesDir;

    let entries;
    try {
      entries = await fs.readdir(targetDir, { withFileTypes: true });
    } catch {
      return c.json<ErrorResponse>({ ok: false, error: 'Samples directory not found' }, 404);
    }

    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      const base = path.basename(entry.name, ext);
      if (base === sanitizedId && (AUDIO_EXTS.has(ext) || ext === '.yaml')) {
        const filePath = path.resolve(targetDir, entry.name);
        if (filePath.startsWith(targetDir + path.sep)) {
          await fs.unlink(filePath).catch(() => {});
        }
      }
    }

    return c.json({ ok: true });
  });

  app.get('/project', async (c) => {
    const project = resolveActiveProjectSamples(state.activeFile);
    const tracks: Array<{ name: string; file: string }> = [];

    if (project) {
      const projectRoot = path.join(projectsDir, project.projectName);
      try {
        const entries = await fs.readdir(projectRoot, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.isFile() && entry.name.endsWith('.strudel')) {
            tracks.push({ name: entry.name, file: path.join(projectRoot, entry.name) });
          }
        }
        tracks.sort((a, b) => a.name.localeCompare(b.name));
      } catch {
        // Ignore if project directory is missing
      }
    }

    const [projectSamples, sharedSamples] = await Promise.all([
      project
        ? listSampleInfos(project.dir, `__project/${project.projectName}/`, 'project')
        : Promise.resolve([]),
      listSampleInfos(samplesDir, '', 'shared'),
    ]);

    return c.json<ProjectTreeResponse>({
      ok: true,
      projectName: project?.projectName ?? null,
      tracks,
      projectSamples,
      sharedSamples,
    });
  });

  app.get('/projects', async (c) => {
    const projects = await listProjects(projectsDir);
    const activeProject = resolveActiveProjectSamples(state.activeFile)?.projectName ?? null;
    c.header('Cache-Control', 'no-store');
    return c.json<ProjectsListResponse>({
      ok: true,
      activeProject,
      projects,
    });
  });

  app.post('/projects', async (c) => {
    const body = await c.req.json<CreateProjectRequest>();
    try {
      const project = await createProject(projectsDir, String(body.name ?? ''));
      return c.json<CreateProjectResponse>({ ok: true, project }, 201);
    } catch (err) {
      if (err instanceof ProjectError) {
        return c.json<ErrorResponse>({ ok: false, error: err.message }, err.status);
      }
      return c.json<ErrorResponse>(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        500,
      );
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
    const activeProject = resolveActiveProjectSamples(state.activeFile)?.projectName ?? null;
    const status: StudioStatus = { ...state, activeProject, projectsDir };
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
    if (!isAllowedWorkspacePath(target)) {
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
    if (!isAllowedWorkspacePath(target)) {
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
