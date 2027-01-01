import assert from 'node:assert/strict';
import test from 'node:test';
import { checkStrudelCode } from './check.ts';

test('checkStrudelCode evaluates valid Strudel code and reports bpm, lanes, silent bars, and unknown sounds', async () => {
  const code = `
setcpm(150 / 4)
arrange(
  [2, stack(note("d4 f4").s("sawtooth"), s("kick-909*4"))],
  [1, silence],
  [1, s("missing-sample")]
)
`;
  const result = await checkStrudelCode({
    code,
    ranges: [{ startBar: 1, endBar: 4 }],
    knownSounds: new Set(['sawtooth', 'kick-909']),
  });

  assert.equal(result.ok, true);
  assert.equal(result.bpm, 150);
  assert.equal(result.cps, 0.625);
  assert.deepEqual(result.silentBars, [3]);
  assert.deepEqual(result.unknownSounds, ['missing-sample']);
  assert.ok(result.activeLanes.includes('sawtooth'));
  assert.ok(result.activeLanes.includes('kick-909'));
  assert.ok(result.activeLanes.includes('missing-sample'));
});

test('checkStrudelCode catches Strudel double-quote transpiler runtime traps', async () => {
  // Double-quoted strings are transpiled into Pattern objects by Strudel,
  // so calling JS String methods like `.replaceAll()` on them throws at eval.
  const badCode = `
const helper = (pat) => s(pat.replaceAll("x", "bd"));
helper("x ~ x ~")
`;
  await assert.rejects(
    () => checkStrudelCode({ code: badCode }),
    /replaceAll is not a function/,
  );
});

test('checkStrudelCode reports per-section summaries when multiple bar ranges are queried', async () => {
  const code = `
setcpm(120 / 4)
arrange(
  [2, s("kick-909*4")],
  [2, note("c4 e4").s("supersaw")]
)
`;
  const result = await checkStrudelCode({
    code,
    ranges: [
      { startBar: 1, endBar: 2 },
      { startBar: 3, endBar: 4 },
    ],
  });

  assert.equal(result.sections?.length, 2);
  assert.deepEqual(result.sections?.[0].activeLanes, ['kick-909']);
  assert.deepEqual(result.sections?.[1].activeLanes, ['supersaw']);
  assert.deepEqual(result.silentBars, []);
});
