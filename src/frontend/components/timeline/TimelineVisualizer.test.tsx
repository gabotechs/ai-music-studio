import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createStore, Provider } from 'jotai';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ProjectTreeResponse,
  SampleInfo,
} from '../../../@common/protocol';
import { selectedSampleKeyAtom } from '../../@common/atoms';
import { createStudioQueryClient, queryKeys } from '../../@common/queries';
import {
  StudioContext,
  type StudioContextValue,
} from '../../studio-engine/StudioContext';
import { getPlaybackSnapshot, seekPlayback } from '../../studio-engine/strudel';
import { scheduleTimelineAnalysis } from '../../studio-engine/timelineStore';
import {
  isActiveLaneAudible,
  resetAllMixers,
  setActiveMixerFile,
} from './mixerStore';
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
  lanes: Array<{
    s: string;
    note?: string;
    locations?: Array<{ start: number; end: number }>;
  }>,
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
            ...(lane.locations
              ? { context: { locations: lane.locations } }
              : {}),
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
  const queryClient = createStudioQueryClient();
  queryClient.setQueryData(
    queryKeys.projectTree(overrides.activeFile ?? null),
    projectTree,
  );
  const ctx: StudioContextValue = {
    status: 'stopped',
    activeFile: null,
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
      <QueryClientProvider client={queryClient}>
        <Provider store={store}>
          <StudioContext value={ctx}>
            <TimelineVisualizer />
          </StudioContext>
        </Provider>
      </QueryClientProvider>,
    ),
  };
}

