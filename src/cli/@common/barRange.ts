/**
 * CLI parser for 1-indexed inclusive `--bars` ranges (e.g. `"10"`, `"9-12"`, `"9..12"`).
 */
import type { BarRange } from '../../@common/protocol.ts';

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

/**
 * Parses comma-separated 1-indexed inclusive bar ranges (e.g. `"1-4,9-12,17"`).
 */
export function parseBarRanges(spec: string): BarRange[] {
  const parts = spec
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) {
    throw new Error(
      `Invalid --bars "${spec}". Expected a bar number or range like "9-12" or "1-4,9-12".`,
    );
  }
  return parts.map((part) => parseBarRange(part));
}
