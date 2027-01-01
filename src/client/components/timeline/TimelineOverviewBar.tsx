/**
 * Full-song horizontal overview navigator shown below the timeline plot when
 * zoomed into a sub-window. Displays chunk boundaries, a live 60fps playhead
 * indicator across the entire song, and a draggable viewport thumb for panning
 * without moving the playback position.
 */
import { type RefObject, useEffect, useRef } from 'react';
import { formatVisibleBarRange } from '../../lib/timelineRenderer';
import { GUTTER_WIDTH } from './constants';

export interface TimelineOverviewBarProps {
  loopCycles: number;
  viewStart: number;
  viewSpan: number;
  followPlayhead: boolean;
  playheadRef: RefObject<HTMLDivElement | null>;
  onChangeViewStart: (nextStart: number) => void;
  onStepView: (direction: -1 | 1) => void;
}

export function TimelineOverviewBar({
  loopCycles,
  viewStart,
  viewSpan,
  followPlayhead,
  playheadRef,
  onChangeViewStart,
  onStepView,
}: TimelineOverviewBarProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const cleanupDragRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      cleanupDragRef.current?.();
      cleanupDragRef.current = null;
    };
  }, []);

  const safeCycles = Math.max(1, loopCycles);
  const safeSpan = Math.min(safeCycles, Math.max(1, viewSpan));
  const maxStart = Math.max(0, safeCycles - safeSpan);
  const clampedStart = Math.min(maxStart, Math.max(0, viewStart));
  const thumbLeftPct = (clampedStart / safeCycles) * 100;
  const thumbWidthPct = (safeSpan / safeCycles) * 100;
  const rangeLabel = formatVisibleBarRange(
    clampedStart,
    clampedStart + safeSpan,
    safeCycles,
  );

  const chunkStarts: number[] = [];
  for (let c = 0; c < safeCycles; c += safeSpan) {
    chunkStarts.push(c);
  }

  function startDragging(e: React.PointerEvent<HTMLDivElement>) {
    const track = trackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) return;

    e.preventDefault();
    cleanupDragRef.current?.();

    const toCycle = (clientX: number) =>
      ((clientX - rect.left) / rect.width) * safeCycles;

    const pointerCycle = toCycle(e.clientX);
    const clickedInsideThumb =
      pointerCycle >= clampedStart && pointerCycle <= clampedStart + safeSpan;

    let dragOffset: number;
    if (clickedInsideThumb) {
      dragOffset = pointerCycle - clampedStart;
    } else {
      const centeredStart = Math.min(
        maxStart,
        Math.max(0, pointerCycle - safeSpan / 2),
      );
      onChangeViewStart(centeredStart);
      dragOffset = pointerCycle - centeredStart;
    }

    const onMove = (moveEvent: PointerEvent) => {
      const nextStart = Math.min(
        maxStart,
        Math.max(0, toCycle(moveEvent.clientX) - dragOffset),
      );
      onChangeViewStart(nextStart);
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', cleanup);
      cleanupDragRef.current = null;
    };

    cleanupDragRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', cleanup);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      onChangeViewStart(Math.max(0, clampedStart - 1));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      onChangeViewStart(Math.min(maxStart, clampedStart + 1));
    } else if (e.key === 'PageUp') {
      e.preventDefault();
      onStepView(-1);
    } else if (e.key === 'PageDown') {
      e.preventDefault();
      onStepView(1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      onChangeViewStart(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      onChangeViewStart(maxStart);
    }
  }

  return (
    <div className="flex h-5 w-full shrink-0 border-t border-zinc-800 bg-zinc-950 select-none">
      <div
        style={{ width: GUTTER_WIDTH }}
        className="flex shrink-0 items-center justify-between border-r border-zinc-800 bg-[#111114] px-2.5 font-mono text-[10px] text-zinc-500"
      >
        <span>BARS</span>
        <span className="tabular-nums text-zinc-400">
          {rangeLabel} / {safeCycles}
        </span>
      </div>

      <div
        ref={trackRef}
        onPointerDown={startDragging}
        title="Click or drag to navigate timeline without moving playhead"
        className="relative min-w-0 flex-1 cursor-pointer overflow-hidden bg-zinc-900/70"
      >
        {chunkStarts.map((chunkStart) => (
          <div
            key={chunkStart}
            style={{ left: `${(chunkStart / safeCycles) * 100}%` }}
            className={`pointer-events-none absolute inset-y-0 flex items-center pl-1 font-mono text-[9px] text-zinc-600 ${
              chunkStart > 0 ? 'border-l border-zinc-800/90' : ''
            }`}
          >
            {chunkStart + 1}
          </div>
        ))}

        <div
          role="slider"
          tabIndex={0}
          aria-label="Timeline viewport position"
          aria-valuemin={1}
          aria-valuemax={Math.max(1, Math.round(maxStart) + 1)}
          aria-valuenow={Math.round(clampedStart) + 1}
          aria-valuetext={`Bars ${rangeLabel} of ${safeCycles}`}
          onKeyDown={handleKeyDown}
          style={{
            left: `${thumbLeftPct}%`,
            width: `${thumbWidthPct}%`,
          }}
          className={`absolute inset-y-0.5 cursor-grab rounded-sm border transition-colors active:cursor-grabbing ${
            followPlayhead
              ? 'border-emerald-400/55 bg-emerald-500/20 hover:bg-emerald-500/30'
              : 'border-zinc-400/65 bg-zinc-400/20 hover:bg-zinc-400/30'
          }`}
        />

        <div
          ref={playheadRef}
          aria-hidden="true"
          style={{ left: '0%' }}
          className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.7)]"
        />
      </div>
    </div>
  );
}
