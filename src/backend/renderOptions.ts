/**
 * Backend and CLI helpers for parsing offline render flags and headers.
 */
import type { BarRange, RenderMeta } from '../shared/protocol.ts';

const BAR_RANGE_RE = /^(\d+)(?:\s*(?:-|\.\.)\s*(\d+))?$/;

/**
 * Parses a 1-indexed inclusive bar range such as `"10"`, `"9-12"`, or `"9..12"`.
 */
export function parseBarRange(spec: string): BarRange {
  const trimmed = spec.trim();
  const match = BAR_RANGE_RE.exec(trimmed);
  if (!match) {
    throw new Error(
      `Invalid --bars "${spec}". Expected a positive bar number or range like "10" or "9-12".`,
    );
  }
  const startBar = Number(match[1]);
  const endBar = match[2] !== undefined ? Number(match[2]) : startBar;
  if (
    !Number.isSafeInteger(startBar) ||
    !Number.isSafeInteger(endBar) ||
    startBar < 1 ||
    endBar < startBar
  ) {
    throw new Error(
      `Invalid --bars "${spec}". Start and end must be integers >= 1 with end >= start.`,
    );
  }
  return { startBar, endBar };
}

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
