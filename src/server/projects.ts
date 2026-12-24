/**
 * Shared project discovery and scaffolding helpers used by both the Hono
 * studio server (`server.ts`) and the CLI (`cli.ts`).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ProjectSummary } from '../shared/protocol.ts';

export class ProjectError extends Error {
  status: 400 | 409;

  constructor(message: string, status: 400 | 409) {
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

    const projectDir = path.join(projectsDir, entry.name);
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
    projects.push({
      name: entry.name,
      entryFile: entryName ? path.join(projectDir, entryName) : null,
      trackCount: tracks.length,
      updatedAt,
    });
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

  const projectDir = path.resolve(projectsDir, slug);
  if (!projectDir.startsWith(path.resolve(projectsDir) + path.sep)) {
    throw new ProjectError(`Invalid project name: "${rawName}"`, 400);
  }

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

  return {
    name: slug,
    entryFile,
    trackCount: 1,
    updatedAt: Date.now(),
  };
}
