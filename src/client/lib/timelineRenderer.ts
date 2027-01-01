/**
 * Pure 2D canvas rendering helpers for the song timeline plot area
 * (background grid, inactive/active event blocks, pinned bar ruler, and playhead).
 */
import type { ViewWindowOption } from '../components/timeline/constants';
import { type FileMixerState, isLaneAudible } from './mixerStore';
import type { TimelineEvent, TimelineLane } from './timeline';

export interface VisibleTimelineRange {
  viewStart: number;
  viewEnd: number;
  viewSpan: number;
  playheadRatio: number;
}

/** Computes the visible cycle page `[viewStart, viewEnd]` and playhead ratio (`0..1`). */
export function computeVisibleTimelineRange(
  loopPos: number,
  loopCycles: number,
  viewWindow: ViewWindowOption,
): VisibleTimelineRange {
  const safeCycles = Math.max(1, loopCycles);
  const effectiveWindow =
    viewWindow === 'all' || viewWindow >= safeCycles ? safeCycles : viewWindow;
  const pageIndex = Math.floor(loopPos / effectiveWindow);
  const viewStart = pageIndex * effectiveWindow;
  const viewEnd = Math.min(safeCycles, viewStart + effectiveWindow);
  const viewSpan = Math.max(1, viewEnd - viewStart);
  const playheadRatio = Math.min(
    1,
    Math.max(0, (loopPos - viewStart) / viewSpan),
  );
  return { viewStart, viewEnd, viewSpan, playheadRatio };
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
  const totalSteps = Math.round(viewSpan * subDivisions);

  // Background
  ctx.fillStyle = '#09090b'; // zinc-950
  ctx.fillRect(0, 0, width, contentHeight);

  // Vertical time grid lines
  for (let i = 0; i <= totalSteps; i++) {
    const x = Math.round((i / totalSteps) * plotW) + 0.5;
    ctx.strokeStyle = i % subDivisions === 0 ? '#27272a' : '#18181b';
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
      ctx.strokeStyle = '#1f1f23';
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
  playheadRatio: number;
}

/** Draws the sticky top bar-number ruler and the vertical emerald playhead. */
export function drawTimelineRulerAndPlayhead({
  ctx,
  width,
  contentHeight,
  scrollTop,
  rulerHeight,
  viewStart,
  viewSpan,
  playheadRatio,
}: RulerAndPlayheadParams): void {
  const subDivisions = viewSpan <= 8 ? 4 : viewSpan <= 16 ? 2 : 1;
  const totalSteps = Math.round(viewSpan * subDivisions);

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

  for (let i = 0; i <= totalSteps; i++) {
    if (i % subDivisions !== 0) continue;
    const cycleIdx = i / subDivisions;
    if (cycleIdx % labelStep !== 0 && i < totalSteps) continue;
    const x = Math.round((i / totalSteps) * width) + 0.5;
    ctx.strokeStyle = '#27272a';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, scrollTop);
    ctx.lineTo(x, scrollTop + rulerHeight);
    ctx.stroke();

    if (i < totalSteps) {
      ctx.fillStyle = '#a1a1aa'; // zinc-400
      ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillText(
        `${viewStart + cycleIdx + 1}`,
        x + 4,
        scrollTop + rulerHeight / 2,
      );
    }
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
