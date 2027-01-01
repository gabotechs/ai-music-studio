import { beforeEach, describe, expect, it } from 'vitest';
import {
  getMixerSnapshot,
  isLaneAudible,
  resetActiveMixer,
  resetAllMixers,
  setActiveMixerFile,
  toggleLaneMute,
  toggleLaneSolo,
} from './mixerStore';

describe('mixerStore', () => {
  beforeEach(() => {
    resetAllMixers();
  });

  it('mutes individual lanes, solos one or more lanes, and clears opposite flags on the same lane', () => {
    const lanes = [{ name: 'kick' }, { name: 'bass' }, { name: 'lead' }];

    // Mute kick -> only kick is inaudible
    toggleLaneMute('kick');
    expect(isLaneAudible('kick', getMixerSnapshot(), lanes)).toBe(false);
    expect(isLaneAudible('bass', getMixerSnapshot(), lanes)).toBe(true);
    expect(isLaneAudible('lead', getMixerSnapshot(), lanes)).toBe(true);

    // Solo kick -> clears mute on kick and isolates kick
    toggleLaneSolo('kick');
    expect(getMixerSnapshot().muted.has('kick')).toBe(false);
    expect(isLaneAudible('kick', getMixerSnapshot(), lanes)).toBe(true);
    expect(isLaneAudible('bass', getMixerSnapshot(), lanes)).toBe(false);
    expect(isLaneAudible('lead', getMixerSnapshot(), lanes)).toBe(false);

    // Additive solo on bass -> kick + bass audible, lead muted
    toggleLaneSolo('bass');
    expect(isLaneAudible('kick', getMixerSnapshot(), lanes)).toBe(true);
    expect(isLaneAudible('bass', getMixerSnapshot(), lanes)).toBe(true);
    expect(isLaneAudible('lead', getMixerSnapshot(), lanes)).toBe(false);

    // Muting a soloed lane clears its solo flag
    toggleLaneMute('kick');
    expect(getMixerSnapshot().soloed.has('kick')).toBe(false);
    expect(isLaneAudible('kick', getMixerSnapshot(), lanes)).toBe(false);
    expect(isLaneAudible('bass', getMixerSnapshot(), lanes)).toBe(true);

    // Reset restores all lanes
    resetActiveMixer();
    expect(isLaneAudible('kick', getMixerSnapshot(), lanes)).toBe(true);
    expect(isLaneAudible('bass', getMixerSnapshot(), lanes)).toBe(true);
    expect(isLaneAudible('lead', getMixerSnapshot(), lanes)).toBe(true);
  });

  it('keeps mute and solo state scoped per file', () => {
    setActiveMixerFile('/projects/song/track-a.strudel');
    toggleLaneMute('kick');
    toggleLaneSolo('lead');

    setActiveMixerFile('/projects/song/track-b.strudel');
    expect(getMixerSnapshot().muted.size).toBe(0);
    expect(getMixerSnapshot().soloed.size).toBe(0);
    toggleLaneMute('bass');

    // Switching back to track-a restores its exact state
    setActiveMixerFile('/projects/song/track-a.strudel');
    expect(Array.from(getMixerSnapshot().muted)).toEqual(['kick']);
    expect(Array.from(getMixerSnapshot().soloed)).toEqual(['lead']);
  });

  it('ignores stale solo entries that no longer exist in the current lanes', () => {
    toggleLaneSolo('deleted-lead');
    const remaining = [{ name: 'kick' }, { name: 'bass' }];

    expect(isLaneAudible('kick', getMixerSnapshot(), remaining)).toBe(true);
    expect(isLaneAudible('bass', getMixerSnapshot(), remaining)).toBe(true);
  });
});
