import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createStore, Provider } from 'jotai';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectTreeResponse, SampleInfo } from '../../shared/protocol';
import {
  StudioContext,
  type StudioContextValue,
} from '../context/StudioContext';
import {
  isActiveLaneAudible,
  resetAllMixers,
  setActiveMixerFile,
} from '../lib/mixerStore';
import { scheduleTimelineAnalysis } from '../lib/timelineStore';
import { projectTreeAtom, selectedSampleAtom } from '../state/editorAtoms';
import { TimelineVisualizer } from './TimelineVisualizer';

type TimelinePattern = NonNullable<
  Parameters<typeof scheduleTimelineAnalysis>[1]
>;

// jsdom does not implement ResizeObserver
beforeAll(() => {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

function makeFakePattern(
  lanes: Array<{ s: string; note?: string }>,
): TimelinePattern {
  return {
    queryArc(start: number, end: number) {
      const haps = [];
      for (let cycle = Math.floor(start); cycle < Math.ceil(end); cycle++) {
        for (const lane of lanes) {
          haps.push({
            hasOnset: () => true,
            duration: 0.5,
            part: { begin: cycle, end: cycle + 0.5 },
            whole: { begin: cycle, end: cycle + 0.5 },
            value: { s: lane.s, ...(lane.note ? { note: lane.note } : {}) },
          });
        }
      }
      return haps;
    },
  };
}

function renderTimeline(
  overrides: Partial<StudioContextValue> = {},
  projectTree: ProjectTreeResponse | null = null,
) {
  const store = createStore();
  if (projectTree) {
    store.set(projectTreeAtom, projectTree);
  }
  const ctx: StudioContextValue = {
    status: 'stopped',
    evaluateCurrent: vi.fn().mockResolvedValue(undefined),
    handlePause: vi.fn(),
    handleResume: vi.fn().mockResolvedValue(undefined),
    handleStop: vi.fn(),
    ...overrides,
  } as unknown as StudioContextValue;

  return {
    ctx,
    store,
    ...render(
      <Provider store={store}>
        <StudioContext value={ctx}>
          <TimelineVisualizer />
        </StudioContext>
      </Provider>,
    ),
  };
}

describe('TimelineVisualizer', () => {
  beforeEach(() => {
    scheduleTimelineAnalysis('', null);
    resetAllMixers();
  });

  it('displays the timeline for a saved track even when playback is stopped', async () => {
    const pattern = makeFakePattern([{ s: 'bd' }, { s: 'piano', note: 'c3' }]);
    scheduleTimelineAnalysis('stack(s("bd"), note("c3").s("piano"))', pattern);

    renderTimeline({ status: 'stopped' });

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /all \(1\)/i }),
      ).toBeInTheDocument();
    });
    expect(screen.getByText(/cycle 1\.1 \/ 1/i)).toBeInTheDocument();
  });

  it('triggers handlePause when clicking Pause during playback, and handleStop on Reset', async () => {
    const user = userEvent.setup();
    const handlePause = vi.fn();
    const handleStop = vi.fn();

    renderTimeline({
      status: 'playing',
      handlePause,
      handleStop,
    });

    await user.click(screen.getByRole('button', { name: /pause/i }));
    expect(handlePause).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: /stop and rewind/i }));
    expect(handleStop).toHaveBeenCalledTimes(1);
  });

  it('starts playback via evaluateCurrent when clicking Play from ready state', async () => {
    const user = userEvent.setup();
    const evaluateCurrent = vi.fn().mockResolvedValue(undefined);

    renderTimeline({
      status: 'ready',
      evaluateCurrent,
    });

    await user.click(screen.getByRole('button', { name: /play/i }));
    expect(evaluateCurrent).toHaveBeenCalledTimes(1);
  });

  it('opens the Sample Editor when clicking a sample lane in the track column and prefers project samples over shared ones', async () => {
    const user = userEvent.setup();
    const projectKick: SampleInfo = {
      id: 'kick-club',
      scope: 'project',
      url: '/samples/__project/demo/kick-club.v1.wav',
      name: 'Local Club Kick',
      description: '',
      hasMetadata: true,
    };
    const sharedKick: SampleInfo = {
      id: 'kick-club',
      scope: 'shared',
      url: '/samples/kick-club.wav',
      name: 'Shared Club Kick',
      description: '',
      hasMetadata: true,
    };
    const sharedClap: SampleInfo = {
      id: 'clap-808',
      scope: 'shared',
      url: '/samples/clap-808.wav',
      name: '808 Clap',
      description: '',
      hasMetadata: true,
    };

    const pattern = makeFakePattern([
      { s: 'kick-club' },
      { s: 'clap-808' },
      { s: 'sawtooth', note: 'c3' },
    ]);
    scheduleTimelineAnalysis(
      'stack(s("kick-club"), s("clap-808"), note("c3").s("sawtooth"))',
      pattern,
    );

    const { store } = renderTimeline(
      { status: 'stopped' },
      {
        ok: true,
        projectName: 'demo',
        tracks: [],
        projectSamples: [projectKick],
        sharedSamples: [sharedKick, sharedClap],
      },
    );

    const kickBtn = await screen.findByRole('button', { name: 'kick-club' });
    const clapBtn = screen.getByRole('button', { name: 'clap-808' });
    // Built-in synth lane is displayed as text, not a sample navigation button
    expect(screen.getByText('sawtooth')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'sawtooth' }),
    ).not.toBeInTheDocument();

    await user.click(kickBtn);
    expect(store.get(selectedSampleAtom)).toEqual(projectKick);

    await user.click(clapBtn);
    expect(store.get(selectedSampleAtom)).toEqual(sharedClap);
  });

  it('toggles per-lane Mute, Solo, and Reset in the track column and updates audio audibility', async () => {
    const user = userEvent.setup();
    setActiveMixerFile('/projects/demo/track.strudel');

    const pattern = makeFakePattern([
      { s: 'kick-club' },
      { s: 'clap-808' },
      { s: 'bass-sub' },
    ]);
    scheduleTimelineAnalysis(
      'stack(s("kick-club"), s("clap-808"), s("bass-sub"))',
      pattern,
    );

    renderTimeline({ status: 'stopped' });

    const muteKick = await screen.findByRole('button', {
      name: 'Mute kick-club',
    });
    const soloBass = screen.getByRole('button', { name: 'Solo bass-sub' });
    expect(
      screen.queryByRole('button', { name: /^reset$/i }),
    ).not.toBeInTheDocument();

    // Mute kick-club -> only kick-club becomes inaudible
    await user.click(muteKick);
    expect(muteKick).toHaveAttribute('aria-pressed', 'true');
    expect(isActiveLaneAudible('kick-club')).toBe(false);
    expect(isActiveLaneAudible('clap-808')).toBe(true);
    expect(isActiveLaneAudible('bass-sub')).toBe(true);
    expect(
      screen.getByRole('button', { name: /^reset$/i }),
    ).toBeInTheDocument();

    // Solo bass-sub -> only bass-sub is audible
    await user.click(soloBass);
    expect(soloBass).toHaveAttribute('aria-pressed', 'true');
    expect(isActiveLaneAudible('kick-club')).toBe(false);
    expect(isActiveLaneAudible('clap-808')).toBe(false);
    expect(isActiveLaneAudible('bass-sub')).toBe(true);

    // Reset clears all mute/solo flags and hides Reset button
    await user.click(screen.getByRole('button', { name: /^reset$/i }));
    expect(isActiveLaneAudible('kick-club')).toBe(true);
    expect(isActiveLaneAudible('clap-808')).toBe(true);
    expect(isActiveLaneAudible('bass-sub')).toBe(true);
    expect(
      screen.queryByRole('button', { name: /^reset$/i }),
    ).not.toBeInTheDocument();
  });
});
