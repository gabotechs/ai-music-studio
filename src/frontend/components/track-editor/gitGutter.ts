/**
 * Computes VS Code–style line-level Git gutter hunks (`added`, `modified`,
 * `deleted-below`, `deleted-above`) by diffing the current editor text against
 * the file's `HEAD` baseline using `diff`.
 */
import { diffArrays } from 'diff';

export type GitGutterKind =
  'added' | 'modified' | 'deleted-below' | 'deleted-above';

export interface GitGutterChange {
  kind: GitGutterKind;
  /** 1-indexed inclusive start line in the current document. */
  startLine: number;
  /** 1-indexed inclusive end line in the current document. */
  endLine: number;
}

function splitLines(text: string): string[] {
  if (text === '') return [];
  return text.replace(/\r\n/g, '\n').split('\n');
}

/**
 * Computes Git gutter decorations for `currentCode` relative to `baseCode`:
 * - `baseCode === undefined`: not tracked by Git -> returns `[]`
 * - `baseCode === null`: untracked file inside a Git repo -> marks all lines `added`
 * - `baseCode === string`: diffs `baseCode` (`HEAD`) vs `currentCode`
 */
export function computeGitGutterChanges(
  baseCode: string | null | undefined,
  currentCode: string,
): GitGutterChange[] {
  if (baseCode === undefined) return [];

  const currentLines = splitLines(currentCode);
  if (baseCode === null) {
    if (currentLines.length === 0) return [];
    return [{ kind: 'added', startLine: 1, endLine: currentLines.length }];
  }

  if (baseCode === currentCode) return [];

  const baseLines = splitLines(baseCode);
  const parts = diffArrays(baseLines, currentLines);
  const changes: GitGutterChange[] = [];
  let currentLine = 1;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const count = part.count ?? part.value.length;

    if (!part.added && !part.removed) {
      currentLine += count;
      continue;
    }

    if (part.removed) {
      const next = parts[i + 1];
      if (next?.added) {
        const addedCount = next.count ?? next.value.length;
        if (addedCount > 0) {
          changes.push({
            kind: 'modified',
            startLine: currentLine,
            endLine: currentLine + addedCount - 1,
          });
          currentLine += addedCount;
        }
        i++; // consumed paired replacement hunk
      } else if (currentLines.length > 0) {
        if (currentLine === 1) {
          changes.push({ kind: 'deleted-above', startLine: 1, endLine: 1 });
        } else {
          const anchor = Math.min(currentLine - 1, currentLines.length);
          changes.push({
            kind: 'deleted-below',
            startLine: anchor,
            endLine: anchor,
          });
        }
      }
      continue;
    }

    if (part.added && count > 0) {
      changes.push({
        kind: 'added',
        startLine: currentLine,
        endLine: currentLine + count - 1,
      });
      currentLine += count;
    }
  }

  return changes;
}
