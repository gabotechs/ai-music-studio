/**
 * Converts Strudel transpilation, mini-notation, and runtime evaluation errors
 * into editor-agnostic diagnostics with both character offsets and 1-based
 * line/column ranges (ready for Monaco `IMarkerData`).
 */

export interface StrudelDiagnostic {
  /** 0-based start character offset in the document. */
  from: number;
  /** 0-based end character offset in the document. */
  to: number;
  /** 1-based start line number. */
  startLine: number;
  /** 1-based start column number. */
  startColumn: number;
  /** 1-based end line number. */
  endLine: number;
  /** 1-based end column number. */
  endColumn: number;
  severity: 'error' | 'warning' | 'info';
  message: string;
  source: string;
}

interface AcornLikeError extends Error {
  pos?: number;
  raisedAt?: number;
  loc?: { line: number; column: number };
}

interface LineInfo {
  number: number;
  from: number;
  to: number;
  text: string;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function splitLines(code: string): LineInfo[] {
  const rawLines = code.split('\n');
  const lines: LineInfo[] = [];
  let offset = 0;
  for (let i = 0; i < rawLines.length; i++) {
    const text = rawLines[i];
    const from = offset;
    const to = offset + text.length;
    lines.push({ number: i + 1, from, to, text });
    offset = to + 1; // +1 for '\n'
  }
  return lines;
}

function lineAtOffset(lines: LineInfo[], pos: number): LineInfo {
  for (let i = 0; i < lines.length; i++) {
    if (pos <= lines[i].to || i === lines.length - 1) {
      return lines[i];
    }
  }
  return lines[0];
}

function toDiagnostic(
  lines: LineInfo[],
  from: number,
  to: number,
  message: string,
  source: string,
): StrudelDiagnostic {
  const startLineInfo = lineAtOffset(lines, from);
  const endLineInfo = lineAtOffset(lines, Math.max(from, to));
  return {
    from,
    to,
    startLine: startLineInfo.number,
    startColumn: from - startLineInfo.from + 1,
    endLine: endLineInfo.number,
    endColumn: Math.max(from, to) - endLineInfo.from + 1,
    severity: 'error',
    message,
    source,
  };
}

/** Returns the trimmed non-whitespace range of a 1-based line in `lines`. */
function lineRange(
  lines: LineInfo[],
  lineNumber: number,
): { from: number; to: number } {
  const safeLine = clamp(lineNumber, 1, lines.length);
  const line = lines[safeLine - 1];
  const leadingSpaces = line.text.length - line.text.trimStart().length;
  const from = line.from + leadingSpaces;
  const to = line.to > from ? line.to : line.from;
  return { from, to };
}

/** Replaces JS comments with spaces of equal length so regex matches preserve exact offsets. */
function maskComments(code: string): string {
  return code.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (match) =>
    match.replace(/[^\n]/g, ' '),
  );
}

/** Converts a thrown Strudel evaluation error into diagnostics with source ranges. */
export function errorToDiagnostics(
  err: unknown,
  code: string,
): StrudelDiagnostic[] {
  const lines = splitLines(code);
  const maskedCode = maskComments(code);
  const error = err instanceof Error ? (err as AcornLikeError) : null;
  const rawMessage = error?.message || String(err);
  const message =
    error?.name &&
    !rawMessage.startsWith(error.name) &&
    !rawMessage.startsWith('[mini]')
      ? `${error.name}: ${rawMessage}`
      : rawMessage;

  // 1. Acorn / JS SyntaxError with `pos` or `loc: { line, column }`
  if (error && (typeof error.pos === 'number' || error.loc)) {
    let from = 0;
    if (typeof error.pos === 'number') {
      from = clamp(error.pos, 0, code.length);
    } else if (error.loc) {
      const line = lines[clamp(error.loc.line, 1, lines.length) - 1];
      from = clamp(line.from + error.loc.column, line.from, line.to);
    }

    let to = from;
    if (typeof error.raisedAt === 'number' && error.raisedAt > from) {
      to = clamp(error.raisedAt, from, code.length);
    } else {
      const line = lineAtOffset(lines, from);
      if (from < line.to) {
        const rest = line.text.slice(from - line.from);
        const tokenMatch = rest.match(/^\S+/);
        to = from + Math.max(1, tokenMatch ? tokenMatch[0].length : 1);
      } else if (line.from < line.to) {
        from = line.from + (line.text.length - line.text.trimStart().length);
        to = line.to;
      }
    }

    return [toDiagnostic(lines, from, to, message, 'strudel')];
  }

  // 2. Strudel mini-notation parse error: "[mini] parse error at line N: ..."
  const miniMatch = rawMessage.match(/\[mini\]\s+parse error at line (\d+)/i);
  if (miniMatch) {
    const lineNum = Number.parseInt(miniMatch[1], 10);
    const { from, to } = lineRange(lines, lineNum);
    return [toDiagnostic(lines, from, to, message, 'strudel-mini')];
  }

  // 3. ReferenceError: "<ident> is not defined" — pinpoint the identifier in the doc
  const refMatch = rawMessage.match(/^([A-Za-z_$][\w$]*) is not defined$/);
  if (refMatch) {
    const ident = refMatch[1];
    const re = new RegExp(`\\b${ident}\\b`);
    const match = re.exec(maskedCode);
    if (match) {
      return [
        toDiagnostic(
          lines,
          match.index,
          match.index + ident.length,
          message,
          'strudel',
        ),
      ];
    }
  }

  // 3b. TypeError: "...<prop> is not a function" or "<ident> is not a function"
  // Strudel's transpiler strips comments and collapses multiline chains, so stack
  // line numbers don't match the original source; pinpointing the method/ident is exact.
  const methodNotFnMatch = rawMessage.match(
    /\.([A-Za-z_$][\w$]*)\s+is not a function$/,
  );
  if (methodNotFnMatch) {
    const method = methodNotFnMatch[1];
    const re = new RegExp(`\\.${method}\\b`);
    const match = re.exec(maskedCode);
    if (match) {
      return [
        toDiagnostic(
          lines,
          match.index + 1,
          match.index + 1 + method.length,
          message,
          'strudel',
        ),
      ];
    }
  }

  const identNotFnMatch = rawMessage.match(
    /^([A-Za-z_$][\w$]*) is not a function$/,
  );
  if (identNotFnMatch) {
    const ident = identNotFnMatch[1];
    const re = new RegExp(`\\b${ident}\\b`);
    const match = re.exec(maskedCode);
    if (match) {
      return [
        toDiagnostic(
          lines,
          match.index,
          match.index + ident.length,
          message,
          'strudel',
        ),
      ];
    }
  }

  // 4. Runtime stack trace with `<anonymous>:line:col`
  // V8's `new Function` / `AsyncFunction` prepends 2 wrapper lines, so subtract 2.
  if (error?.stack) {
    const stackMatch = error.stack.match(/<anonymous>:(\d+):(\d+)/);
    if (stackMatch) {
      const rawLine = Number.parseInt(stackMatch[1], 10);
      const lineNum = rawLine > 2 ? rawLine - 2 : rawLine;
      if (lineNum >= 1 && lineNum <= lines.length) {
        const { from, to } = lineRange(lines, lineNum);
        return [toDiagnostic(lines, from, to, message, 'strudel')];
      }
    }
  }

  // 5. Fallback: attach diagnostic to the first non-empty line (or line 1)
  const { from, to } = lineRange(lines, 1);
  return [toDiagnostic(lines, from, to, message, 'strudel')];
}
