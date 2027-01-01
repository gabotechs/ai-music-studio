/**
 * Single source of truth for local sample storage on disk.
 * Used by both the CLI (`src/cli/index.ts`) and the Hono studio backend
 * (`src/backend/server.ts`) so all sample creation, metadata updates, and
 * deletions follow one consistent layout:
 *   `<id>.wav` + `<id>.yaml` (`{ name, description }`)
 *
 * Project samples are versioned by the project's Git repository (`projectGit.ts`).
 * Shared samples live outside project folders and remain untracked.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { serializeSampleYaml } from '../shared/sampleMetadata.ts';

const AUDIO_EXTS = new Set(['.wav', '.mp3', '.ogg', '.flac', '.m4a', '.webm']);

/** Normalizes a sample name into a safe filesystem / Strudel identifier. */
export function sanitizeSampleId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function assertInsideDir(dir: string, target: string): void {
  const resolvedDir = path.resolve(dir);
  const resolvedTarget = path.resolve(target);
  if (
    resolvedTarget !== resolvedDir &&
    !resolvedTarget.startsWith(resolvedDir + path.sep)
  ) {
    throw new Error(
      `Refusing to access path outside samples directory: ${target}`,
    );
  }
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

  assertInsideDir(samplesDir, audioFile);
  assertInsideDir(samplesDir, metadataFile);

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
      assertInsideDir(resolvedDir, filePath);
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
  assertInsideDir(resolvedDir, metadataFile);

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
