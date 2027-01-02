import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { SampleInfo } from '../../../@common/protocol';
import { TimelineTrackColumn } from './TimelineTrackColumn';

const kickSample: SampleInfo = {
  id: 'kick-club',
  scope: 'project',
  url: '/samples/__project/demo/kick-club.v1.wav',
  name: 'Local Kick',
  description: '',
  hasMetadata: true,
};

describe('TimelineTrackColumn', () => {
  it('renders sample lanes as clickable buttons, synth lanes as static labels, and wires mute/solo/reset callbacks', async () => {
    const user = userEvent.setup();
    const onSelectSample = vi.fn();
    const onToggleMute = vi.fn();
    const onToggleSolo = vi.fn();
    const onResetMixer = vi.fn();

    render(
      <TimelineTrackColumn
        lanes={[
          { name: 'kick-club', color: '#34d399' },
          { name: 'sawtooth', color: '#38bdf8' },
        ]}
        sampleById={new Map([['kick-club', kickSample]])}
        mixer={{ muted: new Set(), soloed: new Set(['kick-club']) }}
        contentHeight={120}
        onSelectSample={onSelectSample}
        onToggleMute={onToggleMute}
        onToggleSolo={onToggleSolo}
        onResetMixer={onResetMixer}
      />,
    );

    // Sample lane opens sample editor; synth lane is plain text
    await user.click(screen.getByRole('button', { name: 'kick-club' }));
    expect(onSelectSample).toHaveBeenCalledWith(kickSample);
    expect(screen.getByText('sawtooth')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'sawtooth' }),
    ).not.toBeInTheDocument();

    // Non-soloed lane is marked visually inaudible
    expect(
      screen.getByText('sawtooth').closest('[data-lane-audible]'),
    ).toHaveAttribute('data-lane-audible', 'false');
    expect(
      screen
        .getByRole('button', { name: 'kick-club' })
        .closest('[data-lane-audible]'),
    ).toHaveAttribute('data-lane-audible', 'true');

    // Mute, Solo, and Reset buttons forward the right lane names
    await user.click(screen.getByRole('button', { name: 'Mute sawtooth' }));
    expect(onToggleMute).toHaveBeenCalledWith('sawtooth');

    await user.click(screen.getByRole('button', { name: 'Solo kick-club' }));
    expect(onToggleSolo).toHaveBeenCalledWith('kick-club');

    await user.click(screen.getByRole('button', { name: /^reset$/i }));
    expect(onResetMixer).toHaveBeenCalledTimes(1);
  });

  it('shows a group badge only on the first lane of each DAW group', () => {
    render(
      <TimelineTrackColumn
        lanes={[
          { name: 'bd', color: '#fb7185', group: 'drums' },
          { name: 'sd', color: '#fb7185', group: 'drums' },
          { name: 'sub-bass', color: '#a78bfa', group: 'bass' },
          { name: 'bell', color: '#34d399' },
        ]}
        sampleById={new Map()}
        mixer={{ muted: new Set(), soloed: new Set() }}
        contentHeight={160}
        onSelectSample={vi.fn()}
        onToggleMute={vi.fn()}
        onToggleSolo={vi.fn()}
        onResetMixer={vi.fn()}
      />,
    );

    expect(screen.getAllByText('drums')).toHaveLength(1);
    expect(screen.getAllByText('bass')).toHaveLength(1);
    expect(screen.getByText('sd').closest('[data-lane-group]')).toHaveAttribute(
      'data-lane-group',
      'drums',
    );
    expect(screen.getByText('bell').closest('[data-lane-group]')).toBeNull();
  });
});
