import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Text } from '@codemirror/state';
import { transpiler } from '@strudel/transpiler';
import { errorToDiagnostics } from './diagnostics.ts';

describe('errorToDiagnostics', () => {
  it('maps real Acorn JS syntax errors from @strudel/transpiler to the offending line', () => {
    const code = 'setcpm(120)\n\ns("bd"';
    const doc = Text.of(code.split('\n'));

    let caught: unknown;
    try {
      transpiler(code);
    } catch (err) {
      caught = err;
    }

    assert.ok(caught instanceof Error, 'expected transpiler to throw');
    const diags = errorToDiagnostics(caught, doc);
    assert.equal(diags.length, 1);
    assert.equal(diags[0].severity, 'error');
    assert.equal(diags[0].source, 'strudel');
    assert.equal(doc.lineAt(diags[0].from).number, 3);
    assert.ok(diags[0].to > diags[0].from, 'expected non-empty range');
    assert.match(diags[0].message, /SyntaxError/);
  });

  it('maps real Strudel mini-notation parse errors to the offending line', () => {
    const code = 'setcpm(120)\n  s("bd [sd")';
    const doc = Text.of(code.split('\n'));

    let caught: unknown;
    try {
      transpiler(code);
    } catch (err) {
      caught = err;
    }

    assert.ok(caught instanceof Error, 'expected transpiler to throw');
    const diags = errorToDiagnostics(caught, doc);
    assert.equal(diags.length, 1);
    assert.equal(diags[0].severity, 'error');
    assert.equal(diags[0].source, 'strudel-mini');
    assert.equal(doc.lineAt(diags[0].from).number, 2);
    assert.equal(doc.sliceString(diags[0].from, diags[0].to), 's("bd [sd")');
    assert.match(diags[0].message, /\[mini\] parse error at line 2/);
  });

  it('pinpoints ReferenceError identifiers in the document', () => {
    const code = 'setcpm(120)\nmyBrokenFn("bd")';
    const doc = Text.of(code.split('\n'));
    const err = new ReferenceError('myBrokenFn is not defined');

    const diags = errorToDiagnostics(err, doc);
    assert.equal(diags.length, 1);
    assert.equal(doc.sliceString(diags[0].from, diags[0].to), 'myBrokenFn');
    assert.equal(diags[0].message, 'ReferenceError: myBrokenFn is not defined');
  });

  it('extracts line number from <anonymous>:line:col runtime stack traces', () => {
    const code = 'setcpm(120)\n  s("bd").nope()\n';
    const doc = Text.of(code.split('\n'));
    const err = new TypeError('s(...).nope is not a function');
    err.stack = 'TypeError: s(...).nope is not a function\n    at eval (<anonymous>:2:11)';

    const diags = errorToDiagnostics(err, doc);
    assert.equal(diags.length, 1);
    assert.equal(doc.lineAt(diags[0].from).number, 2);
    assert.equal(doc.sliceString(diags[0].from, diags[0].to), 's("bd").nope()');
  });

  it('falls back to line 1 when no location information is available', () => {
    const code = 'setcpm(120)\ns("bd")';
    const doc = Text.of(code.split('\n'));

    const diags = errorToDiagnostics(new Error('something went wrong'), doc);
    assert.equal(diags.length, 1);
    assert.equal(doc.lineAt(diags[0].from).number, 1);
    assert.equal(doc.sliceString(diags[0].from, diags[0].to), 'setcpm(120)');
  });
});
