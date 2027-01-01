import { describe, expect, it } from 'vitest';
import { computeGitGutterChanges } from './gitGutter';

describe('computeGitGutterChanges', () => {
  it('returns empty changes when unchanged or outside a git repo', () => {
    expect(computeGitGutterChanges(undefined, 's("bd*4")\n')).toEqual([]);
    expect(computeGitGutterChanges('s("bd*4")\n', 's("bd*4")\n')).toEqual([]);
  });

  it('marks all lines added for an untracked file (baseCode === null)', () => {
    expect(computeGitGutterChanges(null, 'line1\nline2\nline3')).toEqual([
      { kind: 'added', startLine: 1, endLine: 3 },
    ]);
  });

  it('classifies added, modified, and deleted lines accurately', () => {
    const base = ['a', 'b', 'c', 'd', 'e'].join('\n');
    const current = [
      'a',
      'b-edited', // line 2: modified
      'c',
      // 'd' deleted after line 3
      'e',
      'f', // line 5: added
      'g', // line 6: added
    ].join('\n');

    expect(computeGitGutterChanges(base, current)).toEqual([
      { kind: 'modified', startLine: 2, endLine: 2 },
      { kind: 'deleted-below', startLine: 3, endLine: 3 },
      { kind: 'added', startLine: 5, endLine: 6 },
    ]);
  });

  it('places deleted-above marker on line 1 when the first line is deleted', () => {
    expect(
      computeGitGutterChanges('first\nsecond\nthird', 'second\nthird'),
    ).toEqual([{ kind: 'deleted-above', startLine: 1, endLine: 1 }]);
  });
});
