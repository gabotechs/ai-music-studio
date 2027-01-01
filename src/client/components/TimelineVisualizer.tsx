/**
 * Real-time song timeline visualizer for Strudel tracks.
 * Plots active pattern events along a horizontal time axis (cycles/bars)
 * grouped into instrument lanes, with a vertical thin playhead bar tracking
 * the exact playback position at 60fps.
 */

import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Headphones,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { SampleInfo } from '../../shared/protocol';
import { useStudio } from '../context/StudioContext';
import {
  getMixerSnapshot,
  isLaneAudible,
  resetActiveMixer,
  subscribeMixer,
  toggleLaneMute,
  toggleLaneSolo,
} from '../lib/mixerStore';
import { getPlaybackSnapshot, seekPlayback } from '../lib/strudel';
import {
  computeTimelineWindow,
  findTimelineEventAtPoint,
  formatTimelineSeconds,
  pickTimelineEventLocation,
} from '../lib/timeline';
import { getTimelineSnapshot, subscribeTimeline } from '../lib/timelineStore';
import {
  projectTreeAtom,
  selectedSampleAtom,
  timelineHeightAtom,
  timelineVisibleAtom,
} from '../state/editorAtoms';

const VIEW_WINDOW_PRESETS = [8, 16, 32] as const;
type ViewWindowOption = 'all' | (typeof VIEW_WINDOW_PRESETS)[number];

const RULER_HEIGHT = 22;
const GUTTER_WIDTH = 160;
const MIN_LANE_HEIGHT = 28;
const DEFAULT_TIMELINE_HEIGHT = 160;
const MIN_TIMELINE_HEIGHT = 80;
const MAX_TIMELINE_HEIGHT = 520;

