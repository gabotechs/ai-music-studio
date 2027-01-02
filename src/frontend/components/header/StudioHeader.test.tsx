import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createStore, Provider } from 'jotai';
import { describe, expect, it, vi } from 'vitest';
import type { ProjectGitStatus } from '../../../@common/protocol';
import { createStudioQueryClient, queryKeys } from '../../@common/queries';
import {
  StudioContext,
  type StudioContextValue,
} from '../../studio-engine/StudioContext';
import type {
  ServerConnectionState,
  StudioEngineStatus,
} from '../../studio-engine/useStudioEngine';
import { StudioHeader } from './StudioHeader';

interface RenderHeaderOptions {
  status?: StudioEngineStatus;
  serverConnection?: ServerConnectionState;
  audioState?: string;
  dirty?: boolean;
  gitStatus?: ProjectGitStatus | null;
  onCommitClick?: () => void;
  evaluateCurrent?: () => Promise<void>;
  handleStop?: () => Promise<void>;
  handleUnlock?: () => Promise<void>;
  saveCurrent?: () => Promise<void>;
}

function renderHeader(options: RenderHeaderOptions = {}) {
  const evaluateCurrent =
    options.evaluateCurrent ?? vi.fn().mockResolvedValue(undefined);
  const handleStop = options.handleStop ?? vi.fn().mockResolvedValue(undefined);
  const handleUnlock =
    options.handleUnlock ?? vi.fn().mockResolvedValue(undefined);
  const saveCurrent =
    options.saveCurrent ?? vi.fn().mockResolvedValue(undefined);

  const ctx = {
    status: options.status ?? 'ready',
    serverConnection: options.serverConnection ?? 'connected',
    audioState: options.audioState ?? 'running',
    activeFile: '/projects/demo/track.strudel',
    localSamples: [],
    dirty: options.dirty ?? false,
    handleUnlock,
    saveCurrent,
    evaluateCurrent,
    handleStop,
    handleRefreshSamples: vi.fn().mockResolvedValue([]),
  } as unknown as StudioContextValue;

  const store = createStore();
  const queryClient = createStudioQueryClient();
  queryClient.setQueryData(
    queryKeys.gitStatus('/projects/demo/track.strudel'),
    options.gitStatus ?? null,
  );
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <Provider store={store}>
        <StudioContext value={ctx}>
          <StudioHeader onCommitClick={options.onCommitClick} />
        </StudioContext>
      </Provider>
    </QueryClientProvider>,
  );

  return {
    ...utils,
    evaluateCurrent,
    handleStop,
    handleUnlock,
    saveCurrent,
  };
}

describe('StudioHeader', () => {
  it('collapses Play, Stop, and playing state into a single transport toggle button', async () => {
    const user = userEvent.setup();
    const evaluateCurrent = vi.fn().mockResolvedValue(undefined);
    const handleStop = vi.fn().mockResolvedValue(undefined);

    const { unmount } = renderHeader({
      status: 'ready',
      evaluateCurrent,
      handleStop,
    });

    const playBtn = screen.getByRole('button', { name: /play track/i });
    expect(playBtn).toHaveAttribute('aria-pressed', 'false');
    expect(
      screen.queryByRole('button', { name: /stop playback/i }),
    ).not.toBeInTheDocument();

    await user.click(playBtn);
    expect(evaluateCurrent).toHaveBeenCalledTimes(1);
    expect(handleStop).not.toHaveBeenCalled();

    unmount();

    renderHeader({
      status: 'playing',
      evaluateCurrent,
      handleStop,
    });

    const stopBtn = screen.getByRole('button', { name: /stop playback/i });
    expect(stopBtn).toHaveAttribute('aria-pressed', 'true');
    expect(
      screen.queryByRole('button', { name: /play track/i }),
    ).not.toBeInTheDocument();

    await user.click(stopBtn);
    expect(handleStop).toHaveBeenCalledTimes(1);
  });

  it('omits the audio state badge and shows Unlock Audio only when audio is not running after init', async () => {
    const user = userEvent.setup();
    const handleUnlock = vi.fn().mockResolvedValue(undefined);

    const { unmount: unmountRunning } = renderHeader({
      status: 'ready',
      audioState: 'running',
      handleUnlock,
    });
    expect(screen.queryByText(/audio:/i)).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /unlock audio/i }),
    ).not.toBeInTheDocument();
    unmountRunning();

    const { unmount: unmountInit } = renderHeader({
      status: 'initializing',
      audioState: 'uninitialized',
      handleUnlock,
    });
    expect(
      screen.getByRole('button', { name: /loading audio engine/i }),
    ).toBeDisabled();
    expect(
      screen.queryByRole('button', { name: /unlock audio/i }),
    ).not.toBeInTheDocument();
    unmountInit();

    renderHeader({
      status: 'ready',
      audioState: 'suspended',
      handleUnlock,
    });
    expect(screen.queryByText(/audio:/i)).not.toBeInTheDocument();
    const unlockBtn = screen.getByRole('button', { name: /unlock audio/i });
    await user.click(unlockBtn);
    expect(handleUnlock).toHaveBeenCalledTimes(1);
  });

  it('surfaces an Error badge on evaluation error while keeping Play available to retry', async () => {
    const user = userEvent.setup();
    const evaluateCurrent = vi.fn().mockResolvedValue(undefined);

    renderHeader({
      status: 'error',
      evaluateCurrent,
    });

    expect(screen.getByRole('status')).toHaveTextContent('Error');
    await user.click(screen.getByRole('button', { name: /play track/i }));
    expect(evaluateCurrent).toHaveBeenCalledTimes(1);
  });

  it('shows connection status badges when disconnected or replaced', () => {
    const { unmount } = renderHeader({ serverConnection: 'connected' });
    expect(screen.queryByText(/server offline/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/inactive tab/i)).not.toBeInTheDocument();
    unmount();

    const { unmount: unmountOffline } = renderHeader({
      serverConnection: 'disconnected',
    });
    expect(screen.getByText(/server offline/i)).toBeInTheDocument();
    unmountOffline();

    renderHeader({ serverConnection: 'replaced' });
    expect(screen.getByText(/inactive tab/i)).toBeInTheDocument();
  });

  it('invokes onCommitClick when clicking Commit with uncommitted changes', async () => {
    const user = userEvent.setup();
    const onCommitClick = vi.fn();

    renderHeader({
      onCommitClick,
      gitStatus: {
        initialized: true,
        branch: 'main',
        detached: false,
        head: 'abc1234',
        headShort: 'abc1234',
        hasChanges: true,
        changes: [{ path: 'track.strudel', status: 'modified', kind: 'track' }],
      },
    });

    await user.click(screen.getByRole('button', { name: /^commit$/i }));
    expect(onCommitClick).toHaveBeenCalledTimes(1);
  });
});
