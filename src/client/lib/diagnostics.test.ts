import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { transpiler } from '@strudel/transpiler';
import { errorToDiagnostics } from './diagnostics.ts';

describe('errorToDiagnostics', () => {
  it('maps real Acorn JS syntax errors from @strudel/transpiler to the offending line', () => {
    const code = 'setcpm(120)\n\ns("bd"';

    let caught: unknown;
    try {
      transpiler(code);
    } catch (err) {
      caught = err;
    }

    assert.ok(caught instanceof Error, 'expected transpiler to throw');
    const diags = errorToDiagnostics(caught, code);
    assert.equal(diags.length, 1);
    assert.equal(diags[0].severity, 'error');
    assert.equal(diags[0].source, 'strudel');
    assert.equal(diags[0].startLine, 3);
    assert.ok(diags[0].to > diags[0].from, 'expected non-empty range');
    assert.match(diags[0].message, /SyntaxError/);
  });

  it('maps real Strudel mini-notation parse errors to the offending line', () => {
    const code = 'setcpm(120)\n  s("bd [sd")';

    let caught: unknown;
    try {
      transpiler(code);
    } catch (err) {
      caught = err;
    }

    assert.ok(caught instanceof Error, 'expected transpiler to throw');
    const diags = errorToDiagnostics(caught, code);
    assert.equal(diags.length, 1);
    assert.equal(diags[0].severity, 'error');
    assert.equal(diags[0].source, 'strudel-mini');
    assert.equal(diags[0].startLine, 2);
    assert.equal(code.slice(diags[0].from, diags[0].to), 's("bd [sd")');
    assert.match(diags[0].message, /\[mini\] parse error at line 2/);
  });

  it('pinpoints ReferenceError identifiers in the document', () => {
    const code = 'setcpm(120)\nmyBrokenFn("bd")';
    const err = new ReferenceError('myBrokenFn is not defined');

    const diags = errorToDiagnostics(err, code);
    assert.equal(diags.length, 1);
    assert.equal(code.slice(diags[0].from, diags[0].to), 'myBrokenFn');
    assert.equal(diags[0].startLine, 2);
    assert.equal(diags[0].startColumn, 1);
    assert.equal(diags[0].message, 'ReferenceError: myBrokenFn is not defined');
  });

  it('pinpoints a typoed method on line 20 even when transpiler collapses multiline chains and comments', () => {
    const code = [
      '// Track title: nope should be ignored in comments',
      '// Another comment',
      'setcpm(120 / 4)',
      '',
      'stack(',
      '  s("bd*4")',
      '    .gain(0.8),',
      '  s("~ sd ~ sd")',
      '    .gain(0.7),',
      '  s("hh*8")',
      '    .gain(0.4),',
      '  note("c2 g2")',
      '    .s("sawtooth")',
      '    .lpf(800)',
      '    .gain(0.6),',
      '  note("c4 e4 g4 b4")',
      '    .s("triangle")',
      '    .room(0.3)',
      '    .delay(0.2)',
      '    .nope(0.5)',
      ')',
    ].join('\n');

    // Simulate V8's stack trace pointing to collapsed transpiled line 2 (+2 wrapper = 4)
    const err = new TypeError(
      'note(...).s(...).room(...).delay(...).nope is not a function',
    );
    err.stack =
      'TypeError: ...nope is not a function\n    at eval (<anonymous>:4:42)';

    const diags = errorToDiagnostics(err, code);
    assert.equal(diags.length, 1);
    assert.equal(diags[0].startLine, 20);
    assert.equal(code.slice(diags[0].from, diags[0].to), 'nope');
  });

  it('extracts line number from <anonymous>:line:col runtime stack traces (accounting for V8 Function wrapper)', () => {
    const code = 'setcpm(120)\n  s("bd").gain(1)\n';
    const err = new Error('custom runtime failure');
    err.stack = 'Error: custom runtime failure\n    at eval (<anonymous>:4:11)';

    const diags = errorToDiagnostics(err, code);
    assert.equal(diags.length, 1);
    assert.equal(diags[0].startLine, 2);
    assert.equal(code.slice(diags[0].from, diags[0].to), 's("bd").gain(1)');
  });

  it('falls back to line 1 when no location information is available', () => {
    const code = 'setcpm(120)\ns("bd")';

    const diags = errorToDiagnostics(new Error('something went wrong'), code);
    assert.equal(diags.length, 1);
    assert.equal(diags[0].startLine, 1);
    assert.equal(code.slice(diags[0].from, diags[0].to), 'setcpm(120)');
  });
});
