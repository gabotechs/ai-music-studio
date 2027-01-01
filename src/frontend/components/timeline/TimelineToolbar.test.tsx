import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { TimelineToolbar, type TimelineToolbarProps } from './TimelineToolbar';

function renderToolbar(overrides: Partial<TimelineToolbarProps> = {}) {
  const props: TimelineToolbarProps = {
    visible: true,
    isPlaying: false,
    loopCycles: 20,
    viewWindow: 16,
    viewStart: 0,
    viewEnd: 16,
    followPlayhead: true,
    readoutRef: createRef(),
    onToggleVisible: vi.fn(),
    onTogglePlayPause: vi.fn(),
    onRewind: vi.fn(),
    onChangeViewWindow: vi.fn(),
    onStepView: vi.fn(),
    onToggleFollow: vi.fn(),
    ...overrides,
  };
  return { props, ...render(<TimelineToolbar {...props} />) };
}

describe('TimelineToolbar', () => {
  it('shows only bar presets smaller than loopCycles and triggers view window changes', async () => {
    const user = userEvent.setup();
    const { props, rerender } = renderToolbar({
      loopCycles: 20,
      viewWindow: 16,
    });

    // 8 and 16 are < 20; 32 is hidden
    expect(screen.getByRole('button', { name: '8' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '16' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: '32' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'All (20)' }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '8' }));
    expect(props.onChangeViewWindow).toHaveBeenCalledWith(8);

    await user.click(screen.getByRole('button', { name: 'All (20)' }));
    expect(props.onChangeViewWindow).toHaveBeenCalledWith('all');

    // Collapsed state hides view controls
    rerender(<TimelineToolbar {...props} visible={false} />);
    expect(
      screen.queryByRole('button', { name: 'All (20)' }),
    ).not.toBeInTheDocument();
  });

  it('shows chunk navigation and Follow toggle only when zoomed in and updates boundary disabled states', async () => {
    const user = userEvent.setup();
    const { props, rerender } = renderToolbar({
      loopCycles: 56,
      viewWindow: 16,
      viewStart: 16,
      viewEnd: 32,
      followPlayhead: true,
    });

    const prevBtn = screen.getByRole('button', {
      name: /previous timeline chunk/i,
    });
    const nextBtn = screen.getByRole('button', {
      name: /next timeline chunk/i,
    });
    const followBtn = screen.getByRole('button', { name: /follow playhead/i });

    expect(screen.getByLabelText(/visible bar range/i)).toHaveTextContent(
      '17–32',
    );
    expect(prevBtn).toBeEnabled();
    expect(nextBtn).toBeEnabled();
    expect(followBtn).toHaveAttribute('aria-pressed', 'true');

    await user.click(prevBtn);
    expect(props.onStepView).toHaveBeenCalledWith(-1);

    await user.click(nextBtn);
    expect(props.onStepView).toHaveBeenCalledWith(1);

    await user.click(followBtn);
    expect(props.onToggleFollow).toHaveBeenCalledTimes(1);

    // At start of song, Prev is disabled
    rerender(
      <TimelineToolbar
        {...props}
        viewStart={0}
        viewEnd={16}
        followPlayhead={false}
      />,
    );
    expect(prevBtn).toBeDisabled();
    expect(nextBtn).toBeEnabled();
    expect(followBtn).toHaveAttribute('aria-pressed', 'false');

    // At end of song (41-56), Next is disabled
    rerender(<TimelineToolbar {...props} viewStart={40} viewEnd={56} />);
    expect(prevBtn).toBeEnabled();
    expect(nextBtn).toBeDisabled();

    // Full zoomout hides chunk navigation & Follow
    rerender(
      <TimelineToolbar
        {...props}
        viewWindow="all"
        viewStart={0}
        viewEnd={56}
      />,
    );
    expect(
      screen.queryByRole('button', { name: /previous timeline chunk/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /follow playhead/i }),
    ).not.toBeInTheDocument();
  });
});
