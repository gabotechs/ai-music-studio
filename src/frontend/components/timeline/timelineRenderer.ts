/**
 * Pure 2D canvas rendering helpers for the song timeline plot area
 * (background grid, inactive/active event blocks, pinned bar ruler, and playhead).
 */
import type { TimelineEvent, TimelineLane } from '../../studio-engine/timeline';
import type { ViewWindowOption } from './constants';
import { type FileMixerState, isLaneAudible } from './mixerStore';

export interface VisibleTimelineRange {
  /** Inclusive start cycle (0-indexed) of the visible timeline window. */
  viewStart: number;
  /** Exclusive end cycle of the visible timeline window, clamped to `loopCycles`. */
  viewEnd: number;
  /** Total span of the visible window in cycles (`max(1, viewEnd - viewStart)`). */
  viewSpan: number;
  /** Playhead ratio within `[0, 1]` when inside the visible range, or `null` when off-screen. */
  playheadRatio: number | null;
  /** Direction of the off-screen playhead when `playheadRatio === null`. */
  playheadDirection: 'left' | 'right' | null;
}

/** Returns the effective number of visible cycles for `viewWindow` within `loopCycles`. */
export function getEffectiveViewWindow(
  loopCycles: number,
  viewWindow: ViewWindowOption,
): number {
  const safeCycles = Math.max(1, loopCycles);
  return viewWindow === 'all' || viewWindow >= safeCycles
    ? safeCycles
    : viewWindow;
}

/** Clamps a manual `viewStart` cycle offset to `[0, loopCycles - effectiveWindow]`. */
export function clampTimelineViewStart(
  viewStart: number,
  loopCycles: number,
  viewWindow: ViewWindowOption,
): number {
  const safeCycles = Math.max(1, loopCycles);
  const effectiveWindow = getEffectiveViewWindow(safeCycles, viewWindow);
  const maxStart = Math.max(0, safeCycles - effectiveWindow);
  if (!Number.isFinite(viewStart)) return 0;
  return Math.min(maxStart, Math.max(0, viewStart));
}

/**
 * Steps the visible viewport backward (`-1`) or forward (`1`) by one window chunk
 * while keeping the window clamped to `[0, loopCycles - effectiveWindow]`.
 */
export function stepTimelineViewStart(
  currentViewStart: number,
  direction: -1 | 1,
  loopCycles: number,
  viewWindow: ViewWindowOption,
): number {
  const safeCycles = Math.max(1, loopCycles);
  const effectiveWindow = getEffectiveViewWindow(safeCycles, viewWindow);
  const maxStart = Math.max(0, safeCycles - effectiveWindow);
  const clamped = clampTimelineViewStart(
    currentViewStart,
    safeCycles,
    viewWindow,
  );
  if (maxStart === 0) return 0;

  // When stepping backward from a clamped trailing chunk (e.g. bars 41–56 of a
  // 56-bar song in 16-bar mode), return cleanly to the preceding aligned chunk
  // (bars 33–48) when that step is meaningful rather than a tiny 1–2 bar nudge.
  if (
    direction === -1 &&
    Math.abs(clamped - maxStart) < 1e-6 &&
    maxStart % effectiveWindow !== 0
  ) {
    const prevAligned =
      Math.floor(maxStart / effectiveWindow) * effectiveWindow;
    if (maxStart - prevAligned >= effectiveWindow / 4) {
      return prevAligned;
    }
  }

  return clampTimelineViewStart(
    clamped + direction * effectiveWindow,
    safeCycles,
    viewWindow,
  );
}

/** Formats a `[viewStart, viewEnd]` cycle range as a 1-indexed bar label (e.g. `1–16`). */
export function formatVisibleBarRange(
  viewStart: number,
  viewEnd: number,
  loopCycles: number,
): string {
  const safeCycles = Math.max(1, Math.round(loopCycles));
  const startBar = Math.min(safeCycles, Math.max(1, Math.round(viewStart) + 1));
  const endBar = Math.min(safeCycles, Math.max(startBar, Math.round(viewEnd)));
  return startBar === endBar ? `${startBar}` : `${startBar}–${endBar}`;
}

