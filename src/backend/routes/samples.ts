/**
 * Scoped Hono sub-router and on-disk storage helpers for local samples
 * (`/samples/*`, `<id>.wav` + `<id>.yaml` sidecars, and directory scanning).
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import type {
  DeleteSampleRequest,
  ErrorResponse,
  SampleMap,
  SampleScope,
  SaveSampleResponse,
  UpdateSampleMetadataRequest,
} from '../../@common/protocol.ts';
import { AUDIO_EXTS, getAudioMimeType } from '../@common/audio.ts';
import { assertPathInsideDir, isPathInsideDir } from '../@common/paths.ts';
import { serializeSampleYaml } from '../@common/sampleMetadata.ts';
import type { ActiveProject, BroadcastFn } from '../@common/types.ts';

/** Normalizes a sample name into a safe filesystem / Strudel identifier. */
export function sanitizeSampleId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export interface SaveSampleOptions {
  samplesDir: string;
  name: string;
  wavPath: string;
  displayName?: string;
  description?: string;
}

export interface SampleFileResult {
  id: string;
  file: string;
  metadataFile: string;
}

/**
 * Saves (or updates) a sample's `<id>.wav` and `<id>.yaml` metadata sidecar
 * directly in `samplesDir`. Does not create a Git commit.
 */
export async function saveSample(
  opts: SaveSampleOptions,
): Promise<SampleFileResult> {
  const id = sanitizeSampleId(opts.name);
  if (!id) throw new Error('Invalid sample name');

  const samplesDir = path.resolve(opts.samplesDir);
  const audioFile = path.resolve(samplesDir, `${id}.wav`);
  const metadataFile = path.resolve(samplesDir, `${id}.yaml`);

  assertPathInsideDir(samplesDir, audioFile, 'samples directory');
  assertPathInsideDir(samplesDir, metadataFile, 'samples directory');

  const bytes = await fs.readFile(path.resolve(opts.wavPath));
  await fs.mkdir(samplesDir, { recursive: true });
  await fs.writeFile(audioFile, bytes);

  await fs.writeFile(
    metadataFile,
    serializeSampleYaml({
      name: (opts.displayName ?? opts.name).trim() || id,
      description: (opts.description ?? '').trim(),
    }),
    'utf8',
  );

  return {
    id,
    file: audioFile,
    metadataFile,
  };
}

/**
 * Deletes a sample's audio file(s) and `.yaml` metadata sidecar.
 */
export async function deleteSample(
  samplesDir: string,
  name: string,
): Promise<{ id: string }> {
  const id = sanitizeSampleId(name);
  if (!id) throw new Error('Invalid sample name');

  const resolvedDir = path.resolve(samplesDir);
  const entries = await fs
    .readdir(resolvedDir, { withFileTypes: true })
    .catch(() => []);
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    const base = path.basename(entry.name, ext);
    if (base === id && (AUDIO_EXTS.has(ext) || ext === '.yaml')) {
      const filePath = path.resolve(resolvedDir, entry.name);
      assertPathInsideDir(resolvedDir, filePath, 'samples directory');
      await fs.unlink(filePath).catch(() => {});
    }
  }

  return { id };
}

/**
 * Creates or updates a sample's `name` and `description` in `<id>.yaml`.
 */
export async function updateSampleMetadata(opts: {
  samplesDir: string;
  id: string;
  name: string;
  description: string;
}): Promise<void> {
  const id = sanitizeSampleId(opts.id);
  if (!id) throw new Error('Invalid sample id');

  const resolvedDir = path.resolve(opts.samplesDir);
  const metadataFile = path.resolve(resolvedDir, `${id}.yaml`);
  assertPathInsideDir(resolvedDir, metadataFile, 'samples directory');

  await fs.mkdir(resolvedDir, { recursive: true });
  await fs.writeFile(
    metadataFile,
    serializeSampleYaml({
      name: opts.name.trim() || id,
      description: opts.description.trim(),
    }),
    'utf8',
  );
}

