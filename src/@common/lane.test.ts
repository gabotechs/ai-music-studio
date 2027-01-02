import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { laneNameForValue, stemGroupForValue, stemGroupRank } from './lane.ts';

describe('laneNameForValue & stemGroupForValue', () => {
  it('uses activeLabel as lane name and normalizes DAW group from label:activeLabel', () => {
    const bass = {
      s: 'sawtooth',
      note: 'c2',
      label: 'bass',
      activeLabel: 'sub-bass',
    };
    assert.equal(laneNameForValue(bass), 'sub-bass');
    assert.equal(stemGroupForValue(bass), 'bass');

    const vox = { s: 'vox_take', label: 'vox', activeLabel: 'lead-vox' };
    assert.equal(laneNameForValue(vox), 'lead-vox');
    assert.equal(stemGroupForValue(vox), 'vocals');
  });

  it('keeps sample/sound lane name when label is a DAW group without activeLabel', () => {
    const kick = { s: 'bd', label: 'drums' };
    assert.equal(laneNameForValue(kick), 'bd');
    assert.equal(stemGroupForValue(kick), 'drums');

    const banked = { bank: 'RolandTR909', s: 'sd', label: 'Drums' };
    assert.equal(laneNameForValue(banked), 'RolandTR909:sd');
    assert.equal(stemGroupForValue(banked), 'drums');
  });

  it('uses non-group label as a custom lane name with no DAW group', () => {
    const custom = { s: 'sawtooth', note: 'e4', label: 'my-pluck' };
    assert.equal(laneNameForValue(custom), 'my-pluck');
    assert.equal(stemGroupForValue(custom), undefined);
  });

  it('orders canonical DAW groups top-to-bottom with untagged last', () => {
    assert.ok(stemGroupRank('drums') < stemGroupRank('bass'));
    assert.ok(stemGroupRank('bass') < stemGroupRank('keys'));
    assert.ok(stemGroupRank('keys') < stemGroupRank('lead'));
    assert.ok(stemGroupRank('lead') < stemGroupRank('fx'));
    assert.ok(stemGroupRank('fx') < stemGroupRank('vocals'));
    assert.ok(stemGroupRank('vocals') < stemGroupRank(undefined));
  });
});