describe('TimelineVisualizer', () => {
  beforeEach(() => {
    scheduleTimelineAnalysis('', null);
    resetAllMixers();
    seekPlayback(0);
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
    expect(store.get(selectedSampleKeyAtom)).toEqual({
      scope: projectKick.scope,
      id: projectKick.id,
    });

    await user.click(clapBtn);
    expect(store.get(selectedSampleKeyAtom)).toEqual({
      scope: sharedClap.scope,
      id: sharedClap.id,
    });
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

  it('jumps to source code on note click and exclusively moves the playhead from the top bar-number ruler', async () => {
    const code = 'stack(s("kick-club"), note("e3").s("bass-sub"))';
    const noteStart = code.indexOf('e3');
    const noteEnd = noteStart + 2;
    const revealRange = vi.fn();
    seekPlayback(0);

    const pattern = makeFakePattern([
      { s: 'kick-club' },
      {
        s: 'bass-sub',
        note: 'e3',
        locations: [{ start: noteStart, end: noteEnd }],
      },
    ]);
    scheduleTimelineAnalysis(code, pattern);

    const { container } = renderTimeline({
      status: 'stopped',
      editorRef: {
        current: {
          getValue: () => code,
          setValue: vi.fn(),
          setError: vi.fn(),
          revealRange,
        },
      },
    });

    await screen.findByRole('button', { name: 'Mute bass-sub' });
    const canvas = container.querySelector('canvas');
    expect(canvas).not.toBeNull();
    if (!canvas) throw new Error('Expected timeline canvas');

    // Mock canvas box: width 400, default height 160 (ruler y 0..22, lane 0 y 22..91, lane 1 y 91..160)
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      left: 100,
      top: 50,
      right: 500,
      bottom: 210,
      width: 400,
      height: 160,
      x: 100,
      y: 50,
      toJSON: () => ({}),
    });

    // Clicking a note block jumps to code and leaves the playhead at 0
    fireEvent.pointerDown(canvas, { clientX: 180, clientY: 170 });
    fireEvent.pointerUp(window, { clientX: 180, clientY: 170 });
    expect(revealRange).toHaveBeenCalledTimes(1);
    expect(revealRange).toHaveBeenCalledWith(noteStart, noteEnd);
    expect(getPlaybackSnapshot().now).toBe(0);

    // Clicking or dragging in empty lane space below the ruler does NOT move the playhead
    revealRange.mockClear();
    fireEvent.pointerDown(canvas, { clientX: 400, clientY: 170 });
    fireEvent.pointerMove(window, { clientX: 450, clientY: 170 });
    fireEvent.pointerUp(window, { clientX: 450, clientY: 170 });
    expect(revealRange).not.toHaveBeenCalled();
    expect(getPlaybackSnapshot().now).toBe(0);

    // Clicking and dragging on the top bar-number ruler (relY = 10 < 22) moves the playhead
    fireEvent.pointerDown(canvas, { clientX: 250, clientY: 60 });
    fireEvent.pointerMove(window, { clientX: 350, clientY: 60 });
    fireEvent.pointerUp(window, { clientX: 350, clientY: 60 });
    expect(revealRange).not.toHaveBeenCalled();
    expect(getPlaybackSnapshot().now).toBeGreaterThan(0);
  });

  it('navigates back to the previous 16-bar chunk on a 56-bar song without zooming out or moving the playhead', async () => {
    const user = userEvent.setup();
    const code = 'stack(note("c3").s("lead"), note("e3").s("lead"))';
    const bar1Loc = { start: code.indexOf('c3'), end: code.indexOf('c3') + 2 };
    const bar17Loc = { start: code.indexOf('e3'), end: code.indexOf('e3') + 2 };
    const revealRange = vi.fn();

    // 56-bar repeating arrangement with distinct notes per bar so loopCycles = 56
    const fiftySixBarPattern: TimelinePattern = {
      queryArc(start: number, end: number) {
        const haps = [];
        for (let cycle = Math.floor(start); cycle < Math.ceil(end); cycle++) {
          const bar = cycle % 56;
          const isBar1 = bar === 0;
          const isBar17 = bar === 16;
          haps.push({
            hasOnset: () => true,
            duration: 1,
            part: { begin: cycle, end: cycle + 1 },
            whole: { begin: cycle, end: cycle + 1 },
            value: {
              s: 'lead',
              note: isBar1 ? 'c3' : isBar17 ? 'e3' : `n${bar}`,
            },
            ...(isBar1
              ? { context: { locations: [bar1Loc] } }
              : isBar17
                ? { context: { locations: [bar17Loc] } }
                : {}),
          });
        }
        return haps;
      },
    };

    // Playhead has already advanced into the second 16-bar chunk (bar 21, cycle 20)
    seekPlayback(20);
    scheduleTimelineAnalysis(code, fiftySixBarPattern);

    const { container } = renderTimeline({
      status: 'stopped',
      editorRef: {
        current: {
          getValue: () => code,
          setValue: vi.fn(),
          setError: vi.fn(),
          revealRange,
        },
      },
    });

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /all \(56\)/i }),
      ).toBeInTheDocument();
    });

    // Follow mode auto-displays bars 17-32 while playhead is at cycle 20
    const rangeLabel = screen.getByLabelText(/visible bar range/i);
    expect(rangeLabel).toHaveTextContent('17–32');
    const followBtn = screen.getByRole('button', { name: /follow playhead/i });
    expect(followBtn).toHaveAttribute('aria-pressed', 'true');

    // Step back to the previous 16-bar chunk (bars 1-16) without moving playhead
    await user.click(
      screen.getByRole('button', { name: /previous timeline chunk/i }),
    );
    expect(rangeLabel).toHaveTextContent('1–16');
    expect(followBtn).toHaveAttribute('aria-pressed', 'false');
    expect(getPlaybackSnapshot().now).toBe(20);

    // Clicking the note at bar 1 hits bar 1's source location while playhead stays at 20
    const canvas = container.querySelector('canvas');
    if (!canvas) throw new Error('Expected timeline canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 400,
      bottom: 160,
      width: 400,
      height: 160,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    fireEvent.pointerDown(canvas, { clientX: 10, clientY: 80 });
    fireEvent.pointerUp(window, { clientX: 10, clientY: 80 });
    expect(revealRange).toHaveBeenCalledWith(bar1Loc.start, bar1Loc.end);
    expect(getPlaybackSnapshot().now).toBe(20);

    // Pan forward with horizontal wheel scroll without moving playhead
    fireEvent.wheel(canvas, { deltaX: 200, deltaY: 0 });
    expect(rangeLabel).toHaveTextContent('9–24');
    expect(getPlaybackSnapshot().now).toBe(20);

    // Navigate using overview slider keyboard controls without moving playhead
    const overviewSlider = screen.getByRole('slider', {
      name: /timeline viewport position/i,
    });
    fireEvent.keyDown(overviewSlider, { key: 'End' });
    expect(rangeLabel).toHaveTextContent('41–56');
    expect(getPlaybackSnapshot().now).toBe(20);

    // Clicking Follow snaps back to the playhead's chunk (17-32) without moving playhead
    await user.click(followBtn);
    expect(rangeLabel).toHaveTextContent('17–32');
    expect(followBtn).toHaveAttribute('aria-pressed', 'true');
    expect(getPlaybackSnapshot().now).toBe(20);
  });
});
