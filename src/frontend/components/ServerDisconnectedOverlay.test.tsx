import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  StudioContext,
  type StudioContextValue,
} from '../studio-engine/StudioContext';
import type { ServerConnectionState } from '../studio-engine/useStudioEngine';
import { ServerDisconnectedOverlay } from './ServerDisconnectedOverlay';

function renderOverlay(
  serverConnection: ServerConnectionState,
  handleReconnectServer = vi.fn(),
) {
  const ctx = {
    serverConnection,
    handleReconnectServer,
  } as unknown as StudioContextValue;

  const utils = render(
    <StudioContext value={ctx}>
      <ServerDisconnectedOverlay />
    </StudioContext>,
  );

  return { ...utils, handleReconnectServer };
}

describe('ServerDisconnectedOverlay', () => {
  it('stays hidden while connecting or connected', () => {
    const { unmount } = renderOverlay('connecting');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    unmount();

    renderOverlay('connected');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('shows a blocking alertdialog when disconnected and lets the user retry immediately', async () => {
    const user = userEvent.setup();
    const { handleReconnectServer } = renderOverlay('disconnected');

    const dialog = screen.getByRole('alertdialog', {
      name: /studio server disconnected/i,
    });
    expect(dialog).toHaveAttribute('aria-modal', 'true');

    const retryButton = screen.getByRole('button', { name: /retry now/i });
    expect(retryButton).toBeEnabled();

    await user.click(retryButton);
    expect(handleReconnectServer).toHaveBeenCalledTimes(1);
  });

  it('keeps the overlay visible and disables the retry button while reconnecting', () => {
    renderOverlay('reconnecting');

    expect(
      screen.getByRole('alertdialog', { name: /studio server disconnected/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /reconnecting/i }),
    ).toBeDisabled();
  });

  it('shows the superseded-tab state with a Take over here action when replaced', async () => {
    const user = userEvent.setup();
    const { handleReconnectServer } = renderOverlay('replaced');

    expect(
      screen.getByRole('alertdialog', { name: /opened in another tab/i }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/ai-music-studio play/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /take over here/i }));
    expect(handleReconnectServer).toHaveBeenCalledTimes(1);
  });
});
