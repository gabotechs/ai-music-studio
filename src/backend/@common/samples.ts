/**
 * Shared sample directory listing helper used by project tree inspection.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  GitFileChangeStatus,
  SampleInfo,
  SampleScope,
} from '../../@common/protocol.ts';
import { AUDIO_EXTS } from './audio.ts';
import { parseSampleYaml } from './sampleMetadata.ts';

/** Scans a samples directory and returns `SampleInfo[]` enriched with `.yaml` metadata. */
export async function listSampleInfos(
  dir: string,
  urlPrefix: string,
  scope: SampleScope,
  gitStatusBySampleId?: Map<string, GitFileChangeStatus>,
): Promise<SampleInfo[]> {
  const entries = await fs
    .readdir(dir, { withFileTypes: true })
    .catch(() => null);
  if (!entries) {
    return [];
  }

  const infos: Array<SampleInfo & { mtimeMs: number }> = [];
  const seenIds = new Set<string>();

  for (const entry of entries) {
    if (entry.name.startsWith('.') || !entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (!AUDIO_EXTS.has(ext)) continue;

    const id = path.basename(entry.name, ext);
    if (seenIds.has(id)) continue;
    seenIds.add(id);

    const audioPath = path.join(dir, entry.name);
    const yamlPath = path.join(dir, `${id}.yaml`);
    let name = id;
    let description = '';
    let hasMetadata = false;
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
      hasMetadata = true;
    } catch {
      // No .yaml sidecar yet
    }

    const gitStatus = gitStatusBySampleId?.get(id);
    infos.push({
      id,
      scope,
      url: `/samples/${urlPrefix}${encodeURIComponent(entry.name)}`,
      name,
      description,
      hasMetadata,
      ...(gitStatus ? { gitStatus } : {}),
      mtimeMs,
    });
  }

  return infos
    .sort((a, b) => b.mtimeMs - a.mtimeMs || a.id.localeCompare(b.id))
    .map(({ mtimeMs: _mtimeMs, ...info }) => info);
}
