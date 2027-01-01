/**
 * Shared project discovery and scaffolding helpers used by both the Hono
 * studio backend (`src/backend/server.ts`) and the CLI (`src/cli/index.ts`).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ProjectSummary } from '../shared/protocol.ts';
import { initProjectRepo } from './projectGit.ts';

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
