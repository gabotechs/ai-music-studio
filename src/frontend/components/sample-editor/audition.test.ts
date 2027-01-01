import * as strudelWeb from '@strudel/web';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  getTimelineSnapshot,
  scheduleTimelineAnalysis,
} from '../../studio-engine/timelineStore';
import { createStrudelAuditionPlayer } from './audition';

beforeAll(() => {
  // Mirror initStrudel's global DSL registration without needing Web Audio in jsdom.
  Object.assign(globalThis, strudelWeb);
});

afterEach(() => {
  scheduleTimelineAnalysis('', null);
});

describe('createStrudelAuditionPlayer', () => {
  it('plays and stops a Strudel snippet without touching the song timeline store', async () => {
    const songPattern = {
      queryArc(start: number, end: number) {
        const haps = [];
        for (let c = Math.floor(start); c < Math.ceil(end); c++) {
          haps.push({
            hasOnset: () => true,
            duration: 0.5,
            part: { begin: c, end: c + 0.5 },
            whole: { begin: c, end: c + 0.5 },
            value: { s: 'song-kick' },
          });
        }
        return haps;
      },
    };
    scheduleTimelineAnalysis('s("song-kick")', songPattern);
    await vi.waitFor(() => {
      expect(getTimelineSnapshot().lanes).toHaveLength(1);
    });
    const beforeSnapshot = getTimelineSnapshot();

    const states: boolean[] = [];
    const onTrigger = vi.fn().mockResolvedValue(undefined);
    let now = 0;

    const player = createStrudelAuditionPlayer({
      onStateChange: (playing) => states.push(playing),
      prepareAudio: async () => {},
      getTime: () => {
        now += 0.05;
        return now;
      },
      onTrigger,
    });

    await player.play('setcpm(120)\nnote("c4 d4 e4 g4").s("test-sample")');
    expect(player.isPlaying()).toBe(true);
    expect(states).toEqual([true]);

    // Song timeline snapshot and lanes must remain completely untouched
    expect(getTimelineSnapshot()).toBe(beforeSnapshot);
    expect(getTimelineSnapshot().lanes.map((l) => l.name)).toEqual([
      'song-kick',
    ]);

    player.stop();
    expect(player.isPlaying()).toBe(false);
    expect(states).toEqual([true, false]);
  });

  it('rejects snippets that do not evaluate to a playable Strudel pattern', async () => {
    const player = createStrudelAuditionPlayer({
      prepareAudio: async () => {},
      getTime: () => 0,
      onTrigger: vi.fn().mockResolvedValue(undefined),
    });

    await expect(player.play('1 + 1')).rejects.toThrow(/playable/i);
    expect(player.isPlaying()).toBe(false);
  });
});