/** Scans a single samples directory (flat audio files + 1-level kit folders) into `map`. */
export async function scanSampleDir(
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

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    if (entry.isFile()) {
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

/**
 * Builds the merged Strudel sample map: shared `samplesDir` first, then
 * project-local `projects/<name>/samples/` (which overrides shared sounds
 * with the same name).
 */
export async function buildSampleMap(
  baseUrl: string,
  sharedSamplesDir: string,
  project: { projectName: string; dir: string } | null,
): Promise<SampleMap> {
  const map: SampleMap = { _base: `${baseUrl}/samples/` };
  await scanSampleDir(sharedSamplesDir, '', map);
  if (project) {
    await scanSampleDir(project.dir, `__project/${project.projectName}/`, map);
  }
  return map;
}

export interface SampleRoutesDeps {
  baseUrl: string;
  samplesDir: string;
  projectsDir: string;
  getActiveFile: () => string | null;
  getRenderJobFile: (renderId: string) => string | null;
  resolveActiveProject: (activeFile: string | null) => ActiveProject | null;
  broadcast: BroadcastFn;
}

/** Creates the `/samples` Hono sub-app. */
export function createSampleRoutes(deps: SampleRoutesDeps): Hono {
  const samplesApp = new Hono();

  function resolveSampleTarget(
    rawScope: string,
    explicitProject?: string,
  ): { scope: SampleScope; targetDir: string } | { error: string } {
    const trimmedProject = explicitProject?.trim();
    if (trimmedProject) {
      if (
        trimmedProject.startsWith('.') ||
        trimmedProject.includes('/') ||
        trimmedProject.includes('\\')
      ) {
        return { error: `Invalid project name: "${trimmedProject}"` };
      }
      const projectDir = path.resolve(deps.projectsDir, trimmedProject);
      if (!isPathInsideDir(deps.projectsDir, projectDir)) {
        return { error: `Invalid project name: "${trimmedProject}"` };
      }
      return {
        scope: 'project',
        targetDir: path.join(projectDir, 'samples'),
      };
    }

    const project = deps.resolveActiveProject(deps.getActiveFile());
    const scope: SampleScope =
      rawScope === 'project' && project ? 'project' : 'shared';
    return {
      scope,
      targetDir: scope === 'project' && project ? project.dir : deps.samplesDir,
    };
  }

  samplesApp.get('/strudel.json', async (c) => {
    const renderId = c.req.query('renderId');
    const activeFile = renderId
      ? deps.getRenderJobFile(renderId)
      : deps.getActiveFile();
    const map = await buildSampleMap(
      deps.baseUrl,
      deps.samplesDir,
      deps.resolveActiveProject(activeFile),
    );
    c.header('Access-Control-Allow-Origin', '*');
    c.header('Cache-Control', 'no-store');
    return c.json(map);
  });

  samplesApp.get('/*', async (c) => {
    const rel = decodeURIComponent(c.req.path.slice('/samples/'.length));
    let baseDir = deps.samplesDir;
    let relPath = rel;

    if (rel.startsWith('__project/')) {
      const rest = rel.slice('__project/'.length);
      const slashIdx = rest.indexOf('/');
      if (slashIdx <= 0) return c.text('Not found', 404);
      const projectName = rest.slice(0, slashIdx);
      baseDir = path.resolve(deps.projectsDir, projectName, 'samples');
      if (!isPathInsideDir(deps.projectsDir, baseDir)) {
        return c.text('Forbidden', 403);
      }
      relPath = rest.slice(slashIdx + 1);
    }

    const filePath = path.resolve(baseDir, relPath);
    if (!isPathInsideDir(baseDir, filePath)) {
      return c.text('Forbidden', 403);
    }
    try {
      const content = await fs.readFile(filePath);
      return c.body(content, 200, {
        'Content-Type': getAudioMimeType(filePath),
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store',
      });
    } catch {
      return c.text('Not found', 404);
    }
  });

  samplesApp.post('/record', async (c) => {
    const formData = await c.req.formData();
    const audio = formData.get('audio');
    const rawName = String(formData.get('name') ?? '').trim();
    const friendlyName = String(formData.get('friendlyName') ?? rawName).trim();
    const description = String(formData.get('description') ?? '').trim();
    const rawScope = String(formData.get('scope') ?? 'project');
    const explicitProject = String(formData.get('project') ?? '').trim();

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

    const resolved = resolveSampleTarget(rawScope, explicitProject);
    if ('error' in resolved) {
      return c.json<ErrorResponse>({ ok: false, error: resolved.error }, 400);
    }
    const { scope, targetDir } = resolved;

    const bytes = new Uint8Array(await audio.arrayBuffer());
    const tmpDir = await fs.mkdtemp(
      path.join(os.tmpdir(), 'ai-music-studio-upload-'),
    );
    const tmpWav = path.join(tmpDir, `${sanitizedName}.wav`);
    try {
      await fs.writeFile(tmpWav, bytes);
      const res = await saveSample({
        samplesDir: targetDir,
        name: sanitizedName,
        wavPath: tmpWav,
        displayName: friendlyName || sanitizedName,
        description,
      });
      deps.broadcast('samples-changed', { ts: Date.now() });
      if (scope === 'project') {
        deps.broadcast('git-changed', { ts: Date.now() });
      }
      return c.json<SaveSampleResponse>({
        ok: true,
        name: res.id,
        file: res.file,
        metadataFile: res.metadataFile,
        scope,
      });
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  samplesApp.post('/metadata', async (c) => {
    const body = await c.req.json<UpdateSampleMetadataRequest>();
    const sanitizedId = sanitizeSampleId(String(body.id ?? ''));
    if (!sanitizedId) {
      return c.json<ErrorResponse>(
        { ok: false, error: 'Invalid sample id' },
        400,
      );
    }

    const project = deps.resolveActiveProject(deps.getActiveFile());
    const scope: SampleScope =
      body.scope === 'project' && project ? 'project' : 'shared';
    const targetDir =
      scope === 'project' && project ? project.dir : deps.samplesDir;

    await updateSampleMetadata({
      samplesDir: targetDir,
      id: sanitizedId,
      name: String(body.name ?? '').trim() || sanitizedId,
      description: String(body.description ?? '').trim(),
    });

    deps.broadcast('samples-changed', { ts: Date.now() });
    if (scope === 'project') {
      deps.broadcast('git-changed', { ts: Date.now() });
    }
    return c.json({ ok: true });
  });

  samplesApp.post('/delete', async (c) => {
    const body = await c.req.json<DeleteSampleRequest>();
    const sanitizedId = sanitizeSampleId(String(body.id ?? ''));
    if (!sanitizedId) {
      return c.json<ErrorResponse>(
        { ok: false, error: 'Invalid sample id' },
        400,
      );
    }

    const resolved = resolveSampleTarget(body.scope, body.project);
    if ('error' in resolved) {
      return c.json<ErrorResponse>({ ok: false, error: resolved.error }, 400);
    }
    const { scope, targetDir } = resolved;

    await deleteSample(targetDir, sanitizedId);

    deps.broadcast('samples-changed', { ts: Date.now() });
    if (scope === 'project') {
      deps.broadcast('git-changed', { ts: Date.now() });
    }
    return c.json({ ok: true, id: sanitizedId });
  });

  samplesApp.post('/notify', (c) => {
    deps.broadcast('samples-changed', { ts: Date.now() });
    deps.broadcast('git-changed', { ts: Date.now() });
    return c.json({ ok: true });
  });

  return samplesApp;
}
