/**
 * Left TRACK column for the song timeline displaying each lane's color dot,
 * clickable sample-editor navigation, and per-lane Mute/Solo/Reset controls.
 */
import { Headphones, Volume2, VolumeX } from 'lucide-react';
import { STEM_GROUP_COLORS } from '../../../@common/lane';
import type { SampleInfo } from '../../../@common/protocol';
import type { TimelineLane } from '../../studio-engine/timeline';
import { GUTTER_WIDTH, RULER_HEIGHT } from './constants';
import { type FileMixerState, isLaneAudible } from './mixerStore';

export interface TimelineTrackColumnProps {
  lanes: readonly TimelineLane[];
  sampleById: ReadonlyMap<string, SampleInfo>;
  mixer: Pick<FileMixerState, 'muted' | 'soloed'>;
  contentHeight: number;
  onSelectSample: (sample: SampleInfo) => void;
  onToggleMute: (laneName: string) => void;
  onToggleSolo: (laneName: string) => void;
  onResetMixer: () => void;
}

export function TimelineTrackColumn({
  lanes,
  sampleById,
  mixer,
  contentHeight,
  onSelectSample,
  onToggleMute,
  onToggleSolo,
  onResetMixer,
}: TimelineTrackColumnProps) {
  const hasActiveMixerState = lanes.some(
    (lane) => mixer.muted.has(lane.name) || mixer.soloed.has(lane.name),
  );

  return (
    <div
      style={{ width: GUTTER_WIDTH, height: contentHeight }}
      className="flex shrink-0 flex-col border-r border-zinc-800 bg-[#111114]"
    >
      <div
        style={{ height: RULER_HEIGHT }}
        className="sticky top-0 z-10 flex shrink-0 items-center justify-between border-b border-zinc-800 bg-zinc-900 px-2.5 font-mono text-[10px] text-zinc-500"
      >
        <span>TRACK</span>
        {hasActiveMixerState && (
          <button
            type="button"
            onClick={onResetMixer}
            title="Clear all mute and solo states for this file"
            className="cursor-pointer rounded px-1 py-0.5 text-[10px] font-medium text-amber-300 transition-colors hover:bg-zinc-800 hover:text-amber-200"
          >
            Reset
          </button>
        )}
      </div>

      <div className="flex flex-1 flex-col">
        {lanes.map((lane, idx) => {
          const sample = sampleById.get(lane.name);
          const isMuted = mixer.muted.has(lane.name);
          const isSoloed = mixer.soloed.has(lane.name);
          const audible = isLaneAudible(lane.name, mixer, lanes);
          const prevGroup = idx > 0 ? lanes[idx - 1].group : undefined;
          const isGroupBoundary = idx > 0 && lane.group !== prevGroup;
          const isGroupStart =
            Boolean(lane.group) && (idx === 0 || lane.group !== prevGroup);
          const labelClass = `flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden text-left font-mono text-[11px] transition-opacity ${
            audible ? 'opacity-100' : 'opacity-40'
          }`;

          return (
            <div
              key={lane.name}
              data-lane-audible={audible ? 'true' : 'false'}
              data-lane-group={lane.group}
              style={
                lane.group
                  ? {
                      boxShadow: `inset 2px 0 0 ${STEM_GROUP_COLORS[lane.group]}`,
                    }
                  : undefined
              }
              className={`flex w-full min-w-0 flex-1 items-center gap-1 overflow-hidden px-2 ${
                isGroupBoundary
                  ? 'border-t border-zinc-700/80'
                  : idx > 0
                    ? 'border-t border-[#1f1f23]'
                    : ''
              }`}
            >
              {sample ? (
                <button
                  type="button"
                  onClick={() => onSelectSample(sample)}
                  title={
                    lane.group
                      ? `${lane.group} · Open ${sample.name} in Sample Editor`
                      : `Open ${sample.name} in Sample Editor`
                  }
                  className={`${labelClass} h-full cursor-pointer rounded-sm px-0.5 text-zinc-300 transition-colors hover:bg-zinc-800/80 hover:text-zinc-50`}
                >
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: lane.color }}
                  />
                  <span className="truncate">{lane.name}</span>
                </button>
              ) : (
                <div
                  title={
                    lane.group ? `${lane.group} · ${lane.name}` : lane.name
                  }
                  className={`${labelClass} cursor-default px-0.5 text-zinc-400`}
                >
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: lane.color }}
                  />
                  <span className="truncate">{lane.name}</span>
                </div>
              )}

              {isGroupStart && lane.group && (
                <span
                  data-group-badge={lane.group}
                  className="shrink-0 rounded bg-zinc-800/90 px-1 py-px font-mono text-[8px] uppercase tracking-wider text-zinc-400"
                >
                  {lane.group}
                </span>
              )}

              <div className="flex shrink-0 items-center gap-0.5">
                <button
                  type="button"
                  aria-pressed={isMuted}
                  aria-label={`Mute ${lane.name}`}
                  title={isMuted ? `Unmute ${lane.name}` : `Mute ${lane.name}`}
                  onClick={() => onToggleMute(lane.name)}
                  className={`inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded transition-colors ${
                    isMuted
                      ? 'bg-rose-500/25 text-rose-300 ring-1 ring-rose-500/50'
                      : 'text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200'
                  }`}
                >
                  {isMuted ? (
                    <VolumeX className="h-3 w-3" />
                  ) : (
                    <Volume2 className="h-3 w-3" />
                  )}
                </button>
                <button
                  type="button"
                  aria-pressed={isSoloed}
                  aria-label={`Solo ${lane.name}`}
                  title={isSoloed ? `Unsolo ${lane.name}` : `Solo ${lane.name}`}
                  onClick={() => onToggleSolo(lane.name)}
                  className={`inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded transition-colors ${
                    isSoloed
                      ? 'bg-amber-400/25 text-amber-300 ring-1 ring-amber-400/60'
                      : 'text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200'
                  }`}
                >
                  <Headphones className="h-3 w-3" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
