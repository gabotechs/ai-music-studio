import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createStore, Provider } from 'jotai';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  StudioContext,
  type StudioContextValue,
} from '../context/StudioContext';
import { scheduleTimelineAnalysis } from '../lib/timelineStore';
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

function renderTimeline(overrides: Partial<StudioContextValue> = {}) {
  const store = createStore();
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
});
