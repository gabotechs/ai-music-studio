/**
 * Single source of truth for versioned sample storage on disk.
 * Used by both the CLI (`src/cli/index.ts`) and the Hono studio backend
 * (`src/backend/server.ts`) so all sample creation, commits, amends, metadata
 * updates, and deletions follow one consistent flat layout:
 *   `<id>.yaml` + `<id>.v1.wav`, `<id>.v2.wav`, ...
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { SampleVersionEntry } from '../shared/protocol.ts';
import {
  parseSampleYaml,
  serializeSampleYaml,
} from '../shared/sampleMetadata.ts';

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

export interface SampleOperationResult {
  id: string;
  file: string;
  metadataFile: string;
  version: number;
  versionPath: string;
}

export interface InitSampleOptions {
  samplesDir: string;
  name: string;
  wavPath: string;
  displayName?: string;
  description?: string;
  revisionDescription?: string;
}

/**
 * Initializes a new versioned sample (`v1`) from a source `.wav` file.
 * Writes `<id>.v1.wav` and `<id>.yaml` directly in `samplesDir`.
 */
export async function initSample(
  opts: InitSampleOptions,
): Promise<SampleOperationResult> {
  const id = sanitizeSampleId(opts.name);
  if (!id) throw new Error('Invalid sample name');

  const samplesDir = path.resolve(opts.samplesDir);
  const relVersionPath = `${id}.v1.wav`;
  const absVersionFile = path.resolve(samplesDir, relVersionPath);
  const metadataFile = path.resolve(samplesDir, `${id}.yaml`);

  assertInsideDir(samplesDir, absVersionFile);
  assertInsideDir(samplesDir, metadataFile);

  const bytes = await fs.readFile(path.resolve(opts.wavPath));
  await fs.mkdir(samplesDir, { recursive: true });
  await fs.writeFile(absVersionFile, bytes);

  const description = (opts.description ?? '').trim();
  const revDesc = (
    opts.revisionDescription ??
    (description || 'Initial version')
  ).trim();
  const createdAt = new Date().toISOString();

  await fs.writeFile(
    metadataFile,
    serializeSampleYaml({
      name: (opts.displayName ?? opts.name).trim() || id,
      description,
      version: 1,
      versions: [
        {
          version: 1,
          createdAt,
          description: revDesc,
          path: relVersionPath,
        },
      ],
    }),
    'utf8',
  );

  return {
    id,
    file: absVersionFile,
    metadataFile,
    version: 1,
    versionPath: relVersionPath,
  };
}

export interface CommitSampleOptions {
  samplesDir: string;
  name: string;
  wavPath: string;
  description?: string;
}

/**
 * Commits a new revision (`vN+1`) for an existing sample, writing
 * `<id>.v<N+1>.wav` and appending the new entry to `<id>.yaml`.
 */
export async function commitSample(
  opts: CommitSampleOptions,
): Promise<SampleOperationResult> {
  const id = sanitizeSampleId(opts.name);
  if (!id) throw new Error('Invalid sample name');

  const samplesDir = path.resolve(opts.samplesDir);
  const metadataFile = path.resolve(samplesDir, `${id}.yaml`);
  assertInsideDir(samplesDir, metadataFile);

  let rawYaml: string;
  try {
    rawYaml = await fs.readFile(metadataFile, 'utf8');
  } catch {
    throw new Error(
      `Sample "${id}" does not exist in ${samplesDir}. Run "sample init" first.`,
    );
  }

  const existing = parseSampleYaml(rawYaml, id);
  const prevVersions = existing.versions ?? [];
  const maxVersion = prevVersions.reduce(
    (max, v) => Math.max(max, v.version),
    existing.version ?? 0,
  );
  const nextVersion = maxVersion + 1;

  const relVersionPath = `${id}.v${nextVersion}.wav`;
  const absVersionFile = path.resolve(samplesDir, relVersionPath);
  assertInsideDir(samplesDir, absVersionFile);

  const bytes = await fs.readFile(path.resolve(opts.wavPath));
  await fs.mkdir(samplesDir, { recursive: true });
  await fs.writeFile(absVersionFile, bytes);

  const nextEntry: SampleVersionEntry = {
    version: nextVersion,
    createdAt: new Date().toISOString(),
    description: (opts.description ?? '').trim(),
    path: relVersionPath,
  };

  await fs.writeFile(
    metadataFile,
    serializeSampleYaml({
      ...existing,
      version: nextVersion,
      versions: [...prevVersions, nextEntry],
    }),
    'utf8',
  );

  return {
    id,
    file: absVersionFile,
    metadataFile,
    version: nextVersion,
    versionPath: relVersionPath,
  };
}

export interface AmendSampleOptions {
  samplesDir: string;
  name: string;
  wavPath: string;
  description?: string;
}

/**
 * Amends (overwrites) the latest revision of an existing sample with a new
 * `.wav` file and updates its entry in `<id>.yaml`.
 */
