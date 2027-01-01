import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { TimelineToolbar } from './TimelineToolbar';

describe('TimelineToolbar', () => {
  it('shows only bar presets smaller than loopCycles and triggers view window changes', async () => {
    const user = userEvent.setup();
    const onChangeViewWindow = vi.fn();

    const { rerender } = render(
      <TimelineToolbar
        visible={true}
        isPlaying={false}
        loopCycles={20}
        viewWindow={16}
        readoutRef={createRef()}
        onToggleVisible={vi.fn()}
        onTogglePlayPause={vi.fn()}
        onRewind={vi.fn()}
        onChangeViewWindow={onChangeViewWindow}
      />,
    );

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
    expect(onChangeViewWindow).toHaveBeenCalledWith(8);

    await user.click(screen.getByRole('button', { name: 'All (20)' }));
    expect(onChangeViewWindow).toHaveBeenCalledWith('all');

    // Collapsed state hides view controls
    rerender(
      <TimelineToolbar
        visible={false}
        isPlaying={false}
        loopCycles={20}
        viewWindow={16}
        readoutRef={createRef()}
        onToggleVisible={vi.fn()}
        onTogglePlayPause={vi.fn()}
        onRewind={vi.fn()}
        onChangeViewWindow={onChangeViewWindow}
      />,
    );
    expect(
      screen.queryByRole('button', { name: 'All (20)' }),
    ).not.toBeInTheDocument();
  });
});
