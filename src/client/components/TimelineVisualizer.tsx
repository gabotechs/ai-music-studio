/**
 * Real-time song timeline visualizer for Strudel tracks.
 * Plots active pattern events along a horizontal time axis (cycles/bars)
 * grouped into instrument lanes, with a vertical thin playhead bar tracking
 * the exact playback position at 60fps.
 */
import { useEffect, useRef, useState } from 'react';
import { useAtom } from 'jotai';
import { Activity, ChevronDown, ChevronUp, Pause, Play, RotateCcw } from 'lucide-react';
import { useStudio } from '../context/StudioContext';
import { getPlaybackSnapshot, seekPlayback } from '../lib/strudel';
import {
  computeTimelineWindow,
  detectLoopLengthFromEvents,
  extractTimelineEvents,
  formatTimelineSeconds,
  groupTimelineLanes,
  TIMELINE_DETECT_TOTAL_CYCLES,
  type TimelineEvent,
  type TimelineLane,
} from '../lib/timeline';
import { timelineHeightAtom, timelineVisibleAtom } from '../state/editorAtoms';

const VIEW_WINDOW_PRESETS = [8, 16, 32] as const;
type ViewWindowOption = 'all' | (typeof VIEW_WINDOW_PRESETS)[number];

const RULER_HEIGHT = 22;
const GUTTER_WIDTH = 92;
const MIN_LANE_HEIGHT = 28;
const DEFAULT_TIMELINE_HEIGHT = 160;
const MIN_TIMELINE_HEIGHT = 80;
const MAX_TIMELINE_HEIGHT = 520;

interface CachedPattern {
  code: string;
  loopCycles: number;
  events: TimelineEvent[];
  lanes: TimelineLane[];
}

interface CachedStaticLayer {
  canvas: HTMLCanvasElement;
  code: string;
  viewStart: number;
  viewEnd: number;
  width: number;
  contentHeight: number;
  dpr: number;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/** Renders the collapsible bottom timeline panel with a live vertical playhead. */
export function TimelineVisualizer() {
  const {
    status,
    patternRevision,
    evaluateCurrent,
    handlePause,
    handleResume,
    handleStop,
  } = useStudio();
  const [visible, setVisible] = useAtom(timelineVisibleAtom);
  const [height, setHeight] = useAtom(timelineHeightAtom);
  const [isResizing, setIsResizing] = useState(false);
  const [detectedLoopCycles, setDetectedLoopCycles] = useState(8);
  const [viewWindow, setViewWindow] = useState<ViewWindowOption>('all');
  const [seekRevision, setSeekRevision] = useState(0);
  const [cacheRevision, setCacheRevision] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const readoutRef = useRef<HTMLSpanElement | null>(null);
  const viewBoundsRef = useRef({ viewStart: 0, viewSpan: 8, plotW: 1 });
  const patternCacheRef = useRef<CachedPattern>({
    code: '',
    loopCycles: 8,
    events: [],
    lanes: [],
  });
  const staticLayerRef = useRef<CachedStaticLayer | null>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !visible) return;