export async function amendSample(
  opts: AmendSampleOptions,
): Promise<SampleOperationResult> {
  const id = sanitizeSampleId(opts.name);
  if (!id) throw new Error('Invalid sample name');

  const samplesDir = path.resolve(opts.samplesDir);
  const metadataFile = path.resolve(samplesDir, `${id}.yaml`);
  assertInsideDir(samplesDir, metadataFile);

  let rawYaml: string;
  try {
    rawYaml = await fs.readFile(metadataFile, 'utf8');
  } catch {
    throw new Error(
      `Sample "${id}" does not exist in ${samplesDir}. Run "sample init" first.`,
    );
  }

  const existing = parseSampleYaml(rawYaml, id);
  const prevVersions = existing.versions ?? [];
  if (prevVersions.length === 0) {
    throw new Error(
      `Sample "${id}" has no versions to amend. Run "sample init" or "sample commit" first.`,
    );
  }

  let latestIdx = 0;
  for (let i = 1; i < prevVersions.length; i++) {
    if (prevVersions[i].version > prevVersions[latestIdx].version) {
      latestIdx = i;
    }
  }
  const latest = prevVersions[latestIdx];
  const relVersionPath = latest.path || `${id}.v${latest.version}.wav`;
  const absVersionFile = path.resolve(samplesDir, relVersionPath);
  assertInsideDir(samplesDir, absVersionFile);

  const bytes = await fs.readFile(path.resolve(opts.wavPath));
  await fs.mkdir(path.dirname(absVersionFile), { recursive: true });
  await fs.writeFile(absVersionFile, bytes);

  const updatedVersions = [...prevVersions];
  updatedVersions[latestIdx] = {
    ...latest,
    createdAt: new Date().toISOString(),
    description:
      opts.description !== undefined
        ? opts.description.trim()
        : latest.description,
    path: relVersionPath,
  };

  await fs.writeFile(
    metadataFile,
    serializeSampleYaml({
      ...existing,
      version: latest.version,
      versions: updatedVersions,
    }),
    'utf8',
  );

  return {
    id,
    file: absVersionFile,
    metadataFile,
    version: latest.version,
    versionPath: relVersionPath,
  };
}

/**
 * Deletes a sample's `.yaml` sidecar, all versioned `.wav` files referenced in
 * `versions`, and any legacy top-level `<id>.<ext>` audio files.
 */
export async function deleteSample(
  samplesDir: string,
  name: string,
): Promise<{ id: string }> {
  const id = sanitizeSampleId(name);
  if (!id) throw new Error('Invalid sample name');

  const resolvedDir = path.resolve(samplesDir);
  const metadataFile = path.resolve(resolvedDir, `${id}.yaml`);
  assertInsideDir(resolvedDir, metadataFile);

  try {
    const existing = parseSampleYaml(
      await fs.readFile(metadataFile, 'utf8'),
      id,
    );
    for (const v of existing.versions ?? []) {
      if (!v.path) continue;
      const absVer = path.resolve(resolvedDir, v.path);
      if (absVer.startsWith(resolvedDir + path.sep)) {
        await fs.unlink(absVer).catch(() => {});
      }
    }
  } catch {
    // No metadata file — still clean up audio files
  }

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
 * Updates a sample's top-level `name` and `description` in `<id>.yaml` while
 * preserving its `version` and `versions` history.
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
  let existingVersion: number | undefined;
  let existingVersions: SampleVersionEntry[] | undefined;
  try {
    const existing = parseSampleYaml(
      await fs.readFile(metadataFile, 'utf8'),
      id,
    );
    existingVersion = existing.version;
    existingVersions = existing.versions;
  } catch {
    // No existing .yaml sidecar
  }

  await fs.writeFile(
    metadataFile,
    serializeSampleYaml({
      name: opts.name.trim() || id,
      description: opts.description.trim(),
      ...(existingVersion !== undefined ? { version: existingVersion } : {}),
      ...(existingVersions !== undefined ? { versions: existingVersions } : {}),
    }),
    'utf8',
  );
}

/**
 * Sets the active `version` in `<id>.yaml` to an existing entry from `versions`.
 */
export async function setActiveSampleVersion(opts: {
  samplesDir: string;
  id: string;
  version: number;
}): Promise<{ id: string; version: number; path: string }> {
  const id = sanitizeSampleId(opts.id);
  if (!id) throw new Error('Invalid sample id');

  const resolvedDir = path.resolve(opts.samplesDir);
  const metadataFile = path.resolve(resolvedDir, `${id}.yaml`);
  assertInsideDir(resolvedDir, metadataFile);

  let rawYaml: string;
  try {
    rawYaml = await fs.readFile(metadataFile, 'utf8');
  } catch {
    throw new Error(`Sample "${id}" has no version metadata.`);
  }

  const existing = parseSampleYaml(rawYaml, id);
  const target = (existing.versions ?? []).find(
    (v) => v.version === opts.version,
  );
  if (!target) {
    throw new Error(
      `Version v${opts.version} does not exist for sample "${id}".`,
    );
  }

  await fs.writeFile(
    metadataFile,
    serializeSampleYaml({
      ...existing,
      version: target.version,
    }),
    'utf8',
  );

  return { id, version: target.version, path: target.path };
}
