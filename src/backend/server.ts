/**
 * Loopback-only Hono control server for AI Music Studio.
 *
 * Serves the built React UI (`dist/frontend/`) and standalone offline renderer
 * (`dist/offline-renderer/`), dynamically exposes local audio samples
 * under `/samples/strudel.json` and `/samples/*`, pushes `play` / `stop`
 * commands to the connected browser engine via SSE (`/events`), and waits for
 * evaluation + audio status acknowledgements via `POST /ack`.
 */

import { type ChildProcess, spawn } from 'node:child_process';
import { type FSWatcher, watch } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { type SSEStreamingApi, streamSSE } from 'hono/streaming';
import {
  type CreateProjectRequest,
  type CreateProjectResponse,
  DEFAULT_RENDER_DURATION_SEC,
  type DeleteProjectResponse,
  type DeleteSampleRequest,
  type EngineAck,
  type ErrorResponse,
  type FileResponse,
  MAX_PREROLL_BARS,
  MAX_RENDER_DURATION_SEC,
  MIN_RENDER_DURATION_SEC,
  type PlayCommand,
  type PlayRequest,
  type ProjectsListResponse,
  type ProjectTreeResponse,
  type RenameProjectRequest,
  type RenameProjectResponse,
  type RenderJob,
  type RenderMeta,
  type RenderRequest,
  type SampleInfo,
  type SampleMap,
  type SampleScope,
  type SaveRequest,
  type SaveResponse,
  type SaveSampleResponse,
  type SetSampleVersionRequest,
  type StopCommand,
  type StudioEventName,
  type StudioStatus,
  type UpdateSampleMetadataRequest,
} from '../shared/protocol.ts';
import { parseSampleYaml } from '../shared/sampleMetadata.ts';
import { findChrome } from './chrome.ts';
import { getStudioHomeDir } from './paths.ts';
import {
  createProject,
  deleteProject,
  listProjects,
  ProjectError,
  renameProject,
} from './projects.ts';
import { parseRenderMetaHeader, parseStemList } from './renderOptions.ts';
import {
  deleteSample as deleteStoredSample,
  initSample,
  sanitizeSampleId,
  setActiveSampleVersion,
  updateSampleMetadata as updateStoredSampleMetadata,
} from './sampleStore.ts';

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

/** Scans a single samples directory (flat files + versioned `.yaml` + 1-level kit folders) into `map`. */
async function scanSampleDir(
  dir: string,
  urlPrefix: string,
  map: SampleMap,
): Promise<void> {
  const entries = await fs
    .readdir(dir, { withFileTypes: true })
    .catch(() => null);
  if (!entries) {
    return;
  }

  const claimedFiles = new Set<string>();

  // 1. Register versioned samples from `<id>.yaml` first so Strudel loads the active version's `.wav`.
  for (const entry of entries) {
    if (entry.name.startsWith('.') || !entry.isFile()) continue;
    if (path.extname(entry.name).toLowerCase() !== '.yaml') continue;
    const id = path.basename(entry.name, '.yaml');
    try {
      const parsed = parseSampleYaml(
        await fs.readFile(path.join(dir, entry.name), 'utf8'),
        id,
      );
      if (parsed.versions && parsed.versions.length > 0) {
        for (const v of parsed.versions) {
          if (v.path) claimedFiles.add(v.path);
        }
        const active =
          parsed.versions.find((v) => v.version === parsed.version) ??
          parsed.versions[parsed.versions.length - 1];
        if (active?.path) {
          map[id] = `${urlPrefix}${active.path}`;
        }
      }
    } catch {
      // Ignore malformed yaml
    }
  }

  // 2. Register remaining unversioned audio files and kit folders.
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    if (entry.isFile()) {
      if (claimedFiles.has(entry.name)) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!AUDIO_EXTS.has(ext)) continue;
      const id = path.basename(entry.name, ext);
      if (!(id in map)) {
        map[id] = `${urlPrefix}${entry.name}`;
      }
    } else if (entry.isDirectory()) {
      const files = (await fs.readdir(path.join(dir, entry.name)))
        .filter(
          (f) =>
            !f.startsWith('.') && AUDIO_EXTS.has(path.extname(f).toLowerCase()),
        )
        .sort();
      if (files.length > 0) {
        map[entry.name] = files.map((f) => `${urlPrefix}${entry.name}/${f}`);
      }
    }
  }
}