/**
 * Computes the visible cycle window `[viewStart, viewEnd]` and playhead ratio (`0..1`).
 * When `manualViewStart` is `null`, the viewport auto-follows `loopPos` by chunk.
 * When `manualViewStart` is a number, the viewport stays pinned there and `playheadRatio`
 * is `null` whenever `loopPos` lies outside `[viewStart, viewEnd]`.
 */
export function computeVisibleTimelineRange(
  loopPos: number,
  loopCycles: number,
  viewWindow: ViewWindowOption,
  manualViewStart: number | null = null,
): VisibleTimelineRange {
  const safeCycles = Math.max(1, loopCycles);
  const effectiveWindow = getEffectiveViewWindow(safeCycles, viewWindow);
  const maxStart = Math.max(0, safeCycles - effectiveWindow);

  let viewStart: number;
  if (manualViewStart !== null && Number.isFinite(manualViewStart)) {
    viewStart = Math.min(maxStart, Math.max(0, manualViewStart));
  } else {
    const pageIndex = Math.floor(loopPos / effectiveWindow);
    viewStart = Math.min(maxStart, Math.max(0, pageIndex * effectiveWindow));
  }

  const viewEnd = Math.min(safeCycles, viewStart + effectiveWindow);
  const viewSpan = Math.max(1, viewEnd - viewStart);
  const isPlayheadInView =
    loopPos >= viewStart - 1e-6 &&
    (loopPos < viewEnd - 1e-6 || (viewEnd >= safeCycles && loopPos <= viewEnd));

  if (isPlayheadInView) {
    return {
      viewStart,
      viewEnd,
      viewSpan,
      playheadRatio: Math.min(1, Math.max(0, (loopPos - viewStart) / viewSpan)),
      playheadDirection: null,
    };
  }

  return {
    viewStart,
    viewEnd,
    viewSpan,
    playheadRatio: null,
    playheadDirection: loopPos < viewStart ? 'left' : 'right',
  };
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

function drawClippedLabel(
  ctx: CanvasRenderingContext2D,
  label: string,
  x: number,
  y: number,
  w: number,
  h: number,
  fillStyle: string,
  alpha: number,
) {
  if (w < 26 || h < 12) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = fillStyle;
  ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.beginPath();
  ctx.rect(x + 3, y, w - 6, h);
  ctx.clip();
  ctx.fillText(label, x + 4, y + h / 2);
  ctx.restore();
}

function buildLaneIndexMap(
  lanes: readonly TimelineLane[],
): Map<string, number> {
  const map = new Map<string, number>();
  for (let i = 0; i < lanes.length; i++) {
    map.set(lanes[i].name, i);
  }
  return map;
}

export interface StaticLayerDrawParams {
  ctx: CanvasRenderingContext2D;
  width: number;
  contentHeight: number;
  rulerHeight: number;
  viewStart: number;
  viewEnd: number;
  viewSpan: number;
  lanes: readonly TimelineLane[];
  events: readonly TimelineEvent[];
  mixer: Pick<FileMixerState, 'muted' | 'soloed'>;
}

/** Draws the cached static background, vertical beat grid, lane dividers, and inactive event blocks. */
export function drawStaticTimelineLayer({
  ctx,
  width,
  contentHeight,
  rulerHeight,
  viewStart,
  viewEnd,
  viewSpan,
  lanes,
  events,
  mixer,
}: StaticLayerDrawParams): void {
  const plotW = width;
  const plotY = rulerHeight;
  const plotH = Math.max(1, contentHeight - rulerHeight);
  const subDivisions = viewSpan <= 8 ? 4 : viewSpan <= 16 ? 2 : 1;
  const firstStep = Math.ceil(viewStart * subDivisions - 1e-6);
  const lastStep = Math.floor(viewEnd * subDivisions + 1e-6);

  // Background
  ctx.fillStyle = '#09090b'; // zinc-950
  ctx.fillRect(0, 0, width, contentHeight);

  // Vertical time grid lines anchored to musical bar/subdivision boundaries
  for (let step = firstStep; step <= lastStep; step++) {
    const cycle = step / subDivisions;
    const x = Math.round(((cycle - viewStart) / viewSpan) * plotW) + 0.5;
    ctx.strokeStyle = step % subDivisions === 0 ? '#27272a' : '#18181b';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, rulerHeight);
    ctx.lineTo(x, contentHeight);
    ctx.stroke();
  }

  if (lanes.length === 0) {
    ctx.fillStyle = '#52525b'; // zinc-600
    ctx.font = '12px ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      'Press Play (⌘↵) to visualize the song timeline',
      plotW / 2,
      plotY + plotH / 2,
    );
    return;
  }

  const laneH = plotH / lanes.length;
  const laneIndexMap = buildLaneIndexMap(lanes);

  for (let idx = 0; idx < lanes.length; idx++) {
    const y = plotY + idx * laneH;
    if (idx % 2 === 1) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.015)';
      ctx.fillRect(0, y, plotW, laneH);
    }
    if (idx > 0) {
      const isGroupBoundary = lanes[idx].group !== lanes[idx - 1].group;
      ctx.strokeStyle = isGroupBoundary ? '#3f3f46' : '#1f1f23';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, Math.round(y) + 0.5);
      ctx.lineTo(width, Math.round(y) + 0.5);
      ctx.stroke();
    }
  }

  const padY = Math.min(4, Math.max(1.5, laneH * 0.16));
  const blockH = Math.max(4, laneH - padY * 2);

  for (const ev of events) {
    if (ev.end <= viewStart || ev.start >= viewEnd) continue;
    const laneIdx = laneIndexMap.get(ev.lane);
    if (laneIdx === undefined) continue;

    const clampedStart = Math.max(viewStart, ev.start);
    const clampedEnd = Math.min(viewEnd, ev.end);
    if (clampedEnd <= clampedStart) continue;

    const x = ((clampedStart - viewStart) / viewSpan) * plotW;
    const w = Math.max(2, ((clampedEnd - clampedStart) / viewSpan) * plotW - 1);
    const y = plotY + laneIdx * laneH + padY;
    const color = ev.color ?? lanes[laneIdx].color;
    const audible = isLaneAudible(ev.lane, mixer, lanes);

    ctx.globalAlpha = audible ? 0.38 : 0.11;
    ctx.fillStyle = color;
    if (w >= 6) {
      drawRoundedRect(ctx, x, y, w, blockH, 3);
      ctx.fill();
      ctx.globalAlpha = audible ? 0.75 : 0.22;
      ctx.strokeStyle = color;
      ctx.lineWidth = 0.75;
      ctx.stroke();
    } else {
      ctx.fillRect(x, y, w, blockH);
    }

    drawClippedLabel(
      ctx,
      ev.label,
      x,
      y,
      w,
      blockH,
      '#f4f4f5',
      audible ? 1 : 0.3,
    );
  }
}

