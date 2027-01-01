/**
 * Interactive 60fps timeline plot canvas.
 * Handles cached static-layer compositing, live playhead & readout updates,
 * horizontal wheel/trackpad viewport panning, ruler-only playhead
 * seeking/scrubbing, and click-to-code event navigation.
 */
import { type RefObject, useEffect, useEffectEvent, useRef } from 'react';
import { getPlaybackSnapshot, seekPlayback } from '../../studio-engine/strudel';
import type { TimelineSourceLocation } from '../../studio-engine/timeline';
import type { TimelineSnapshot } from '../../studio-engine/timelineStore';
import { GUTTER_WIDTH, RULER_HEIGHT, type ViewWindowOption } from './constants';
import type { FileMixerState } from './mixerStore';
import {
  computeTimelineWindow,
  findTimelineEventAtPoint,
  formatTimelineSeconds,
  pickTimelineEventLocation,
} from './timelineHelpers';
import {
  clampTimelineViewStart,
  computeVisibleTimelineRange,
  drawActiveTimelineEvents,
  drawStaticTimelineLayer,
  drawTimelineRulerAndPlayhead,
  getEffectiveViewWindow,
} from './timelineRenderer';

interface CachedStaticLayer {
  canvas: HTMLCanvasElement;
  code: string;
  mixer: FileMixerState;
  viewStart: number;
  viewEnd: number;
  width: number;
  contentHeight: number;
  dpr: number;
}

export interface TimelineCanvasProps {
  timeline: TimelineSnapshot;
  mixer: FileMixerState;
  isPlaying: boolean;
  viewWindow: ViewWindowOption;
  manualViewStart: number | null;
  viewportSize: { width: number; height: number };
  contentHeight: number;
  redrawSignal: number;
  scrollContainerRef: RefObject<HTMLDivElement | null>;
  readoutRef: RefObject<HTMLSpanElement | null>;
  overviewPlayheadRef: RefObject<HTMLDivElement | null>;
  onFollowedViewStartChange: (viewStart: number) => void;
  onPanViewStart: (viewStart: number) => void;
  onSelectLocation: (loc: TimelineSourceLocation) => void;
}

function getHorizontalWheelDeltaPx(
  e: WheelEvent,
  viewportWidth: number,
): number | null {
  const isHorizontalSwipe =
    Math.abs(e.deltaX) > Math.abs(e.deltaY) && e.deltaX !== 0;
  const isShiftScroll = e.shiftKey && e.deltaY !== 0;
  if (!isHorizontalSwipe && !isShiftScroll) return null;

  const rawDelta = isHorizontalSwipe ? e.deltaX : e.deltaY;
  if (e.deltaMode === 1) return rawDelta * 24;
  if (e.deltaMode === 2) return rawDelta * viewportWidth;
  return rawDelta;
}