    const update = () => {
      setCanvasSize({
        width: Math.max(0, Math.floor(el.clientWidth)),
        height: Math.max(0, Math.floor(el.clientHeight)),
      });
    };

    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [visible]);

  // Incrementally analyze the active pattern in tiny non-blocking chunks so live
  // edits never block the main thread or stutter Strudel's audio scheduler.
  useEffect(() => {
    if (!visible) return;
    const snapshot = getPlaybackSnapshot();
    if (patternCacheRef.current.code === snapshot.code) return;

    const targetCode = snapshot.code;
    const targetPattern = snapshot.pattern;
    if (!targetPattern || typeof targetPattern.queryArc !== 'function') {
      patternCacheRef.current = { code: targetCode, loopCycles: 8, events: [], lanes: [] };
      setDetectedLoopCycles(8);
      setCacheRevision((n) => n + 1);
      return;
    }

    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    const queryArc = targetPattern.queryArc.bind(targetPattern);
    const totalCycles = TIMELINE_DETECT_TOTAL_CYCLES;
    const CHUNK_CYCLES = 4;
    const allEvents: TimelineEvent[] = [];
    let cursor = 0;

    const processChunk = () => {
      if (cancelled) return;
      const end = Math.min(totalCycles, cursor + CHUNK_CYCLES);
      try {
        const chunkEvents = extractTimelineEvents(queryArc(cursor, end));
        for (let i = 0; i < chunkEvents.length; i++) {
          allEvents.push(chunkEvents[i]);
        }
      } catch {
        // Ignore transient query errors on partial/invalid patterns
      }
      cursor = end;

      if (cursor < totalCycles) {
        timerId = setTimeout(processChunk, 0);
        return;
      }

      if (cancelled) return;
      const loopCycles = detectLoopLengthFromEvents(allEvents, totalCycles, 8);
      const loopEvents = allEvents.filter((ev) => ev.start < loopCycles - 1e-6);
      patternCacheRef.current = {
        code: targetCode,
        loopCycles,
        events: loopEvents,
        lanes: groupTimelineLanes(loopEvents),
      };
      setDetectedLoopCycles(loopCycles);
      setCacheRevision((n) => n + 1);
    };

    timerId = setTimeout(processChunk, 0);
    return () => {
      cancelled = true;
      if (timerId !== null) clearTimeout(timerId);
    };
  }, [visible, patternRevision]);

  useEffect(() => {
    if (!visible) return;

    let rafId = 0;

    const renderFrame = () => {
      const canvas = canvasRef.current;
      const container = containerRef.current;
      if (!canvas || !container) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const { width: viewportWidth, height: viewportHeight } = canvasSize;
      if (viewportWidth <= 0 || viewportHeight <= 0) return;

      const snapshot = getPlaybackSnapshot();
      const now = snapshot.now;

      const { code: cachedCode, loopCycles, events, lanes } = patternCacheRef.current;
      const { loopPos } = computeTimelineWindow(now, loopCycles);

      // Compute visible page window clamped to the song's actual loop length.
      const effectiveWindow =
        viewWindow === 'all' || viewWindow >= loopCycles ? loopCycles : viewWindow;
      const pageIndex = Math.floor(loopPos / effectiveWindow);
      const viewStart = pageIndex * effectiveWindow;
      const viewEnd = Math.min(loopCycles, viewStart + effectiveWindow);
      const viewSpan = Math.max(1, viewEnd - viewStart);
      const playheadRatio = Math.min(1, Math.max(0, (loopPos - viewStart) / viewSpan));

      // Update live transport readout without triggering React re-renders.
      if (readoutRef.current) {
        const bpm = Math.round(snapshot.cps * 60 * 4);
        const timeStr = formatTimelineSeconds(loopPos, snapshot.cps);
        const cycleWhole = Math.floor(loopPos) + 1;
        const beatWhole = Math.floor((loopPos % 1) * 4) + 1;
        readoutRef.current.textContent = `Cycle ${cycleWhole}.${beatWhole} / ${loopCycles}  ·  ${timeStr}  ·  ${bpm} BPM`;
      }
      const width = container.clientWidth || viewportWidth;
      const contentHeight = Math.max(
        viewportHeight,
        RULER_HEIGHT + lanes.length * MIN_LANE_HEIGHT,
      );
      const scrollTop = container.scrollTop;

      const dpr = window.devicePixelRatio || 1;
      const targetW = Math.floor(width * dpr);
      const targetH = Math.floor(contentHeight * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      if (canvas.style.height !== `${contentHeight}px`) {
        canvas.style.height = `${contentHeight}px`;
      }

      const plotX = GUTTER_WIDTH;
      const plotW = Math.max(1, width - GUTTER_WIDTH);
      const plotY = RULER_HEIGHT;
      const plotH = Math.max(1, contentHeight - RULER_HEIGHT);
      viewBoundsRef.current = { viewStart, viewSpan, plotW };
      const subDivisions = viewSpan <= 8 ? 4 : viewSpan <= 16 ? 2 : 1;
      const totalSteps = Math.round(viewSpan * subDivisions);

      // Rebuild cached static layer (background, lanes, grid, inactive events) only when inputs change.
      let staticLayer = staticLayerRef.current;
      if (
        !staticLayer ||
        staticLayer.code !== cachedCode ||
        staticLayer.viewStart !== viewStart ||
        staticLayer.viewEnd !== viewEnd ||
        staticLayer.width !== width ||
        staticLayer.contentHeight !== contentHeight ||
        staticLayer.dpr !== dpr
      ) {
        const offscreen = staticLayer?.canvas ?? document.createElement('canvas');
        offscreen.width = targetW;
        offscreen.height = targetH;
        const octx = offscreen.getContext('2d');
        if (octx) {
          octx.save();
          octx.scale(dpr, dpr);

          // Background
          octx.fillStyle = '#09090b'; // zinc-950
          octx.fillRect(0, 0, width, contentHeight);

          // Gutter background
          octx.fillStyle = '#111114';
          octx.fillRect(0, RULER_HEIGHT, GUTTER_WIDTH, plotH);

          // Vertical gutter divider
          octx.strokeStyle = '#27272a'; // zinc-800
          octx.lineWidth = 1;
          octx.beginPath();
          octx.moveTo(GUTTER_WIDTH + 0.5, 0);
          octx.lineTo(GUTTER_WIDTH + 0.5, contentHeight);
          octx.stroke();

          // Vertical time grid lines
          for (let i = 0; i <= totalSteps; i++) {
            const ratio = i / totalSteps;
            const x = Math.round(plotX + ratio * plotW) + 0.5;
            const isCycleBoundary = i % subDivisions === 0;

            octx.strokeStyle = isCycleBoundary ? '#27272a' : '#18181b';
            octx.lineWidth = 1;
            octx.beginPath();
            octx.moveTo(x, RULER_HEIGHT);
            octx.lineTo(x, contentHeight);
            octx.stroke();
          }

          if (lanes.length === 0) {
            octx.fillStyle = '#52525b'; // zinc-600
            octx.font = '12px ui-sans-serif, system-ui, sans-serif';
            octx.textAlign = 'center';
            octx.textBaseline = 'middle';
            octx.fillText(
              'Press Play (⌘↵) to visualize the song timeline',
              plotX + plotW / 2,
              plotY + plotH / 2,
            );
          } else {
            const laneH = plotH / lanes.length;
            const laneIndexMap = new Map<string, number>();
            lanes.forEach((lane, idx) => {
              laneIndexMap.set(lane.name, idx);
              const y = plotY + idx * laneH;

              if (idx % 2 === 1) {
                octx.fillStyle = 'rgba(255, 255, 255, 0.015)';
                octx.fillRect(plotX, y, plotW, laneH);
              }

              if (idx > 0) {
                octx.strokeStyle = '#1f1f23';
                octx.lineWidth = 1;
                octx.beginPath();
                octx.moveTo(0, Math.round(y) + 0.5);
                octx.lineTo(width, Math.round(y) + 0.5);
                octx.stroke();
              }

              const centerY = y + laneH / 2;
              octx.fillStyle = lane.color;
              octx.beginPath();
              octx.arc(12, centerY, 3, 0, Math.PI * 2);
              octx.fill();

              octx.fillStyle = '#d4d4d8'; // zinc-300
              octx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
              octx.textAlign = 'left';
              octx.textBaseline = 'middle';
              const maxChars = 9;
              const displayName =
                lane.name.length > maxChars ? `${lane.name.slice(0, maxChars - 1)}…` : lane.name;
              octx.fillText(displayName, 21, centerY);
            });

            const padY = Math.min(4, Math.max(1.5, laneH * 0.16));
            const blockH = Math.max(4, laneH - padY * 2);

            for (const ev of events) {
              if (ev.end <= viewStart || ev.start >= viewEnd) continue;
              const laneIdx = laneIndexMap.get(ev.lane);
              if (laneIdx === undefined) continue;

              const clampedStart = Math.max(viewStart, ev.start);
              const clampedEnd = Math.min(viewEnd, ev.end);
              if (clampedEnd <= clampedStart) continue;

              const x = plotX + ((clampedStart - viewStart) / viewSpan) * plotW;
              const rawW = ((clampedEnd - clampedStart) / viewSpan) * plotW;
              const w = Math.max(2, rawW - 1);
              const y = plotY + laneIdx * laneH + padY;
              const color = ev.color ?? lanes[laneIdx].color;

              octx.globalAlpha = 0.38;
              octx.fillStyle = color;
              if (w >= 6) {
                drawRoundedRect(octx, x, y, w, blockH, 3);
                octx.fill();
                octx.globalAlpha = 0.75;
                octx.strokeStyle = color;
                octx.lineWidth = 0.75;
                octx.stroke();
              } else {
                octx.fillRect(x, y, w, blockH);
              }

              if (w >= 26 && blockH >= 12) {
                octx.globalAlpha = 1;
                octx.fillStyle = '#f4f4f5';
                octx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
                octx.textAlign = 'left';
                octx.textBaseline = 'middle';
                octx.save();
                octx.beginPath();
                octx.rect(x + 3, y, w - 6, blockH);
                octx.clip();
                octx.fillText(ev.label, x + 4, y + blockH / 2);
                octx.restore();
              }
            }
          }

          octx.restore();
        }

        staticLayer = {
          canvas: offscreen,
          code: cachedCode,
          viewStart,
          viewEnd,
          width,
          contentHeight,
          dpr,
        };
        staticLayerRef.current = staticLayer;
      }

      // Fast 60fps composite: blit cached static layer, then draw only active events + ruler + playhead.
      ctx.save();
      ctx.drawImage(staticLayer.canvas, 0, 0);
      ctx.scale(dpr, dpr);

      if ((status === 'playing' || snapshot.started) && lanes.length > 0) {
        const laneH = plotH / lanes.length;
        const padY = Math.min(4, Math.max(1.5, laneH * 0.16));
        const blockH = Math.max(4, laneH - padY * 2);
        const laneIndexMap = new Map<string, number>();
        lanes.forEach((lane, idx) => laneIndexMap.set(lane.name, idx));

        for (const ev of events) {
          if (loopPos < ev.start || loopPos >= ev.end) continue;
          const laneIdx = laneIndexMap.get(ev.lane);
          if (laneIdx === undefined) continue;

          const clampedStart = Math.max(viewStart, ev.start);
          const clampedEnd = Math.min(viewEnd, ev.end);
          if (clampedEnd <= clampedStart) continue;

          const x = plotX + ((clampedStart - viewStart) / viewSpan) * plotW;
          const rawW = ((clampedEnd - clampedStart) / viewSpan) * plotW;
          const w = Math.max(3, rawW - 1);
          const y = plotY + laneIdx * laneH + padY;
          const color = ev.color ?? lanes[laneIdx].color;

          ctx.save();
          drawRoundedRect(ctx, x, y, w, blockH, 3);
          ctx.fillStyle = color;
          ctx.globalAlpha = 0.95;
          ctx.fill();
          ctx.globalAlpha = 1;
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.25;
          ctx.stroke();

          if (w >= 26 && blockH >= 12) {
            ctx.fillStyle = '#09090b';
            ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.beginPath();
            ctx.rect(x + 3, y, w - 6, blockH);
            ctx.clip();
            ctx.fillText(ev.label, x + 4, y + blockH / 2);
          }
          ctx.restore();
        }
      }

      // Pinned top ruler (stays at scrollTop while lanes scroll underneath)
      ctx.fillStyle = '#18181b'; // zinc-900
      ctx.fillRect(0, scrollTop, width, RULER_HEIGHT);

      ctx.strokeStyle = '#27272a'; // zinc-800
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, scrollTop + RULER_HEIGHT + 0.5);
      ctx.lineTo(width, scrollTop + RULER_HEIGHT + 0.5);
      ctx.moveTo(GUTTER_WIDTH + 0.5, scrollTop);
      ctx.lineTo(GUTTER_WIDTH + 0.5, scrollTop + RULER_HEIGHT);
      ctx.stroke();

      ctx.fillStyle = '#71717a'; // zinc-500
      ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillText('TRACK', 10, scrollTop + RULER_HEIGHT / 2);

      const pxPerCycle = plotW / viewSpan;
      const labelStep =
        pxPerCycle >= 24 ? 1 : pxPerCycle >= 12 ? 2 : pxPerCycle >= 6 ? 4 : 8;

      for (let i = 0; i <= totalSteps; i++) {
        if (i % subDivisions !== 0) continue;
        const cycleIdx = i / subDivisions;
        if (cycleIdx % labelStep !== 0 && i < totalSteps) continue;
        const ratio = i / totalSteps;
        const x = Math.round(plotX + ratio * plotW) + 0.5;
        ctx.strokeStyle = '#27272a';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, scrollTop);
        ctx.lineTo(x, scrollTop + RULER_HEIGHT);
        ctx.stroke();

        if (i < totalSteps) {
          const cycleNum = viewStart + cycleIdx + 1;
          ctx.fillStyle = '#a1a1aa'; // zinc-400
          ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'left';
          ctx.fillText(`${cycleNum}`, x + 4, scrollTop + RULER_HEIGHT / 2);
        }
      }

      // Vertical thin playhead bar
      const playheadX = plotX + playheadRatio * plotW;
      ctx.save();
      // Subtle glow
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.3)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(playheadX, scrollTop + RULER_HEIGHT);
      ctx.lineTo(playheadX, contentHeight);
      ctx.stroke();

      // Crisp thin vertical bar
      ctx.strokeStyle = '#34d399'; // emerald-400
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(playheadX, scrollTop);
      ctx.lineTo(playheadX, contentHeight);
      ctx.stroke();

      // Small triangular playhead cap in the pinned ruler
      ctx.fillStyle = '#34d399';
      ctx.beginPath();
      ctx.moveTo(playheadX - 4.5, scrollTop);
      ctx.lineTo(playheadX + 4.5, scrollTop);
      ctx.lineTo(playheadX, scrollTop + 7);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      ctx.restore();

      if (status === 'playing' || snapshot.started) {
        rafId = requestAnimationFrame(renderFrame);
      }
    };

    const container = containerRef.current;
    const handleScroll = () => {
      if (status !== 'playing') {
        renderFrame();
      }
    };
    container?.addEventListener('scroll', handleScroll, { passive: true });

    renderFrame();
    return () => {
      container?.removeEventListener('scroll', handleScroll);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [visible, status, patternRevision, viewWindow, seekRevision, cacheRevision, canvasSize]);

  function seekFromClientX(clientX: number) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const { viewStart, viewSpan, plotW } = viewBoundsRef.current;
    const relX = clientX - rect.left - GUTTER_WIDTH;
    const ratio = Math.min(1, Math.max(0, relX / Math.max(1, plotW)));
    const targetCycle = viewStart + ratio * viewSpan;
    seekPlayback(targetCycle);
    setSeekRevision((n) => n + 1);
  }

  function handleCanvasPointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (e.clientX - rect.left < GUTTER_WIDTH) return;

    e.preventDefault();
    seekFromClientX(e.clientX);

    function handlePointerMove(moveEvent: PointerEvent) {
      seekFromClientX(moveEvent.clientX);
    }

    function handlePointerUp() {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    }

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
  }

  async function handleTogglePlayPause() {
    if (status === 'playing') {
      await handlePause();
      return;
    }
    const snapshot = getPlaybackSnapshot();
    if (snapshot.pattern) {
      await handleResume();
    } else {
      await evaluateCurrent();
    }
  }

  async function handleRewind() {
    if (status === 'playing') {
      await handleStop();
    } else {
      seekPlayback(0);
    }
    setSeekRevision((n) => n + 1);
  }

  function handleResizeStart(e: React.PointerEvent<HTMLDivElement>) {
    e.preventDefault();
    const startY = e.clientY;
    const startHeight = height;
    setIsResizing(true);
    document.body.style.cursor = 'row-resize';
    document.body.style.userSelect = 'none';

    function handlePointerMove(moveEvent: PointerEvent) {
      const maxHeight = Math.min(MAX_TIMELINE_HEIGHT, window.innerHeight - 200);
      const nextHeight = Math.min(
        Math.max(MIN_TIMELINE_HEIGHT, maxHeight),
        Math.max(MIN_TIMELINE_HEIGHT, startHeight + (startY - moveEvent.clientY)),
      );
      setHeight(nextHeight);
    }

    function handlePointerUp() {
      setIsResizing(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    }

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
  }

  return (
    <section
      aria-label="Song timeline"
      className="flex shrink-0 flex-col bg-zinc-950"
    >
      {visible ? (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize timeline"
          onPointerDown={handleResizeStart}
          onDoubleClick={() => setHeight(DEFAULT_TIMELINE_HEIGHT)}
          title="Drag to resize timeline (double-click to reset)"
          className={`h-1 shrink-0 cursor-row-resize select-none transition-colors ${
            isResizing ? 'bg-emerald-500/70' : 'bg-zinc-800 hover:bg-emerald-500/50'
          }`}
        />
      ) : (
        <div className="h-px shrink-0 bg-zinc-800" />
      )}
      <div className="flex h-8 items-center justify-between gap-3 border-b border-zinc-800/80 bg-zinc-900/70 px-3">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setVisible((prev) => !prev)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-300 hover:text-zinc-100"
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

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void handleTogglePlayPause()}
              title={status === 'playing' ? 'Pause at current position' : 'Play from playhead'}
              className="inline-flex h-5 w-5 items-center justify-center rounded bg-zinc-800 text-zinc-200 hover:bg-zinc-700"
            >
              {status === 'playing' ? (
                <Pause className="h-3 w-3" />
              ) : (
                <Play className="h-3 w-3" />
              )}
            </button>
            <button
              type="button"
              onClick={() => void handleRewind()}
              title="Stop and rewind to cycle 1.1"
              className="inline-flex h-5 w-5 items-center justify-center rounded bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
            >
              <RotateCcw className="h-3 w-3" />
            </button>
          </div>

          <span
            ref={readoutRef}
            className="font-mono text-[11px] text-zinc-400"
          >
            Cycle 1.1 / {detectedLoopCycles} · 00:00.0 · 120 BPM
          </span>
        </div>

        {visible && (
          <div className="flex items-center gap-1">
            <span className="mr-1 text-[10px] uppercase tracking-wider text-zinc-500">
              View
            </span>
            {VIEW_WINDOW_PRESETS.filter((bars) => bars < detectedLoopCycles).map((bars) => (
              <button
                key={bars}
                type="button"
                onClick={() => setViewWindow(bars)}
                className={`rounded px-1.5 py-0.5 font-mono text-[11px] transition-colors ${
                  viewWindow === bars
                    ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                    : 'bg-zinc-800/80 text-zinc-400 hover:bg-zinc-700 hover:text-zinc-200'
                }`}
              >
                {bars}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setViewWindow('all')}
              className={`rounded px-1.5 py-0.5 font-mono text-[11px] transition-colors ${
                viewWindow === 'all' || viewWindow >= detectedLoopCycles
                  ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                  : 'bg-zinc-800/80 text-zinc-400 hover:bg-zinc-700 hover:text-zinc-200'
              }`}
            >
              All ({detectedLoopCycles})
            </button>
          </div>
        )}
      </div>

      {visible && (
        <div
          ref={containerRef}
          style={{ height }}
          className="w-full overflow-x-hidden overflow-y-auto"
        >
          <canvas
            ref={canvasRef}
            onPointerDown={handleCanvasPointerDown}
            className="block w-full cursor-pointer"
          />
        </div>
      )}
    </section>
  );
}
