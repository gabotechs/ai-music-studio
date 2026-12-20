/**
 * YAML parser and serializer for sample `.yaml` sidecar files using the `yaml` package.
 * Keeps metadata human-readable and easy for AI agents to grep.
 */
import { parse, stringify } from 'yaml';

export interface SampleVersionEntry {
  /** Monotonic version number (1 = original). */
  version: number;
  /** ISO-8601 timestamp when this version was created. */
  createdAt: string;
  /** Optional short note describing how this version was created or edited. */
  note?: string;
}

export interface SampleMetadata {
  /** Friendly human-readable name for the sample. */
  name: string;
  /** Description of what the sample sounds like and what it's good for. */
  description: string;
  /** Active version number (matches `.versions/<id>/v<version>.wav`). */
  version?: number;
  /** History of saved versions for this sample. */
  versions?: SampleVersionEntry[];
}

/** Parses a sample `.yaml` sidecar file into `SampleMetadata`. */
export function parseSampleYaml(content: string, fallbackName = ''): SampleMetadata {
  const parsed = parse(content) as Record<string, unknown> | null;
  const name = typeof parsed?.name === 'string' && parsed.name.trim() ? parsed.name.trim() : fallbackName;
  const description = typeof parsed?.description === 'string' ? parsed.description.trim() : '';

  const meta: SampleMetadata = { name, description };

  if (typeof parsed?.version === 'number' && Number.isInteger(parsed.version) && parsed.version >= 1) {
    meta.version = parsed.version;
  }

  if (Array.isArray(parsed?.versions)) {
    const versions: SampleVersionEntry[] = [];
    for (const entry of parsed.versions) {
      if (!entry || typeof entry !== 'object') continue;
      const rec = entry as Record<string, unknown>;
      if (typeof rec.version === 'number' && Number.isInteger(rec.version) && rec.version >= 1) {
        const item: SampleVersionEntry = {
          version: rec.version,
          createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : '',
        };
        if (typeof rec.note === 'string' && rec.note.trim()) {
          item.note = rec.note.trim();
        }
        versions.push(item);
      }
    }
    if (versions.length > 0) {
      meta.versions = versions;
    }
  }

  return meta;
}

/** Serializes `SampleMetadata` into a clean, greppable `.yaml` string. */
export function serializeSampleYaml(meta: SampleMetadata): string {
  const out: Record<string, unknown> = {
    name: meta.name.trim(),
    description: meta.description.trim(),
  };
  if (typeof meta.version === 'number' && Number.isInteger(meta.version) && meta.version >= 1) {
    out.version = meta.version;
  }
  if (Array.isArray(meta.versions) && meta.versions.length > 0) {
    out.versions = meta.versions.map((v) => ({
      version: v.version,
      createdAt: v.createdAt,
      ...(v.note ? { note: v.note.trim() } : {}),
    }));
  }
  return stringify(out);
}
