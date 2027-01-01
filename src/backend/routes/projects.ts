/**
 * Scoped Hono sub-router and filesystem helpers for project tree inspection
 * (`GET /project`) and project CRUD endpoints (`/projects`, `/projects/:name`).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { Hono } from 'hono';
import type {
  CreateProjectRequest,
  CreateProjectResponse,
  DeleteProjectResponse,
  ErrorResponse,
  GitFileChangeStatus,
  ProjectSummary,
  ProjectsListResponse,
  ProjectTreeResponse,
  RenameProjectRequest,
  RenameProjectResponse,
  TrackInfo,
} from '../../@common/protocol.ts';
import { AUDIO_EXTS } from '../@common/audio.ts';
import { getProjectGitStatus, initProjectRepo } from '../@common/git.ts';
import { listSampleInfos } from '../@common/samples.ts';
import type { ActiveProject, BroadcastFn } from '../@common/types.ts';

export class ProjectError extends Error {
  status: 400 | 404 | 409;

  constructor(message: string, status: 400 | 404 | 409) {
    super(message);
    this.name = 'ProjectError';
    this.status = status;
  }
}

/** Normalizes a user-provided project name into a filesystem-safe folder slug. */
export function slugifyProjectName(rawName: string): string {
  return rawName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Resolves a single project folder name strictly inside `projectsDir`,
 * rejecting empty, hidden, or path-traversal names.
 */
function resolveSafeProjectDir(projectsDir: string, name: string): string {
  const trimmed = name.trim();
  if (
    !trimmed ||
    trimmed.startsWith('.') ||
    trimmed.includes('/') ||
    trimmed.includes('\\')
  ) {
    throw new ProjectError(`Invalid project name: "${name}"`, 400);
  }
  const resolvedRoot = path.resolve(projectsDir);
  const projectDir = path.resolve(resolvedRoot, trimmed);
  if (path.dirname(projectDir) !== resolvedRoot) {
    throw new ProjectError(`Invalid project name: "${name}"`, 400);
  }
  return projectDir;
}

/** Reads summary metadata (entry file, track count, mtime) for a single project folder. */
async function readProjectSummary(
  projectsDir: string,
  name: string,
): Promise<ProjectSummary> {
  const projectDir = path.join(projectsDir, name);
  let tracks: string[] = [];
  let updatedAt = 0;

  try {
    const dirStat = await fs.stat(projectDir);
    updatedAt = dirStat.mtimeMs;
  } catch {
    // Ignore stat errors
  }

  try {
    const files = await fs.readdir(projectDir, { withFileTypes: true });
    tracks = files
      .filter((f) => f.isFile() && f.name.endsWith('.strudel'))
      .map((f) => f.name)
      .sort((a, b) => a.localeCompare(b));

    for (const track of tracks) {
      try {
        const stat = await fs.stat(path.join(projectDir, track));
        if (stat.mtimeMs > updatedAt) updatedAt = stat.mtimeMs;
      } catch {
        // Ignore stat errors
      }
    }
  } catch {
    // Ignore unreadable directories
  }

  const entryName = tracks.includes('track.strudel')
    ? 'track.strudel'
    : (tracks[0] ?? null);
  return {
    name,
    entryFile: entryName ? path.join(projectDir, entryName) : null,
    trackCount: tracks.length,
    updatedAt,
  };
}

/**
 * Lists all song projects under `projectsDir`, sorted by most recently
 * modified first.
 */
export async function listProjects(
  projectsDir: string,
): Promise<ProjectSummary[]> {
  const entries = await fs
    .readdir(projectsDir, { withFileTypes: true })
    .catch(() => null);
  if (!entries) {
    return [];
  }

  const projects: ProjectSummary[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.') || !entry.isDirectory()) continue;
    projects.push(await readProjectSummary(projectsDir, entry.name));
  }

  return projects.sort(
    (a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name),
  );
}

/**
 * Scaffolds a new song project under `projectsDir/<slug>/` with a starter
 * `track.strudel`, `notes.md`, and `samples/.gitkeep`.
 */
export async function createProject(
  projectsDir: string,
  rawName: string,
): Promise<ProjectSummary> {
  const slug = slugifyProjectName(rawName);
  if (!slug) {
    throw new ProjectError(`Invalid project name: "${rawName}"`, 400);
  }

  const projectDir = resolveSafeProjectDir(projectsDir, slug);

  try {
    await fs.access(projectDir);
    throw new ProjectError(`Project already exists: ${slug}`, 409);
  } catch (err) {
    if (err instanceof ProjectError) throw err;
  }

  const entryFile = path.join(projectDir, 'track.strudel');
  await fs.mkdir(path.join(projectDir, 'samples'), { recursive: true });
  await fs.writeFile(path.join(projectDir, 'samples', '.gitkeep'), '', 'utf8');
  await fs.writeFile(
    entryFile,
    `// ${slug} — AI Music Studio project\nsetcpm(120 / 4)\n\nstack(\n  // Kick\n  note("c2*4").s("sine").penv(24).pdecay(0.06).decay(0.2).sustain(0).gain(0.75),\n  // Hats\n  s("white*8").hpf(7000).decay(0.04).sustain(0).gain(0.1),\n  // Chords\n  note("<[c3,eb3,g3,bb3] [ab2,c3,eb3,g3]>")\n    .s("sawtooth")\n    .lpf(900)\n    .attack(0.02)\n    .decay(0.4)\n    .sustain(0.3)\n    .release(0.3)\n    .gain(0.2)\n)\n`,
    'utf8',
  );
  await fs.writeFile(
    path.join(projectDir, 'notes.md'),
    `# ${slug}\n\n- **BPM:** 120\n- **Key:** C minor\n- **Notes:** Add arrangement ideas, sample references, and mix notes here.\n`,
    'utf8',
  );
  await initProjectRepo(projectDir, 'Initial project');

  return {
    name: slug,
    entryFile,
    trackCount: 1,
    updatedAt: Date.now(),
  };
}

/**
 * Renames an existing song project folder under `projectsDir`.
 * Returns the updated `ProjectSummary`.
 */
export async function renameProject(
  projectsDir: string,
  currentName: string,
  rawNewName: string,
): Promise<ProjectSummary> {
  const currentDir = resolveSafeProjectDir(projectsDir, currentName);
  const resolvedCurrentName = path.basename(currentDir);

  let currentStat: Awaited<ReturnType<typeof fs.lstat>>;
  try {
    currentStat = await fs.lstat(currentDir);
  } catch {
    throw new ProjectError(`Project not found: ${resolvedCurrentName}`, 404);
  }
  if (!currentStat.isDirectory() || currentStat.isSymbolicLink()) {
    throw new ProjectError(`Project not found: ${resolvedCurrentName}`, 404);
  }

  const newSlug = slugifyProjectName(rawNewName);
  if (!newSlug) {
    throw new ProjectError(`Invalid project name: "${rawNewName}"`, 400);
  }

  const newDir = resolveSafeProjectDir(projectsDir, newSlug);
  if (newSlug === resolvedCurrentName) {
    return readProjectSummary(projectsDir, resolvedCurrentName);
  }

  const existingEntries = await fs.readdir(projectsDir).catch(() => []);
  const conflicting = existingEntries.find(
    (entry) =>
      entry !== resolvedCurrentName &&
      entry.toLowerCase() === newSlug.toLowerCase(),
  );
  if (conflicting) {
    throw new ProjectError(`Project already exists: ${newSlug}`, 409);
  }

  await fs.rename(currentDir, newDir);
  return readProjectSummary(projectsDir, newSlug);
}

/**
 * Permanently deletes a song project folder and all its contents under `projectsDir`.
 */
export async function deleteProject(
  projectsDir: string,
  name: string,
): Promise<void> {
  const projectDir = resolveSafeProjectDir(projectsDir, name);
  const resolvedName = path.basename(projectDir);

  let stat: Awaited<ReturnType<typeof fs.lstat>>;
  try {
    stat = await fs.lstat(projectDir);
  } catch {
    throw new ProjectError(`Project not found: ${resolvedName}`, 404);
  }
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new ProjectError(`Project not found: ${resolvedName}`, 404);
  }

  await fs.rm(projectDir, { recursive: true, force: true });
}