export interface ActiveEventsDrawParams {
  ctx: CanvasRenderingContext2D;
  width: number;
  contentHeight: number;
  rulerHeight: number;
  loopPos: number;
  viewStart: number;
  viewEnd: number;
  viewSpan: number;
  lanes: readonly TimelineLane[];
  events: readonly TimelineEvent[];
  mixer: Pick<FileMixerState, 'muted' | 'soloed'>;
}

/** Highlights audible event blocks currently intersecting `loopPos`. */
export function drawActiveTimelineEvents({
  ctx,
  width,
  contentHeight,
  rulerHeight,
  loopPos,
  viewStart,
  viewEnd,
  viewSpan,
  lanes,
  events,
  mixer,
}: ActiveEventsDrawParams): void {
  if (lanes.length === 0) return;

  const plotH = Math.max(1, contentHeight - rulerHeight);
  const laneH = plotH / lanes.length;
  const padY = Math.min(4, Math.max(1.5, laneH * 0.16));
  const blockH = Math.max(4, laneH - padY * 2);
  const laneIndexMap = buildLaneIndexMap(lanes);

  for (const ev of events) {
    if (loopPos < ev.start || loopPos >= ev.end) continue;
    if (!isLaneAudible(ev.lane, mixer, lanes)) continue;
    const laneIdx = laneIndexMap.get(ev.lane);
    if (laneIdx === undefined) continue;

    const clampedStart = Math.max(viewStart, ev.start);
    const clampedEnd = Math.min(viewEnd, ev.end);
    if (clampedEnd <= clampedStart) continue;

    const x = ((clampedStart - viewStart) / viewSpan) * width;
    const w = Math.max(3, ((clampedEnd - clampedStart) / viewSpan) * width - 1);
    const y = rulerHeight + laneIdx * laneH + padY;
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
    drawClippedLabel(ctx, ev.label, x, y, w, blockH, '#09090b', 1);
    ctx.restore();
  }
}

