/**
 * YAML parser and serializer for sample `.yaml` sidecar files using the `yaml` package.
 * Keeps sample display names and descriptions human-readable and easy for AI agents to grep.
 * Version history for project samples is managed by Git.
 */
import { parse, stringify } from 'yaml';

export interface SampleMetadata {
  /** Friendly human-readable name for the sample. */
  name: string;
  /** Description of what the sample sounds like and what it's good for. */
  description: string;
}

/** Parses a sample `.yaml` sidecar file into `SampleMetadata`. */
export function parseSampleYaml(
  content: string,
  fallbackName = '',
): SampleMetadata {
  const parsed = parse(content) as Record<string, unknown> | null;
  const name =
    typeof parsed?.name === 'string' && parsed.name.trim()
      ? parsed.name.trim()
      : fallbackName;
  const description =
    typeof parsed?.description === 'string' ? parsed.description.trim() : '';

  return { name, description };
}

/** Serializes `SampleMetadata` into a clean, greppable `.yaml` string. */
export function serializeSampleYaml(meta: SampleMetadata): string {
  return stringify({
    name: meta.name.trim(),
    description: meta.description.trim(),
  });
}