interface CachedStaticLayer {
  canvas: HTMLCanvasElement;
  code: string;
  mixerKey: string;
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
    editorRef,
    evaluateCurrent,
    handlePause,
    handleResume,
    handleStop,
  } = useStudio();
  const timeline = useSyncExternalStore(subscribeTimeline, getTimelineSnapshot);
  const mixer = useSyncExternalStore(subscribeMixer, getMixerSnapshot);
  const projectTree = useAtomValue(projectTreeAtom);
  const setSelectedSample = useSetAtom(selectedSampleAtom);
  const [visible, setVisible] = useAtom(timelineVisibleAtom);
  const [height, setHeight] = useAtom(timelineHeightAtom);
  const [isResizing, setIsResizing] = useState(false);
  const [viewWindow, setViewWindow] = useState<ViewWindowOption>(16);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const readoutRef = useRef<HTMLSpanElement | null>(null);
  const viewBoundsRef = useRef({
    viewStart: 0,
    viewEnd: 0,
    viewSpan: 8,
    plotW: 1,
    plotH: 1,
  });
  const drawFrameRef = useRef<() => void>(() => {});
  const staticLayerRef = useRef<CachedStaticLayer | null>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 });

  const sampleById = useMemo(() => {
    const map = new Map<string, SampleInfo>();
    if (!projectTree) return map;
    for (const sample of projectTree.sharedSamples) {
      map.set(sample.id, sample);
    }
    for (const sample of projectTree.projectSamples) {
      map.set(sample.id, sample);
    }
    return map;
  }, [projectTree]);

  const hasActiveMixerState = useMemo(
    () =>
      timeline.lanes.some(
        (lane) => mixer.muted.has(lane.name) || mixer.soloed.has(lane.name),
      ),
    [timeline.lanes, mixer],
  );

  const contentHeight = Math.max(
    canvasSize.height > 0 ? canvasSize.height : height,
    RULER_HEIGHT + timeline.lanes.length * MIN_LANE_HEIGHT,
  );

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

      const { code: cachedCode, loopCycles, events, lanes } = timeline;
      const { loopPos } = computeTimelineWindow(now, loopCycles);

      // Compute visible page window clamped to the song's actual loop length.
      const effectiveWindow =
        viewWindow === 'all' || viewWindow >= loopCycles
          ? loopCycles
          : viewWindow;
      const pageIndex = Math.floor(loopPos / effectiveWindow);
      const viewStart = pageIndex * effectiveWindow;
      const viewEnd = Math.min(loopCycles, viewStart + effectiveWindow);
      const viewSpan = Math.max(1, viewEnd - viewStart);
      const playheadRatio = Math.min(
        1,
        Math.max(0, (loopPos - viewStart) / viewSpan),
      );

      // Update live transport readout without triggering React re-renders.
      if (readoutRef.current) {
        const bpm = Math.round(snapshot.cps * 60 * 4);
        const timeStr = formatTimelineSeconds(loopPos, snapshot.cps);
        const cycleWhole = Math.floor(loopPos) + 1;
        const beatWhole = Math.floor((loopPos % 1) * 4) + 1;
        readoutRef.current.textContent = `Cycle ${cycleWhole}.${beatWhole} / ${loopCycles}  ·  ${timeStr}  ·  ${bpm} BPM`;
      }
      const width = Math.max(
        1,
        canvas.clientWidth ||
          (container.clientWidth || viewportWidth) - GUTTER_WIDTH,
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

      const plotX = 0;
      const plotW = width;
      const plotY = RULER_HEIGHT;
      const plotH = Math.max(1, contentHeight - RULER_HEIGHT);
      viewBoundsRef.current = { viewStart, viewEnd, viewSpan, plotW, plotH };
      const subDivisions = viewSpan <= 8 ? 4 : viewSpan <= 16 ? 2 : 1;
      const totalSteps = Math.round(viewSpan * subDivisions);

      // Rebuild cached static layer (background, grid, inactive events) only when inputs change.
      let staticLayer = staticLayerRef.current;
      if (
        !staticLayer ||
        staticLayer.code !== cachedCode ||
        staticLayer.mixerKey !== mixer.versionKey ||
        staticLayer.viewStart !== viewStart ||
        staticLayer.viewEnd !== viewEnd ||
        staticLayer.width !== width ||
        staticLayer.contentHeight !== contentHeight ||
        staticLayer.dpr !== dpr
      ) {
        const offscreen =
          staticLayer?.canvas ?? document.createElement('canvas');
        offscreen.width = targetW;
        offscreen.height = targetH;
        const octx = offscreen.getContext('2d');
        if (octx) {
          octx.save();
          octx.scale(dpr, dpr);

          // Background
          octx.fillStyle = '#09090b'; // zinc-950
          octx.fillRect(0, 0, width, contentHeight);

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
              const audible = isLaneAudible(ev.lane, mixer, lanes);

              octx.globalAlpha = audible ? 0.38 : 0.11;
              octx.fillStyle = color;
              if (w >= 6) {
                drawRoundedRect(octx, x, y, w, blockH, 3);
                octx.fill();
                octx.globalAlpha = audible ? 0.75 : 0.22;
                octx.strokeStyle = color;
                octx.lineWidth = 0.75;
                octx.stroke();
              } else {
                octx.fillRect(x, y, w, blockH);
              }

              if (w >= 26 && blockH >= 12) {
                octx.globalAlpha = audible ? 1 : 0.3;
                octx.fillStyle = '#f4f4f5';
                octx.font =
                  '10px ui-monospace, SFMono-Regular, Menlo, monospace';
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
          mixerKey: mixer.versionKey,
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
        lanes.forEach((lane, idx) => {
          laneIndexMap.set(lane.name, idx);
        });

        for (const ev of events) {
          if (loopPos < ev.start || loopPos >= ev.end) continue;
          if (!isLaneAudible(ev.lane, mixer, lanes)) continue;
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
      ctx.moveTo(0, scrollTop + RULER_HEIGHT - 0.5);
      ctx.lineTo(width, scrollTop + RULER_HEIGHT - 0.5);
      ctx.stroke();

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

    drawFrameRef.current = renderFrame;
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
  }, [visible, status, timeline, mixer, viewWindow, canvasSize, contentHeight]);

  function seekFromClientX(clientX: number) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const { viewStart, viewSpan, plotW } = viewBoundsRef.current;
    const relX = clientX - rect.left;
    const ratio = Math.min(1, Math.max(0, relX / Math.max(1, plotW)));
    const targetCycle = viewStart + ratio * viewSpan;
    seekPlayback(targetCycle);
    if (status !== 'playing') {
      drawFrameRef.current();
    }
  }

  function getClickViewBounds() {
    const effectiveWindow =
      viewWindow === 'all' || viewWindow >= timeline.loopCycles
        ? timeline.loopCycles
        : viewWindow;
    const viewStart =
      viewBoundsRef.current.viewEnd > viewBoundsRef.current.viewStart
        ? viewBoundsRef.current.viewStart
        : 0;
    const viewEnd =
      viewBoundsRef.current.viewEnd > viewBoundsRef.current.viewStart
        ? Math.min(timeline.loopCycles, viewBoundsRef.current.viewEnd)
        : effectiveWindow;
    return { viewStart, viewEnd };
  }

  function handleCanvasPointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const relX = e.clientX - rect.left;
    const relY = e.clientY - rect.top;
    const scrollTop = containerRef.current?.scrollTop ?? 0;

    if (relY >= scrollTop && relY < scrollTop + RULER_HEIGHT) {
      canvas.style.cursor = 'pointer';
      return;
    }

    const plotW = rect.width > 0 ? rect.width : viewBoundsRef.current.plotW;
    const plotH = Math.max(1, contentHeight - RULER_HEIGHT);
    const { viewStart, viewEnd } = getClickViewBounds();
    const hit = findTimelineEventAtPoint({
      events: timeline.events,
      lanes: timeline.lanes,
      viewStart,
      viewEnd,
      relX,
      relY,
      scrollTop,
      rulerHeight: RULER_HEIGHT,
      plotW,
      plotH,
    });
    const hitLoc = hit ? pickTimelineEventLocation(hit, timeline.code) : null;
    canvas.style.cursor = hitLoc ? 'pointer' : 'default';
  }

  function handleCanvasPointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const rect = canvas.getBoundingClientRect();
    const relX = e.clientX - rect.left;
    const relY = e.clientY - rect.top;
    const scrollTop = containerRef.current?.scrollTop ?? 0;

    // Playhead seeking/scrubbing is exclusively handled on the top bar-number ruler.
    if (relY >= scrollTop && relY < scrollTop + RULER_HEIGHT) {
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
      return;
    }

    // Clicking an event block below the ruler jumps to its source token in the editor.
    const plotW = rect.width > 0 ? rect.width : viewBoundsRef.current.plotW;
    const plotH = Math.max(1, contentHeight - RULER_HEIGHT);
    const { viewStart, viewEnd } = getClickViewBounds();
    const hit = findTimelineEventAtPoint({
      events: timeline.events,
      lanes: timeline.lanes,
      viewStart,
      viewEnd,
      relX,
      relY,
      scrollTop,
      rulerHeight: RULER_HEIGHT,
      plotW,
      plotH,
    });
    const hitLoc = hit ? pickTimelineEventLocation(hit, timeline.code) : null;
    if (hitLoc) {
      e.preventDefault();
      editorRef?.current?.revealRange(hitLoc.start, hitLoc.end);
    }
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
    drawFrameRef.current();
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
        Math.max(
          MIN_TIMELINE_HEIGHT,
          startHeight + (startY - moveEvent.clientY),
        ),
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
        <hr
          aria-orientation="horizontal"
          aria-label="Resize timeline"
          onPointerDown={handleResizeStart}
          onDoubleClick={() => setHeight(DEFAULT_TIMELINE_HEIGHT)}
          title="Drag to resize timeline (double-click to reset)"
          className={`h-1 shrink-0 cursor-row-resize select-none transition-colors ${
            isResizing
              ? 'bg-emerald-500/70'
              : 'bg-zinc-800 hover:bg-emerald-500/50'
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
              title={
                status === 'playing'
                  ? 'Pause at current position'
                  : 'Play from playhead'
              }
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
            Cycle 1.1 / {timeline.loopCycles} · 00:00.0 · 120 BPM
          </span>
        </div>

        {visible && (
          <div className="flex items-center gap-1">
            <span className="mr-1 text-[10px] uppercase tracking-wider text-zinc-500">
              View
            </span>
            {VIEW_WINDOW_PRESETS.filter(
              (bars) => bars < timeline.loopCycles,
            ).map((bars) => (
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
                viewWindow === 'all' || viewWindow >= timeline.loopCycles
                  ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                  : 'bg-zinc-800/80 text-zinc-400 hover:bg-zinc-700 hover:text-zinc-200'
              }`}
            >
              All ({timeline.loopCycles})
            </button>
          </div>
        )}
      </div>

      {visible && (
        <div
          ref={containerRef}
          style={{ height }}
          className="flex w-full overflow-x-hidden overflow-y-auto bg-zinc-950"
        >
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
                  onClick={resetActiveMixer}
                  title="Clear all mute and solo states for this file"
                  className="cursor-pointer rounded px-1 py-0.5 text-[10px] font-medium text-amber-300 transition-colors hover:bg-zinc-800 hover:text-amber-200"
                >
                  Reset
                </button>
              )}
            </div>
            <div className="flex flex-1 flex-col">
              {timeline.lanes.map((lane, idx) => {
                const sample = sampleById.get(lane.name);
                const isMuted = mixer.muted.has(lane.name);
                const isSoloed = mixer.soloed.has(lane.name);
                const audible = isLaneAudible(lane.name, mixer, timeline.lanes);
                const labelClass = `flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden text-left font-mono text-[11px] transition-opacity ${
                  audible ? 'opacity-100' : 'opacity-40'
                }`;

                return (
                  <div
                    key={lane.name}
                    data-lane-audible={audible ? 'true' : 'false'}
                    className={`flex w-full min-w-0 flex-1 items-center gap-1.5 overflow-hidden px-2 ${
                      idx > 0 ? 'border-t border-[#1f1f23]' : ''
                    }`}
                  >
                    {sample ? (
                      <button
                        type="button"
                        onClick={() => setSelectedSample(sample)}
                        title={`Open ${sample.name} in Sample Editor`}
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
                        title={lane.name}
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

                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        aria-pressed={isMuted}
                        aria-label={`Mute ${lane.name}`}
                        title={
                          isMuted ? `Unmute ${lane.name}` : `Mute ${lane.name}`
                        }
                        onClick={() => toggleLaneMute(lane.name)}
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
                        title={
                          isSoloed ? `Unsolo ${lane.name}` : `Solo ${lane.name}`
                        }
                        onClick={() => toggleLaneSolo(lane.name)}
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

          <canvas
            ref={canvasRef}
            onPointerDown={handleCanvasPointerDown}
            onPointerMove={handleCanvasPointerMove}
            className="block min-w-0 flex-1"
          />
        </div>
      )}
    </section>
  );
}
