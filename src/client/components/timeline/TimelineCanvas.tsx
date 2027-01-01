/**
 * Interactive 60fps timeline plot canvas.
 * Handles cached static-layer compositing, live playhead & readout updates,
 * ruler-only playhead seeking/scrubbing, and click-to-code event navigation.
 */
import { type RefObject, useEffect, useRef } from 'react';
import type { MixerSnapshot } from '../../lib/mixerStore';
import { getPlaybackSnapshot, seekPlayback } from '../../lib/strudel';
import {
  computeTimelineWindow,
  findTimelineEventAtPoint,
  formatTimelineSeconds,
  pickTimelineEventLocation,
  type TimelineSourceLocation,
} from '../../lib/timeline';
import {
  computeVisibleTimelineRange,
  drawActiveTimelineEvents,
  drawStaticTimelineLayer,
  drawTimelineRulerAndPlayhead,
} from '../../lib/timelineRenderer';
import type { TimelineSnapshot } from '../../lib/timelineStore';
import { GUTTER_WIDTH, RULER_HEIGHT, type ViewWindowOption } from './constants';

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

export interface TimelineCanvasProps {
  timeline: TimelineSnapshot;
  mixer: MixerSnapshot;
  isPlaying: boolean;
  viewWindow: ViewWindowOption;
  viewportSize: { width: number; height: number };
  contentHeight: number;
  redrawSignal: number;
  scrollContainerRef: RefObject<HTMLDivElement | null>;
  readoutRef: RefObject<HTMLSpanElement | null>;
  onSelectLocation: (loc: TimelineSourceLocation) => void;
}

export function TimelineCanvas({
  timeline,
  mixer,
  isPlaying,
  viewWindow,
  viewportSize,
  contentHeight,
  redrawSignal,
  scrollContainerRef,
  readoutRef,
  onSelectLocation,
}: TimelineCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const staticLayerRef = useRef<CachedStaticLayer | null>(null);
  const drawFrameRef = useRef<() => void>(() => {});
  const viewBoundsRef = useRef({
    viewStart: 0,
    viewEnd: 0,
    viewSpan: 8,
    plotW: 1,
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: redrawSignal explicitly forces a static repaint after external rewind
  useEffect(() => {
    let rafId = 0;

    const renderFrame = () => {
      const canvas = canvasRef.current;
      const container = scrollContainerRef.current;
      if (!canvas || !container) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const { width: viewportWidth, height: viewportHeight } = viewportSize;
      if (viewportWidth <= 0 || viewportHeight <= 0) return;

      const snapshot = getPlaybackSnapshot();
      const { code, loopCycles, events, lanes } = timeline;
      const { loopPos } = computeTimelineWindow(snapshot.now, loopCycles);
      const { viewStart, viewEnd, viewSpan, playheadRatio } =
        computeVisibleTimelineRange(loopPos, loopCycles, viewWindow);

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

      viewBoundsRef.current = { viewStart, viewEnd, viewSpan, plotW: width };

      let staticLayer = staticLayerRef.current;
      if (
        !staticLayer ||
        staticLayer.code !== code ||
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
          mixerKey: mixer.versionKey,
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
      });

      ctx.restore();

      if (isPlaying || snapshot.started) {
        rafId = requestAnimationFrame(renderFrame);
      }
    };

    drawFrameRef.current = renderFrame;
    const container = scrollContainerRef.current;
    const handleScroll = () => {
      if (!isPlaying) renderFrame();
    };
    container?.addEventListener('scroll', handleScroll, { passive: true });

    renderFrame();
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
  ]);

  function getActiveViewRange(): { viewStart: number; viewEnd: number } {
    const { viewStart, viewEnd } = viewBoundsRef.current;
    if (viewEnd > viewStart) {
      return { viewStart, viewEnd: Math.min(timeline.loopCycles, viewEnd) };
    }
    const fallback = computeVisibleTimelineRange(
      0,
      timeline.loopCycles,
      viewWindow,
    );
    return { viewStart: fallback.viewStart, viewEnd: fallback.viewEnd };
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

  function seekFromClientX(clientX: number): void {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const { viewStart, viewSpan, plotW } = viewBoundsRef.current;
    const relX = clientX - rect.left;
    const ratio = Math.min(1, Math.max(0, relX / Math.max(1, plotW)));
    seekPlayback(viewStart + ratio * viewSpan);
    if (!isPlaying) drawFrameRef.current();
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
      seekFromClientX(e.clientX);

      const onMove = (moveEvent: PointerEvent) =>
        seekFromClientX(moveEvent.clientX);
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