export interface RulerAndPlayheadParams {
  ctx: CanvasRenderingContext2D;
  width: number;
  contentHeight: number;
  scrollTop: number;
  rulerHeight: number;
  viewStart: number;
  viewSpan: number;
  playheadRatio: number | null;
  playheadDirection?: 'left' | 'right' | null;
}

/** Draws the sticky top bar-number ruler and the vertical emerald playhead (or off-screen edge cue). */
export function drawTimelineRulerAndPlayhead({
  ctx,
  width,
  contentHeight,
  scrollTop,
  rulerHeight,
  viewStart,
  viewSpan,
  playheadRatio,
  playheadDirection = null,
}: RulerAndPlayheadParams): void {
  const viewEnd = viewStart + viewSpan;

  // Pinned top ruler background & bottom border
  ctx.fillStyle = '#18181b'; // zinc-900
  ctx.fillRect(0, scrollTop, width, rulerHeight);

  ctx.strokeStyle = '#27272a'; // zinc-800
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, scrollTop + rulerHeight - 0.5);
  ctx.lineTo(width, scrollTop + rulerHeight - 0.5);
  ctx.stroke();

  const pxPerCycle = width / viewSpan;
  const labelStep =
    pxPerCycle >= 24 ? 1 : pxPerCycle >= 12 ? 2 : pxPerCycle >= 6 ? 4 : 8;
  const firstBar = Math.ceil(viewStart - 1e-6);
  const lastBar = Math.floor(viewEnd + 1e-6);

  for (let barIdx = firstBar; barIdx <= lastBar; barIdx++) {
    const isEndEdge = barIdx >= viewEnd - 1e-6;
    if (barIdx % labelStep !== 0 && !isEndEdge) continue;
    const x = Math.round(((barIdx - viewStart) / viewSpan) * width) + 0.5;
    ctx.strokeStyle = '#27272a';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, scrollTop);
    ctx.lineTo(x, scrollTop + rulerHeight);
    ctx.stroke();

    if (!isEndEdge && x + 4 < width - 12) {
      ctx.fillStyle = '#a1a1aa'; // zinc-400
      ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillText(`${barIdx + 1}`, x + 4, scrollTop + rulerHeight / 2);
    }
  }

  if (playheadRatio === null) {
    if (playheadDirection) {
      const midY = scrollTop + rulerHeight / 2;
      ctx.save();
      ctx.fillStyle = '#34d399'; // emerald-400
      ctx.beginPath();
      if (playheadDirection === 'left') {
        ctx.moveTo(2, midY);
        ctx.lineTo(8, midY - 4);
        ctx.lineTo(8, midY + 4);
      } else {
        ctx.moveTo(width - 2, midY);
        ctx.lineTo(width - 8, midY - 4);
        ctx.lineTo(width - 8, midY + 4);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    return;
  }

  // Vertical thin playhead bar
  const playheadX = playheadRatio * width;
  ctx.save();
  ctx.strokeStyle = 'rgba(52, 211, 153, 0.3)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(playheadX, scrollTop + rulerHeight);
  ctx.lineTo(playheadX, contentHeight);
  ctx.stroke();

  ctx.strokeStyle = '#34d399'; // emerald-400
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(playheadX, scrollTop);
  ctx.lineTo(playheadX, contentHeight);
  ctx.stroke();

  ctx.fillStyle = '#34d399';
  ctx.beginPath();
  ctx.moveTo(playheadX - 4.5, scrollTop);
  ctx.lineTo(playheadX + 4.5, scrollTop);
  ctx.lineTo(playheadX, scrollTop + 7);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}
