/**
 * Shared helpers for parsing offline render flags and headers.
 */
import type { RenderMeta } from './protocol.ts';

/** Splits comma-separated lane/orbit selector values, trimming and deduplicating. */
export function parseStemList(
  input: string | readonly string[] | undefined,
): string[] {
  if (!input) return [];
  const rawItems = typeof input === 'string' ? [input] : input;
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of rawItems) {
    for (const part of item.split(',')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(trimmed);
    }
  }
  return result;
}

/** Parses an `X-Render-Meta` JSON header, returning `undefined` if absent or invalid. */
export function parseRenderMetaHeader(
  raw: string | null | undefined,
): RenderMeta | undefined {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as RenderMeta;
  } catch {
    return undefined;
  }
}