/** Scans a samples directory and returns `SampleInfo[]` enriched with `.yaml` metadata. */
async function listSampleInfos(
  dir: string,
  urlPrefix: string,
  scope: SampleScope,
): Promise<SampleInfo[]> {
  const entries = await fs
    .readdir(dir, { withFileTypes: true })
    .catch(() => null);
  if (!entries) {
    return [];
  }

  const infos: Array<SampleInfo & { mtimeMs: number }> = [];
  const claimedFiles = new Set<string>();
  const seenIds = new Set<string>();

  // 1. Versioned samples declared via `<id>.yaml`
  for (const entry of entries) {
    if (entry.name.startsWith('.') || !entry.isFile()) continue;
    if (path.extname(entry.name).toLowerCase() !== '.yaml') continue;
    const id = path.basename(entry.name, '.yaml');
    try {
      const parsed = parseSampleYaml(
        await fs.readFile(path.join(dir, entry.name), 'utf8'),
        id,
      );
      if (!parsed.versions || parsed.versions.length === 0) continue;
      for (const v of parsed.versions) {
        if (v.path) claimedFiles.add(v.path);
      }
      const active =
        parsed.versions.find((v) => v.version === parsed.version) ??
        parsed.versions[parsed.versions.length - 1];
      if (!active?.path) continue;

      let mtimeMs = 0;
      try {
        const stat = await fs.stat(path.resolve(dir, active.path));
        mtimeMs = stat.mtimeMs;
      } catch {
        // Ignore stat errors
      }

      seenIds.add(id);
      infos.push({
        id,
        scope,
        url: `/samples/${urlPrefix}${encodeURIComponent(active.path)}`,
        name: parsed.name || id,
        description: parsed.description,
        hasMetadata: true,
        ...(parsed.version !== undefined ? { version: parsed.version } : {}),
        versions: parsed.versions,
        mtimeMs,
      });
    } catch {
      // Ignore malformed yaml
    }
  }

  // 2. Unversioned audio files
  for (const entry of entries) {
    if (entry.name.startsWith('.') || !entry.isFile()) continue;
    if (claimedFiles.has(entry.name)) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (!AUDIO_EXTS.has(ext)) continue;

    const id = path.basename(entry.name, ext);
    if (seenIds.has(id)) continue;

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
async function buildSampleMap(
  baseUrl: string,
  project: { projectName: string; dir: string } | null,
): Promise<SampleMap> {
  const map: SampleMap = { _base: `${baseUrl}/samples/` };
  await scanSampleDir(samplesDir, '', map);
  if (project) {
    await scanSampleDir(project.dir, `__project/${project.projectName}/`, map);
  }
  return map;
}

export interface StudioServerOptions {
  host?: string;
  port?: number;
  /** Override the studio data directory (useful for isolated tests). */
  studioHomeDir?: string;
  /** Called when the active browser client disconnects and does not reconnect within a short reload grace period. */
  onClientDisconnect?: () => void;
}

/**
 * Creates the loopback-only Hono studio server with SSE command streaming,
 * workspace `.strudel` file read/save endpoints, and dynamic local sample serving.
 */
export function createStudioServer({
  host = '127.0.0.1',
  port = 4322,
  studioHomeDir,
  onClientDisconnect,
}: StudioServerOptions = {}) {
  const resolvedStudioHomeDir = studioHomeDir
    ? path.resolve(studioHomeDir)
    : getStudioHomeDir();
  const projectsDir = path.join(resolvedStudioHomeDir, 'projects');

  /** Returns true if `target` is inside the studio data directory or the repo workspace. */
  function isAllowedWorkspacePath(target: string): boolean {
    return (
      target.startsWith(resolvedStudioHomeDir + path.sep) ||
      target.startsWith(projectsDir + path.sep) ||
      target.startsWith(rootDir + path.sep)
    );
  }

  /**
   * If `activeFile` lives inside `projects/<name>/...`, returns the project's
   * name and its local `samples/` directory path.
   */
  function resolveActiveProjectSamples(
    activeFile: string | null,
  ): { projectName: string; dir: string } | null {
    if (!activeFile) return null;
    const resolved = path.resolve(rootDir, activeFile);
    if (!resolved.startsWith(projectsDir + path.sep)) return null;
    const rel = path.relative(projectsDir, resolved);
    const projectName = rel.split(path.sep)[0];
    if (!projectName || projectName.startsWith('.')) return null;
    return { projectName, dir: path.join(projectsDir, projectName, 'samples') };
  }

  const app = new Hono();
  let client: SSEStreamingApi | null = null;
  const pending = new Map<
    string,
    { resolve: (ack: EngineAck) => void; timer: NodeJS.Timeout }
  >();
  const pendingRenders = new Map<
    string,
    {
      job: RenderJob;
      resolve: (result: { wav: ArrayBuffer; meta?: RenderMeta }) => void;
      reject: (err: Error) => void;
      timer: NodeJS.Timeout;
    }
  >();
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
      return Promise.reject(
        new Error('No browser engine connected. Run studio:start first.'),
      );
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

  function broadcast(
    event: StudioEventName,
    payload: Record<string, unknown>,
  ): void {
    if (!client) return;
    client.writeSSE({ event, data: JSON.stringify(payload) }).catch(() => {});
  }

  app.get('/samples/strudel.json', async (c) => {
    const renderId = c.req.query('renderId');
    const activeFile = renderId
      ? (pendingRenders.get(renderId)?.job.file ?? null)
      : state.activeFile;
    const map = await buildSampleMap(
      `http://${host}:${port}`,
      resolveActiveProjectSamples(activeFile),
    );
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
      return c.json<ErrorResponse>(
        { ok: false, error: 'Missing recorded audio file' },
        400,
      );
    }

    const sanitizedName = sanitizeSampleId(rawName);
    if (!sanitizedName) {
      return c.json<ErrorResponse>(
        { ok: false, error: 'Invalid sample name' },
        400,
      );
    }

    const project = resolveActiveProjectSamples(state.activeFile);
    const scope: SampleScope =
      rawScope === 'project' && project ? 'project' : 'shared';
    const targetDir = scope === 'project' && project ? project.dir : samplesDir;

    const bytes = new Uint8Array(await audio.arrayBuffer());
    const tmpDir = await fs.mkdtemp(
      path.join(os.tmpdir(), 'ai-music-studio-upload-'),
    );
    const tmpWav = path.join(tmpDir, `${sanitizedName}.wav`);
    try {
      await fs.writeFile(tmpWav, bytes);
      const res = await initSample({
        samplesDir: targetDir,
        name: sanitizedName,
        wavPath: tmpWav,
        displayName: friendlyName || sanitizedName,
        description,
        revisionDescription: 'Original recording',
      });
      broadcast('samples-changed', { ts: Date.now() });
      return c.json<SaveSampleResponse>({
        ok: true,
        name: res.id,
        file: res.file,
        scope,
      });
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  app.post('/samples/metadata', async (c) => {
    const body = await c.req.json<UpdateSampleMetadataRequest>();
    const sanitizedId = sanitizeSampleId(String(body.id ?? ''));
    if (!sanitizedId) {
      return c.json<ErrorResponse>(
        { ok: false, error: 'Invalid sample id' },
        400,
      );
    }

    const project = resolveActiveProjectSamples(state.activeFile);
    const scope: SampleScope =
      body.scope === 'project' && project ? 'project' : 'shared';
    const targetDir = scope === 'project' && project ? project.dir : samplesDir;

    await updateStoredSampleMetadata({
      samplesDir: targetDir,
      id: sanitizedId,
      name: String(body.name ?? '').trim() || sanitizedId,
      description: String(body.description ?? '').trim(),
    });

    broadcast('samples-changed', { ts: Date.now() });
    return c.json({ ok: true });
  });

  app.post('/samples/delete', async (c) => {
    const body = await c.req.json<DeleteSampleRequest>();
    const sanitizedId = sanitizeSampleId(String(body.id ?? ''));
    if (!sanitizedId) {
      return c.json<ErrorResponse>(
        { ok: false, error: 'Invalid sample id' },
        400,
      );
    }

    const project = resolveActiveProjectSamples(state.activeFile);
    const scope: SampleScope =
      body.scope === 'project' && project ? 'project' : 'shared';
    const targetDir = scope === 'project' && project ? project.dir : samplesDir;

    await deleteStoredSample(targetDir, sanitizedId);

    broadcast('samples-changed', { ts: Date.now() });
    return c.json({ ok: true });
  });

  app.post('/samples/notify', (c) => {
    broadcast('samples-changed', { ts: Date.now() });
    return c.json({ ok: true });
  });

  app.post('/samples/version', async (c) => {
    const body = await c.req.json<SetSampleVersionRequest>();
    const sanitizedId = sanitizeSampleId(String(body.id ?? ''));
    const version = Number(body.version);
    if (!sanitizedId || !Number.isInteger(version) || version < 1) {
      return c.json<ErrorResponse>(
        { ok: false, error: 'Invalid sample id or version' },
        400,
      );
    }

    const project = resolveActiveProjectSamples(state.activeFile);
    const scope: SampleScope =
      body.scope === 'project' && project ? 'project' : 'shared';
    const targetDir = scope === 'project' && project ? project.dir : samplesDir;

    try {
      const res = await setActiveSampleVersion({
        samplesDir: targetDir,
        id: sanitizedId,
        version,
      });
      broadcast('samples-changed', { ts: Date.now() });
      return c.json({ ok: true, ...res });
    } catch (err) {
      return c.json<ErrorResponse>(
        {
          ok: false,
          error:
            err instanceof Error ? err.message : 'Failed to switch version',
        },
        400,
      );
    }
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
            tracks.push({
              name: entry.name,
              file: path.join(projectRoot, entry.name),
            });
          }
        }
        tracks.sort((a, b) => a.name.localeCompare(b.name));
      } catch {
        // Ignore if project directory is missing
      }
    }

    const [projectSamples, sharedSamples] = await Promise.all([
      project
        ? listSampleInfos(
            project.dir,
            `__project/${project.projectName}/`,
            'project',
          )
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
    const activeProject =
      resolveActiveProjectSamples(state.activeFile)?.projectName ?? null;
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
        return c.json<ErrorResponse>(
          { ok: false, error: err.message },
          err.status,
        );
      }
      return c.json<ErrorResponse>(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        500,
      );
    }
  });

  app.patch('/projects/:name', async (c) => {
    const currentName = c.req.param('name');
    const body = await c.req.json<RenameProjectRequest>();
    const activeProject = resolveActiveProjectSamples(state.activeFile);
    const isActive = activeProject?.projectName === currentName;
    const prevActiveFile = state.activeFile;

    if (isActive) {
      watchActiveFile(null);
    }

    try {
      const project = await renameProject(
        projectsDir,
        currentName,
        String(body.name ?? ''),
      );
      if (isActive && prevActiveFile) {
        const rel = path.relative(
          path.join(projectsDir, currentName),
          path.resolve(rootDir, prevActiveFile),
        );
        const nextActiveFile = path.join(projectsDir, project.name, rel);
        state.activeFile = nextActiveFile;
        watchActiveFile(nextActiveFile);
        broadcast('samples-changed', { ts: Date.now() });
      }
      return c.json<RenameProjectResponse>({
        ok: true,
        previousName: currentName,
        project,
        activeFile: state.activeFile,
      });
    } catch (err) {
      if (isActive && prevActiveFile) {
        watchActiveFile(prevActiveFile);
      }
      if (err instanceof ProjectError) {
        return c.json<ErrorResponse>(
          { ok: false, error: err.message },
          err.status,
        );
      }
      return c.json<ErrorResponse>(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        500,
      );
    }
  });

  app.delete('/projects/:name', async (c) => {
    const name = c.req.param('name');
    const activeProject = resolveActiveProjectSamples(state.activeFile);
    const isActive = activeProject?.projectName === name;
    const prevActiveFile = state.activeFile;

    if (isActive) {
      watchActiveFile(null);
    }

    try {
      await deleteProject(projectsDir, name);
      if (isActive) {
        state.activeFile = null;
        lastSyncedCode = null;
        broadcast('samples-changed', { ts: Date.now() });
      }
      return c.json<DeleteProjectResponse>({
        ok: true,
        deleted: name,
        activeFile: state.activeFile,
      });
    } catch (err) {
      if (isActive && prevActiveFile) {
        watchActiveFile(prevActiveFile);
      }
      if (err instanceof ProjectError) {
        return c.json<ErrorResponse>(
          { ok: false, error: err.message },
          err.status,
        );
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
    state.error = ack.ok ? null : ack.error || 'Unknown error';

    const entry = pending.get(ack.id);
    if (entry) {
      clearTimeout(entry.timer);
      pending.delete(ack.id);
      entry.resolve(ack);
    }
    return c.json({ ok: true });
  });

  app.get('/status', (c) => {
    const activeProject =
      resolveActiveProjectSamples(state.activeFile)?.projectName ?? null;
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
      return c.json<ErrorResponse>(
        { ok: false, error: 'Missing "code" or "file"' },
        400,
      );
    }
    // Update activeFile before pushing SSE so `/samples/strudel.json` resolves project-local samples.
    state.activeFile = resolvedFile;
    lastSyncedCode = code;
    watchActiveFile(resolvedFile);
    try {
      const ack = await sendCommand('play', { code, file: resolvedFile });
      return c.json(ack, ack.ok ? 200 : 422);
    } catch (err) {
      return c.json<ErrorResponse>(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        500,
      );
    }
  });

  app.post('/stop', async (c) => {
    try {
      const ack = await sendCommand('stop', {}, 5000);
      return c.json(ack, ack.ok ? 200 : 500);
    } catch (err) {
      return c.json<ErrorResponse>(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        500,
      );
    }
  });

  app.post('/render', async (c) => {
    const body = await c.req.json<RenderRequest>();
    let code = body.code;
    const resolvedFile = body.file ? path.resolve(body.file) : null;
    if (!code && resolvedFile) {
      code = await fs.readFile(resolvedFile, 'utf8');
    }
    if (!code) {
      return c.json<ErrorResponse>(
        { ok: false, error: 'Missing "code" or "file"' },
        400,
      );
    }

    const rawDuration =
      typeof body.durationSec === 'number' && Number.isFinite(body.durationSec)
        ? body.durationSec
        : DEFAULT_RENDER_DURATION_SEC;
    const durationSec = Math.min(
      MAX_RENDER_DURATION_SEC,
      Math.max(MIN_RENDER_DURATION_SEC, rawDuration),
    );

    let bars = body.bars;
    if (bars !== undefined) {
      if (
        !bars ||
        !Number.isInteger(bars.startBar) ||
        !Number.isInteger(bars.endBar) ||
        bars.startBar < 1 ||
        bars.endBar < bars.startBar
      ) {
        return c.json<ErrorResponse>(
          { ok: false, error: 'Invalid "bars" range' },
          400,
        );
      }
      bars = { startBar: bars.startBar, endBar: bars.endBar };
    }

    let prerollBars: number | undefined;
    if (body.prerollBars !== undefined) {
      if (
        typeof body.prerollBars !== 'number' ||
        !Number.isInteger(body.prerollBars) ||
        body.prerollBars < 0 ||
        body.prerollBars > MAX_PREROLL_BARS
      ) {
        return c.json<ErrorResponse>(
          {
            ok: false,
            error: `Invalid "prerollBars" (expected integer 0-${MAX_PREROLL_BARS})`,
          },
          400,
        );
      }
      prerollBars = body.prerollBars;
    }

    const solo = parseStemList(body.solo);
    const mute = parseStemList(body.mute);

    const id = String(++seq);
    const job: RenderJob = {
      id,
      code,
      file: resolvedFile,
      ...(!bars ? { durationSec } : {}),
      ...(bars ? { bars } : {}),
      ...(prerollBars !== undefined ? { prerollBars } : {}),
      ...(solo.length > 0 ? { solo } : {}),
      ...(mute.length > 0 ? { mute } : {}),
    };
    const profileDir = await fs.mkdtemp(
      path.join(os.tmpdir(), 'ai-music-studio-render-'),
    );
    let chromeProc: ChildProcess | undefined;

    try {
      const offlineRendererHtml = path.join(
        rootDir,
        'dist',
        'offline-renderer',
        'index.html',
      );
      try {
        await fs.access(offlineRendererHtml);
      } catch {
        return c.json<ErrorResponse>(
          {
            ok: false,
            error:
              'Offline renderer bundle not found (dist/offline-renderer/index.html). Run `npm run build` first.',
          },
          500,
        );
      }

      const chromePath = await findChrome();
      const renderUrl = `http://${host}:${port}/offline-renderer/?renderId=${encodeURIComponent(id)}`;

      const estSeconds = bars
        ? Math.min(
            MAX_RENDER_DURATION_SEC,
            (bars.endBar - bars.startBar + 2) * 3,
          )
        : durationSec;
      const result = await new Promise<{ wav: ArrayBuffer; meta?: RenderMeta }>(
        (resolve, reject) => {
          const timeoutMs = Math.max(
            30000,
            Math.ceil(estSeconds * 1000) + 20000,
          );
          const timer = setTimeout(() => {
            pendingRenders.delete(id);
            reject(
              new Error(
                `Timed out waiting for headless render (${Math.round(timeoutMs / 1000)}s)`,
              ),
            );
          }, timeoutMs);
          pendingRenders.set(id, { job, resolve, reject, timer });

          chromeProc = spawn(
            chromePath,
            [
              '--headless=new',
              `--user-data-dir=${profileDir}`,
              '--autoplay-policy=no-user-gesture-required',
              '--no-first-run',
              '--no-default-browser-check',
              '--disable-gpu',
              renderUrl,
            ],
            { stdio: 'ignore' },
          );
          chromeProc.on('error', (err) => {
            clearTimeout(timer);
            pendingRenders.delete(id);
            reject(err);
          });
        },
      );

      const headers: Record<string, string> = {
        'Content-Type': 'audio/wav',
        'Cache-Control': 'no-store',
      };
      if (result.meta) {
        headers['X-Render-Meta'] = JSON.stringify(result.meta);
      }
      return new Response(result.wav, {
        status: 200,
        headers,
      });
    } catch (err) {
      return c.json<ErrorResponse>(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        500,
      );
    } finally {
      if (chromeProc) chromeProc.kill('SIGTERM');
      await fs.rm(profileDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  app.get('/render/:id/job', (c) => {
    const id = c.req.param('id');
    const entry = pendingRenders.get(id);
    if (!entry) {
      return c.json<ErrorResponse>(
        { ok: false, error: 'Unknown or expired render id' },
        404,
      );
    }
    return c.json(entry.job);
  });

  app.post('/render/:id', async (c) => {
    const id = c.req.param('id');
    const entry = pendingRenders.get(id);
    if (!entry) {
      return c.json<ErrorResponse>(
        { ok: false, error: 'Unknown or expired render id' },
        404,
      );
    }
    clearTimeout(entry.timer);
    pendingRenders.delete(id);

    const contentType = c.req.header('content-type') || '';
    if (
      contentType.includes('audio/wav') ||
      contentType.includes('application/octet-stream')
    ) {
      const wav = await c.req.arrayBuffer();
      const meta = parseRenderMetaHeader(c.req.header('x-render-meta'));
      entry.resolve({ wav, meta });
      return c.json({ ok: true });
    }

    const body = (await c.req.json().catch(() => ({}))) as { error?: string };
    entry.reject(new Error(body.error || 'Browser render failed'));
    return c.json({ ok: true });
  });

  app.get('/file', async (c) => {
    const reqPath = c.req.query('path');
    if (!reqPath) {
      return c.json<ErrorResponse>(
        { ok: false, error: 'Missing "path" query parameter' },
        400,
      );
    }
    const target = path.resolve(rootDir, reqPath);
    if (!isAllowedWorkspacePath(target)) {
      return c.json<ErrorResponse>(
        { ok: false, error: 'Refusing to read outside the studio workspace' },
        403,
      );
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
      return c.json<ErrorResponse>(
        { ok: false, error: 'Missing "file" or "code"' },
        400,
      );
    }
    const target = path.resolve(body.file);
    if (!isAllowedWorkspacePath(target)) {
      return c.json<ErrorResponse>(
        { ok: false, error: 'Refusing to write outside the studio workspace' },
        403,
      );
    }
    lastSyncedCode = body.code;
    await fs.writeFile(target, body.code, 'utf8');
    return c.json<SaveResponse>({ ok: true, file: target });
  });

  // Serve standalone offline renderer (`dist/offline-renderer/`) and built React UI (`dist/frontend/`)
  const distRoot = path.relative(process.cwd(), path.join(rootDir, 'dist'));
  const frontendDistRoot = path.relative(
    process.cwd(),
    path.join(rootDir, 'dist', 'frontend'),
  );
  app.use('/offline-renderer/*', serveStatic({ root: distRoot || '.' }));
  app.use('/*', serveStatic({ root: frontendDistRoot || '.' }));

  let server: ReturnType<typeof serve> | null = null;
  return {
    app,
    start: () =>
      new Promise<{ host: string; port: number }>((resolve) => {
        server = serve({ fetch: app.fetch, hostname: host, port }, () =>
          resolve({ host, port }),
        );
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