export function TimelineCanvas({
  timeline,
  mixer,
  isPlaying,
  viewWindow,
  manualViewStart,
  viewportSize,
  contentHeight,
  redrawSignal,
  scrollContainerRef,
  readoutRef,
  overviewPlayheadRef,
  onFollowedViewStartChange,
  onPanViewStart,
  onSelectLocation,
}: TimelineCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const staticLayerRef = useRef<CachedStaticLayer | null>(null);
  const drawFrameRef = useRef<() => void>(() => {});
  const manualViewStartRef = useRef<number | null>(manualViewStart);
  const onFollowedViewStartChangeRef = useRef(onFollowedViewStartChange);
  const lastReportedFollowStartRef = useRef<number | null>(null);
  const viewBoundsRef = useRef({
    viewStart: 0,
    viewEnd: 0,
    viewSpan: 8,
    plotW: 1,
  });

  manualViewStartRef.current = manualViewStart;
  onFollowedViewStartChangeRef.current = onFollowedViewStartChange;

  // biome-ignore lint/correctness/useExhaustiveDependencies: redrawSignal explicitly forces a static repaint after external rewind
  useEffect(() => {
    let rafId = 0;

    const drawFrame = () => {
      const canvas = canvasRef.current;
      const container = scrollContainerRef.current;
      if (!canvas || !container) return;

      const snapshot = getPlaybackSnapshot();
      const { code, loopCycles, events, lanes } = timeline;
      const { loopPos } = computeTimelineWindow(snapshot.now, loopCycles);
      const { viewStart, viewEnd, viewSpan, playheadRatio, playheadDirection } =
        computeVisibleTimelineRange(
          loopPos,
          loopCycles,
          viewWindow,
          manualViewStartRef.current,
        );

      // Update live transport readout without triggering React re-renders.
      if (readoutRef.current) {
        const bpm = Math.round(snapshot.cps * 60 * 4);
        const timeStr = formatTimelineSeconds(loopPos, snapshot.cps);
        const cycleWhole = Math.floor(loopPos) + 1;
        const beatWhole = Math.floor((loopPos % 1) * 4) + 1;
        readoutRef.current.textContent = `Cycle ${cycleWhole}.${beatWhole} / ${loopCycles}  ·  ${timeStr}  ·  ${bpm} BPM`;
      }

      // Update full-song overview playhead marker at 60fps without React re-renders.
      if (overviewPlayheadRef.current) {
        const safeCycles = Math.max(1, loopCycles);
        overviewPlayheadRef.current.style.left = `${(loopPos / safeCycles) * 100}%`;
      }

      // Notify parent only when auto-follow advances to a different chunk.
      if (manualViewStartRef.current === null) {
        if (
          lastReportedFollowStartRef.current === null ||
          Math.abs(lastReportedFollowStartRef.current - viewStart) > 1e-4
        ) {
          lastReportedFollowStartRef.current = viewStart;
          onFollowedViewStartChangeRef.current(viewStart);
        }
      } else {
        lastReportedFollowStartRef.current = null;
      }

      const { width: viewportWidth, height: viewportHeight } = viewportSize;
      if (viewportWidth <= 0 || viewportHeight <= 0) return;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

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

      viewBoundsRef.current = { viewStart, viewEnd, viewSpan, plotW: width };

      let staticLayer = staticLayerRef.current;
      if (
        !staticLayer ||
        staticLayer.code !== code ||
        staticLayer.mixer !== mixer ||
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
          drawStaticTimelineLayer({
            ctx: octx,
            width,
            contentHeight,
            rulerHeight: RULER_HEIGHT,
            viewStart,
            viewEnd,
            viewSpan,
            lanes,
            events,
            mixer,
          });
          octx.restore();
        }
        staticLayer = {
          canvas: offscreen,
          code,
          mixer,
          viewStart,
          viewEnd,
          width,
          contentHeight,
          dpr,
        };
        staticLayerRef.current = staticLayer;
      }

      ctx.save();
      ctx.drawImage(staticLayer.canvas, 0, 0);
      ctx.scale(dpr, dpr);

      if (isPlaying || snapshot.started) {
        drawActiveTimelineEvents({
          ctx,
          width,
          contentHeight,
          rulerHeight: RULER_HEIGHT,
          loopPos,
          viewStart,
          viewEnd,
          viewSpan,
          lanes,
          events,
          mixer,
        });
      }

      drawTimelineRulerAndPlayhead({
        ctx,
        width,
        contentHeight,
        scrollTop,
        rulerHeight: RULER_HEIGHT,
        viewStart,
        viewSpan,
        playheadRatio,
        playheadDirection,
      });

      ctx.restore();
    };

    const tick = () => {
      drawFrame();
      const snapshot = getPlaybackSnapshot();
      if (isPlaying || snapshot.started) {
        rafId = requestAnimationFrame(tick);
      }
    };

    drawFrameRef.current = drawFrame;
    const container = scrollContainerRef.current;
    const handleScroll = () => {
      if (!isPlaying) drawFrame();
    };
    container?.addEventListener('scroll', handleScroll, { passive: true });

    tick();
    return () => {
      container?.removeEventListener('scroll', handleScroll);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [
    isPlaying,
    timeline,
    mixer,
    viewWindow,
    viewportSize,
    contentHeight,
    redrawSignal,
    scrollContainerRef,
    readoutRef,
    overviewPlayheadRef,
  ]);

  // Repaint immediately when manual viewport offset changes without restarting rAF.
  useEffect(() => {
    manualViewStartRef.current = manualViewStart;
    drawFrameRef.current();
  }, [manualViewStart]);

  const handleCanvasWheel = useEffectEvent((e: WheelEvent) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (
      getEffectiveViewWindow(timeline.loopCycles, viewWindow) >=
      timeline.loopCycles
    ) {
      return;
    }

    const width = Math.max(
      1,
      canvas.clientWidth ||
        canvas.getBoundingClientRect().width ||
        viewBoundsRef.current.plotW,
    );
    const pxDelta = getHorizontalWheelDeltaPx(e, width);
    if (pxDelta === null) return;

    e.preventDefault();
    const { viewStart, viewSpan } = getActiveViewRange();
    const nextStart = clampTimelineViewStart(
      viewStart + (pxDelta / width) * viewSpan,
      timeline.loopCycles,
      viewWindow,
    );

    manualViewStartRef.current = nextStart;
    onPanViewStart(nextStart);
    drawFrameRef.current();
  });

  // React's `onWheel` is passive, so attach a non-passive listener to allow
  // `preventDefault()` on horizontal trackpad swipes and Shift+wheel panning.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.addEventListener('wheel', handleCanvasWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', handleCanvasWheel);
  }, []);

  function getActiveViewRange(): {
    viewStart: number;
    viewEnd: number;
    viewSpan: number;
  } {
    const snapshot = getPlaybackSnapshot();
    const { loopPos } = computeTimelineWindow(
      snapshot.now,
      timeline.loopCycles,
    );
    const range = computeVisibleTimelineRange(
      loopPos,
      timeline.loopCycles,
      viewWindow,
      manualViewStartRef.current,
    );
    return {
      viewStart: range.viewStart,
      viewEnd: range.viewEnd,
      viewSpan: range.viewSpan,
    };
  }

  function isInRuler(relY: number): boolean {
    const scrollTop = scrollContainerRef.current?.scrollTop ?? 0;
    return relY >= scrollTop && relY < scrollTop + RULER_HEIGHT;
  }

  function hitTestLocation(
    canvas: HTMLCanvasElement,
    clientX: number,
    clientY: number,
  ): TimelineSourceLocation | null {
    const rect = canvas.getBoundingClientRect();
    const plotW = rect.width > 0 ? rect.width : viewBoundsRef.current.plotW;
    const plotH = Math.max(1, contentHeight - RULER_HEIGHT);
    const { viewStart, viewEnd } = getActiveViewRange();
    const hit = findTimelineEventAtPoint({
      events: timeline.events,
      lanes: timeline.lanes,
      viewStart,
      viewEnd,
      relX: clientX - rect.left,
      relY: clientY - rect.top,
      scrollTop: scrollContainerRef.current?.scrollTop ?? 0,
      rulerHeight: RULER_HEIGHT,
      plotW,
      plotH,
    });
    return hit ? pickTimelineEventLocation(hit, timeline.code) : null;
  }

  function seekFromClientX(
    clientX: number,
    lockedRange?: { viewStart: number; viewSpan: number },
  ): void {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const { viewStart, viewSpan } = lockedRange ?? getActiveViewRange();
    const plotW = rect.width > 0 ? rect.width : viewBoundsRef.current.plotW;
    const relX = clientX - rect.left;
    const ratio = Math.min(1, Math.max(0, relX / Math.max(1, plotW)));
    seekPlayback(viewStart + ratio * viewSpan);
    drawFrameRef.current();
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const relY = e.clientY - rect.top;
    if (isInRuler(relY)) {
      canvas.style.cursor = 'pointer';
      return;
    }
    canvas.style.cursor = hitTestLocation(canvas, e.clientX, e.clientY)
      ? 'pointer'
      : 'default';
  }

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const relY = e.clientY - rect.top;

    // Playhead seeking/scrubbing is exclusively handled on the top bar-number ruler.
    if (isInRuler(relY)) {
      e.preventDefault();
      const lockedRange = getActiveViewRange();
      seekFromClientX(e.clientX, lockedRange);

      const onMove = (moveEvent: PointerEvent) =>
        seekFromClientX(moveEvent.clientX, lockedRange);
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      return;
    }

    const loc = hitTestLocation(canvas, e.clientX, e.clientY);
    if (loc) {
      e.preventDefault();
      onSelectLocation(loc);
    }
  }

  return (
    <canvas
      ref={canvasRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      className="block min-w-0 flex-1"
    />
  );
}
