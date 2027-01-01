import assert from 'node:assert/strict';
import { Pattern } from '@strudel/web';
import ts from 'typescript';
import { describe, it } from 'vitest';
import {
  buildLocalSamplesDts,
  buildRuntimePatternDts,
  STRUDEL_BASE_DTS,
} from './strudelTypes.ts';

const runtimePatternDts = buildRuntimePatternDts(
  (Pattern as { prototype?: Record<string, unknown> } | undefined)?.prototype,
);

function typecheckStrudel(code: string, localSamples: string[] = []): string[] {
  const files = new Map<string, string>([
    ['strudel.d.ts', STRUDEL_BASE_DTS],
    ['strudel-runtime.d.ts', runtimePatternDts],
    ['strudel-samples.d.ts', buildLocalSamplesDts(localSamples)],
    ['track.js', code],
  ]);

  const compilerOptions: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2020,
    allowJs: true,
    checkJs: true,
    allowUnusedLabels: true,
    noImplicitAny: false,
    strictFunctionTypes: true,
    noEmit: true,
    lib: ['lib.es2020.d.ts'],
  };

  const defaultHost = ts.createCompilerHost(compilerOptions);
  const host: ts.CompilerHost = {
    ...defaultHost,
    getSourceFile(name, langVersion) {
      const content = files.get(name);
      if (content !== undefined) {
        return ts.createSourceFile(name, content, langVersion);
      }
      return defaultHost.getSourceFile(name, langVersion);
    },
    fileExists(name) {
      return files.has(name) || defaultHost.fileExists(name);
    },
    readFile(name) {
      return files.get(name) ?? defaultHost.readFile(name);
    },
  };

  const program = ts.createProgram([...files.keys()], compilerOptions, host);
  const sourceFile = program.getSourceFile('track.js');
  assert.ok(sourceFile, 'expected virtual track.js source file');

  const diagnostics = [
    ...program.getSyntacticDiagnostics(sourceFile),
    ...program.getSemanticDiagnostics(sourceFile),
  ];

  return diagnostics.map((d) => {
    const msg = ts.flattenDiagnosticMessageText(d.messageText, '\n');
    if (d.file && d.start !== undefined) {
      const pos = d.file.getLineAndCharacterOfPosition(d.start);
      return `L${pos.line + 1}:${pos.character + 1} [TS${d.code}] ${msg}`;
    }
    return `[TS${d.code}] ${msg}`;
  });
}

describe('Strudel TypeScript definitions', () => {
  it('accepts multi-orbit ducking strings and runtime Pattern methods (axel-f)', () => {
    const code = `
setcpm(138 / 4)

const kickClub = s('kick-club*4')
  .duckorbit("2:4")
  .duckdepth("0.85:0.92")
  .duckattack("0.22:0.25")
  .duckonset(0.005)
  .orbit(1)
  .gain(0.54)

const lead = note("<d4 f4 g4 a4>")
  .s('axel-jup-lead')
  .lpdecay(0.13)
  .lpsustain(0.48)
  .shape(0.24)
  .roomlp(6500)
  .orbit(3)

arrange([4, stack(kickClub, lead)])
  .compressor('-14:4:6:0.005:0.08')
  .postgain(0.46)
`;

    assert.deepEqual(
      typecheckStrudel(code, ['kick-club', 'axel-jup-lead']),
      [],
    );
  });

  it('accepts mini-notation and colon-shorthand strings on effects, filters, and transforms', () => {
    const code = `
note("<c2 eb2 g2 bb2>")
  .s("sawtooth")
  .ftype("24db")
  .lpf("<550 800 1100 1450>")
  .lpq("2 4")
  .delay("0.20:0.2206:0.26")
  .room("0.18:1.3")
  .distort("1.5:.40:soft")
  .vib("5.5:0.18")
  .fast("<1 2>")
  .euclid(3, 8, 1)
  .degradeBy("0.1 0.3")
  .sometimesBy(0.2, (x) => x.transpose(12).gain(0.55))
`;

    assert.deepEqual(typecheckStrudel(code), []);
  });

  it('accepts string mini-notation in combinators and zero-argument control wrappers', () => {
    const code = `
const melody = note(cat("c4 e4 g4", "d4 f4 a4"))
const layers = stack("bd*4", "hh*8", melody)
arrange(
  [4, "<c4 e4 g4>"],
  [4, layers]
).note()
`;

    assert.deepEqual(typecheckStrudel(code), []);
  });

  it('still reports genuine type errors for unknown methods and invalid callback arguments', () => {
    const unknownMethodDiags = typecheckStrudel('s("bd").notARealMethod(1)');
    assert.ok(
      unknownMethodDiags.some((d) => d.includes('notARealMethod')),
      `expected unknown method error, got: ${unknownMethodDiags.join('; ')}`,
    );

    const invalidCallbackDiags = typecheckStrudel('s("bd").every(4, 123)');
    assert.ok(
      invalidCallbackDiags.some((d) => d.includes('TS2345')),
      `expected invalid callback error, got: ${invalidCallbackDiags.join('; ')}`,
    );
  });
});
