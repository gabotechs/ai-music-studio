/**
 * Converts Strudel transpilation, mini-notation, and runtime evaluation errors
 * into CodeMirror `@codemirror/lint` diagnostics with accurate source ranges.
 */
import type { Diagnostic } from '@codemirror/lint';
import type { Text } from '@codemirror/state';

interface AcornLikeError extends Error {
  pos?: number;
  raisedAt?: number;
  loc?: { line: number; column: number };
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

/** Returns the trimmed non-whitespace range of a 1-based line in `doc`. */
function lineRange(doc: Text, lineNumber: number): { from: number; to: number } {
  const safeLine = clamp(lineNumber, 1, doc.lines);
  const line = doc.line(safeLine);
  const leadingSpaces = line.text.length - line.text.trimStart().length;
  const from = line.from + leadingSpaces;
  const to = line.to > from ? line.to : line.from;
  return { from, to };
}

/** Converts a thrown Strudel evaluation error into CodeMirror diagnostics. */
export function errorToDiagnostics(err: unknown, doc: Text): Diagnostic[] {
  const error = err instanceof Error ? (err as AcornLikeError) : null;
  const rawMessage = error?.message || String(err);
  const message = error?.name && !rawMessage.startsWith(error.name) && !rawMessage.startsWith('[mini]')
    ? `${error.name}: ${rawMessage}`
    : rawMessage;

  // 1. Acorn / JS SyntaxError with `pos` or `loc: { line, column }`
  if (error && (typeof error.pos === 'number' || error.loc)) {
    let from = 0;
    if (typeof error.pos === 'number') {
      from = clamp(error.pos, 0, doc.length);
    } else if (error.loc) {
      const line = doc.line(clamp(error.loc.line, 1, doc.lines));
      from = clamp(line.from + error.loc.column, line.from, line.to);
    }

    let to = from;
    if (typeof error.raisedAt === 'number' && error.raisedAt > from) {
      to = clamp(error.raisedAt, from, doc.length);
    } else {
      const line = doc.lineAt(from);
      if (from < line.to) {
        // Highlight to the end of the current token or at least 1 character
        const rest = line.text.slice(from - line.from);
        const tokenMatch = rest.match(/^\S+/);
        to = from + Math.max(1, tokenMatch ? tokenMatch[0].length : 1);
      } else if (line.from < line.to) {
        // Error at end of line (e.g. missing closing paren): highlight the line
        from = line.from + (line.text.length - line.text.trimStart().length);
        to = line.to;
      }
    }

    return [{ from, to, severity: 'error', message, source: 'strudel' }];
  }

  // 2. Strudel mini-notation parse error: "[mini] parse error at line N: ..."
  const miniMatch = rawMessage.match(/\[mini\]\s+parse error at line (\d+)/i);
  if (miniMatch) {
    const lineNum = Number.parseInt(miniMatch[1], 10);
    const { from, to } = lineRange(doc, lineNum);
    return [{ from, to, severity: 'error', message, source: 'strudel-mini' }];
  }

  // 3. ReferenceError: "<ident> is not defined" — pinpoint the identifier in the doc
  const refMatch = rawMessage.match(/^([A-Za-z_$][\w$]*) is not defined$/);
  if (refMatch) {
    const ident = refMatch[1];
    const re = new RegExp(`\\b${ident}\\b`);
    const match = re.exec(doc.toString());
    if (match) {
      return [
        {
          from: match.index,
          to: match.index + ident.length,
          severity: 'error',
          message,
          source: 'strudel',
        },
      ];
    }
  }

  // 4. Runtime stack trace with `<anonymous>:line:col`
  if (error?.stack) {
    const stackMatch = error.stack.match(/<anonymous>:(\d+):(\d+)/);
    if (stackMatch) {
      const lineNum = Number.parseInt(stackMatch[1], 10);
      if (lineNum >= 1 && lineNum <= doc.lines) {
        const { from, to } = lineRange(doc, lineNum);
        return [{ from, to, severity: 'error', message, source: 'strudel' }];
      }
    }
  }

  // 5. Fallback: attach diagnostic to the first non-empty line (or line 1)
  const { from, to } = lineRange(doc, 1);
  return [{ from, to, severity: 'error', message, source: 'strudel' }];
}