export interface ProjectRoutesDeps {
  rootDir: string;
  projectsDir: string;
  samplesDir: string;
  getActiveFile: () => string | null;
  setActiveFile: (file: string | null) => void;
  clearLastSyncedCode: () => void;
  resolveActiveProject: (activeFile: string | null) => ActiveProject | null;
  watchActiveFile: (filePath: string | null) => void;
  broadcast: BroadcastFn;
}

/** Creates the `/project` and `/projects` Hono sub-app. */
export function createProjectRoutes(deps: ProjectRoutesDeps): Hono {
  const projectsApp = new Hono();

  projectsApp.get('/project', async (c) => {
    const project = deps.resolveActiveProject(deps.getActiveFile());
    const tracks: TrackInfo[] = [];
    const trackGitStatus = new Map<string, GitFileChangeStatus>();
    const sampleGitStatus = new Map<string, GitFileChangeStatus>();

    if (project) {
      const gitStatus = await getProjectGitStatus(project.projectDir).catch(
        () => null,
      );
      for (const change of gitStatus?.changes ?? []) {
        if (change.kind === 'track' && !change.path.includes('/')) {
          trackGitStatus.set(change.path, change.status);
        } else if (change.kind === 'sample') {
          const filename = change.path.slice('samples/'.length);
          if (!filename.includes('/')) {
            const ext = path.extname(filename).toLowerCase();
            if (AUDIO_EXTS.has(ext) || ext === '.yaml') {
              const sampleId = path.basename(filename, ext);
              if (!sampleGitStatus.has(sampleId) || AUDIO_EXTS.has(ext)) {
                sampleGitStatus.set(sampleId, change.status);
              }
            }
          }
        }
      }

      try {
        const entries = await fs.readdir(project.projectDir, {
          withFileTypes: true,
        });
        for (const entry of entries) {
          if (entry.isFile() && entry.name.endsWith('.strudel')) {
            const status = trackGitStatus.get(entry.name);
            tracks.push({
              name: entry.name,
              file: path.join(project.projectDir, entry.name),
              ...(status ? { gitStatus: status } : {}),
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
            sampleGitStatus,
          )
        : Promise.resolve([]),
      listSampleInfos(deps.samplesDir, '', 'shared'),
    ]);

    return c.json<ProjectTreeResponse>({
      ok: true,
      projectName: project?.projectName ?? null,
      tracks,
      projectSamples,
      sharedSamples,
    });
  });

  projectsApp.get('/projects', async (c) => {
    const projects = await listProjects(deps.projectsDir);
    const activeProject =
      deps.resolveActiveProject(deps.getActiveFile())?.projectName ?? null;
    c.header('Cache-Control', 'no-store');
    return c.json<ProjectsListResponse>({
      ok: true,
      activeProject,
      projects,
    });
  });

  projectsApp.post('/projects', async (c) => {
    const body = await c.req.json<CreateProjectRequest>();
    try {
      const project = await createProject(
        deps.projectsDir,
        String(body.name ?? ''),
      );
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

  projectsApp.patch('/projects/:name', async (c) => {
    const currentName = c.req.param('name');
    const body = await c.req.json<RenameProjectRequest>();
    const prevActiveFile = deps.getActiveFile();
    const activeProject = deps.resolveActiveProject(prevActiveFile);
    const isActive = activeProject?.projectName === currentName;

    if (isActive) {
      deps.watchActiveFile(null);
    }

    try {
      const project = await renameProject(
        deps.projectsDir,
        currentName,
        String(body.name ?? ''),
      );
      if (isActive && prevActiveFile) {
        const rel = path.relative(
          path.join(deps.projectsDir, currentName),
          path.resolve(deps.rootDir, prevActiveFile),
        );
        const nextActiveFile = path.join(deps.projectsDir, project.name, rel);
        deps.setActiveFile(nextActiveFile);
        deps.watchActiveFile(nextActiveFile);
        deps.broadcast('samples-changed', { ts: Date.now() });
      }
      return c.json<RenameProjectResponse>({
        ok: true,
        previousName: currentName,
        project,
        activeFile: deps.getActiveFile(),
      });
    } catch (err) {
      if (isActive && prevActiveFile) {
        deps.watchActiveFile(prevActiveFile);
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

  projectsApp.delete('/projects/:name', async (c) => {
    const name = c.req.param('name');
    const prevActiveFile = deps.getActiveFile();
    const activeProject = deps.resolveActiveProject(prevActiveFile);
    const isActive = activeProject?.projectName === name;

    if (isActive) {
      deps.watchActiveFile(null);
    }

    try {
      await deleteProject(deps.projectsDir, name);
      if (isActive) {
        deps.setActiveFile(null);
        deps.clearLastSyncedCode();
        deps.broadcast('samples-changed', { ts: Date.now() });
      }
      return c.json<DeleteProjectResponse>({
        ok: true,
        deleted: name,
        activeFile: deps.getActiveFile(),
      });
    } catch (err) {
      if (isActive && prevActiveFile) {
        deps.watchActiveFile(prevActiveFile);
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

  return projectsApp;
}
