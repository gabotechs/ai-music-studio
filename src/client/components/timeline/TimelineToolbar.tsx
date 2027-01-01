/**
 * Compact header bar for the song timeline with collapse toggle, transport
 * controls, live cycle/time/BPM readout, chunk navigation, follow toggle,
 * and bar-window zoom presets.
 */
import {
  Activity,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  LocateFixed,
  Pause,
  Play,
  RotateCcw,
} from 'lucide-react';
import type { RefObject } from 'react';
import { formatVisibleBarRange } from '../../lib/timelineRenderer';
import { VIEW_WINDOW_PRESETS, type ViewWindowOption } from './constants';

export interface TimelineToolbarProps {
  visible: boolean;
  isPlaying: boolean;
  loopCycles: number;
  viewWindow: ViewWindowOption;
  viewStart: number;
  viewEnd: number;
  followPlayhead: boolean;
  readoutRef: RefObject<HTMLSpanElement | null>;
  onToggleVisible: () => void;
  onTogglePlayPause: () => void;
  onRewind: () => void;
  onChangeViewWindow: (next: ViewWindowOption) => void;
  onStepView: (direction: -1 | 1) => void;
  onToggleFollow: () => void;
}

export function TimelineToolbar({
  visible,
  isPlaying,
  loopCycles,
  viewWindow,
  viewStart,
  viewEnd,
  followPlayhead,
  readoutRef,
  onToggleVisible,
  onTogglePlayPause,
  onRewind,
  onChangeViewWindow,
  onStepView,
  onToggleFollow,
}: TimelineToolbarProps) {
  const isZoomedIn = viewWindow !== 'all' && viewWindow < loopCycles;
  const maxViewStart = isZoomedIn ? Math.max(0, loopCycles - viewWindow) : 0;
  const canStepPrev = isZoomedIn && viewStart > 1e-4;
  const canStepNext = isZoomedIn && viewStart < maxViewStart - 1e-4;

  return (
    <div className="flex h-8 items-center justify-between gap-3 border-b border-zinc-800/80 bg-zinc-900/70 px-3">
      <div className="flex min-w-0 items-center gap-2.5">
        <button
          type="button"
          onClick={onToggleVisible}
          className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-zinc-300 hover:text-zinc-100"
          title={visible ? 'Collapse timeline' : 'Expand timeline'}
        >
          {visible ? (
            <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />
          ) : (
            <ChevronUp className="h-3.5 w-3.5 text-zinc-400" />
          )}
          <Activity className="h-3.5 w-3.5 text-emerald-400" />
          <span>Timeline</span>
        </button>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onTogglePlayPause}
            title={
              isPlaying ? 'Pause at current position' : 'Play from playhead'
            }
            className="inline-flex h-5 w-5 items-center justify-center rounded bg-zinc-800 text-zinc-200 hover:bg-zinc-700"
          >
            {isPlaying ? (
              <Pause className="h-3 w-3" />
            ) : (
              <Play className="h-3 w-3" />
            )}
          </button>
          <button
            type="button"
            onClick={onRewind}
            title="Stop and rewind to cycle 1.1"
            className="inline-flex h-5 w-5 items-center justify-center rounded bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
          >
            <RotateCcw className="h-3 w-3" />
          </button>
        </div>

        <span
          ref={readoutRef}
          className="truncate font-mono text-[11px] text-zinc-400"
        >
          Cycle 1.1 / {loopCycles} · 00:00.0 · 120 BPM
        </span>
      </div>

      {visible && (
        <div className="flex shrink-0 items-center gap-1">
          {isZoomedIn && (
            <>
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  aria-label="Previous timeline chunk"
                  disabled={!canStepPrev}
                  onClick={() => onStepView(-1)}
                  title="View previous bars without moving playhead"
                  className="inline-flex h-5 w-5 items-center justify-center rounded bg-zinc-800/80 text-zinc-300 transition-colors hover:bg-zinc-700 hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-zinc-800/80"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <output
                  aria-label="Visible bar range"
                  className="min-w-[3.25rem] px-1 text-center font-mono text-[11px] tabular-nums text-zinc-300"
                >
                  {formatVisibleBarRange(viewStart, viewEnd, loopCycles)}
                </output>
                <button
                  type="button"
                  aria-label="Next timeline chunk"
                  disabled={!canStepNext}
                  onClick={() => onStepView(1)}
                  title="View next bars without moving playhead"
                  className="inline-flex h-5 w-5 items-center justify-center rounded bg-zinc-800/80 text-zinc-300 transition-colors hover:bg-zinc-700 hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-zinc-800/80"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>

              <button
                type="button"
                aria-label="Follow playhead"
                aria-pressed={followPlayhead}
                onClick={onToggleFollow}
                title={
                  followPlayhead
                    ? 'Following playhead (click to lock current view)'
                    : 'Jump back to playhead and resume auto-follow'
                }
                className={`ml-1 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] transition-colors ${
                  followPlayhead
                    ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                    : 'bg-zinc-800/80 text-zinc-400 hover:bg-zinc-700 hover:text-zinc-200'
                }`}
              >
                <LocateFixed className="h-3 w-3" />
                <span>Follow</span>
              </button>

              <span
                aria-hidden="true"
                className="mx-1.5 h-3.5 w-px bg-zinc-800"
              />
            </>
          )}

          <span className="mr-1 text-[10px] uppercase tracking-wider text-zinc-500">
            View
          </span>
          {VIEW_WINDOW_PRESETS.filter((bars) => bars < loopCycles).map(
            (bars) => (
              <button
                key={bars}
                type="button"
                onClick={() => onChangeViewWindow(bars)}
                className={`rounded px-1.5 py-0.5 font-mono text-[11px] transition-colors ${
                  viewWindow === bars
                    ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                    : 'bg-zinc-800/80 text-zinc-400 hover:bg-zinc-700 hover:text-zinc-200'
                }`}
              >
                {bars}
              </button>
            ),
          )}
          <button
            type="button"
            onClick={() => onChangeViewWindow('all')}
            className={`rounded px-1.5 py-0.5 font-mono text-[11px] transition-colors ${
              viewWindow === 'all' || viewWindow >= loopCycles
                ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                : 'bg-zinc-800/80 text-zinc-400 hover:bg-zinc-700 hover:text-zinc-200'
            }`}
          >
            All ({loopCycles})
          </button>
        </div>
      )}
    </div>
  );
}
