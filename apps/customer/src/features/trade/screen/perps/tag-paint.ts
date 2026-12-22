import type { TagTone } from './chart-tags';
import { LAST_PX } from './tag-rows';
import { underTag, type TagScene } from './tag-scene';

export interface BitmapScope {
  context: CanvasRenderingContext2D;
  bitmapSize: { width: number; height: number };
  horizontalPixelRatio: number;
  verticalPixelRatio: number;
}
export interface BitmapTarget {
  useBitmapCoordinateSpace(draw: (scope: BitmapScope) => void): void;
}

export interface TagInks {
  up: string;
  down: string;
  quiet: string;
  muted: string;
  text: string;
  ground: string;
}

const DASHED = [3, 4] as const;
const LAST_DASHES = [2, 2] as const;
const DASH_SHARE = 0.48;
const SOLID_SHARE = 0.63;
const LEADER_SHARE = 0.78;
const EDGE_WIDE_PX = 6;
const EDGE_TALL_PX = 2;
const ARROW_PX = 5;
const TICK_FROM_EDGE_PX = 14;
const NUDGE = 0.5;

const inkOf = (inks: TagInks, tone: TagTone) => inks[tone];

function across({ context, horizontalPixelRatio: h, verticalPixelRatio: v }: BitmapScope, y: number, end: number, dash: readonly number[]) {
  const thick = Math.max(1, Math.floor(v));
  const at = Math.round(y * v) + (thick % 2 ? NUDGE : 0);
  context.lineWidth = thick;
  context.setLineDash(dash.map((one) => one * h));
  context.beginPath();
  context.moveTo(0, at);
  context.lineTo(Math.round(end * h), at);
  context.stroke();
}

export function paintLevels(scope: BitmapScope, scene: TagScene, inks: TagInks): void {
  const { context, horizontalPixelRatio: h, verticalPixelRatio: v } = scope;
  context.save();
  for (const level of scene.levels) {
    context.strokeStyle = inkOf(inks, level.tone);
    if (!level.drawn) {
      context.globalAlpha = level.solid ? SOLID_SHARE : DASH_SHARE;
      across(scope, level.y, level.end, level.solid ? [] : DASHED);
    }
    if (!level.row) continue;
    context.globalAlpha = LEADER_SHARE;
    context.setLineDash([]);
    context.beginPath();
    context.moveTo(Math.round(level.end * h), Math.round(level.y * v) + NUDGE);
    context.lineTo(Math.round(level.row.x * h), Math.round(level.row.y * v) + NUDGE);
    context.stroke();
  }
  context.restore();
}

export function paintEdges(
  { context, horizontalPixelRatio: h, verticalPixelRatio: v }: BitmapScope,
  scene: TagScene,
  inks: TagInks,
  plot: number,
): void {
  context.save();
  for (const { y, tone, beyond } of scene.edges) {
    context.fillStyle = inkOf(inks, tone);
    if (beyond === null) {
      context.fillRect(
        Math.round((plot - EDGE_WIDE_PX) * h),
        Math.round((y - EDGE_TALL_PX / 2) * v),
        Math.round(EDGE_WIDE_PX * h),
        Math.round(EDGE_TALL_PX * v),
      );
      continue;
    }
    const tip = beyond === 'above' ? y : y - 1;
    const back = beyond === 'above' ? tip + ARROW_PX : tip - ARROW_PX;
    context.beginPath();
    context.moveTo((plot - EDGE_WIDE_PX / 2) * h, tip * v);
    context.lineTo((plot - EDGE_WIDE_PX) * h, back * v);
    context.lineTo(plot * h, back * v);
    context.fill();
  }
  context.restore();
}

export function paintLastLine(scope: BitmapScope, y: number, plot: number, ink: string): void {
  scope.context.save();
  scope.context.strokeStyle = ink;
  scope.context.globalAlpha = LEADER_SHARE;
  across(scope, y, plot, LAST_DASHES);
  scope.context.restore();
}

function say(
  { context, horizontalPixelRatio: h, verticalPixelRatio: v }: BitmapScope,
  text: string,
  right: number,
  y: number,
  font: (scale: number) => string,
  ink: string,
) {
  context.font = font(v);
  context.textAlign = 'right';
  context.textBaseline = 'middle';
  context.fillStyle = ink;
  context.fillText(text, Math.round(right * h), Math.round((y + NUDGE) * v));
}

export interface AxisTick {
  y: number;
  text: string;
}

export function paintTicks(
  scope: BitmapScope,
  ticks: readonly AxisTick[],
  covered: TagScene['covered'],
  wide: number,
  font: (scale: number) => string,
  ink: string,
): void {
  scope.context.save();
  for (const { y, text } of ticks) if (!underTag(y, covered)) say(scope, text, wide - TICK_FROM_EDGE_PX, y, font, ink);
  scope.context.restore();
}

export function paintLastPrice(
  scope: BitmapScope,
  at: { y: number; left: number; wide: number; text: string },
  font: (scale: number) => string,
  fill: string,
  ink: string,
): void {
  const { context, horizontalPixelRatio: h, verticalPixelRatio: v } = scope;
  context.save();
  context.fillStyle = fill;
  context.fillRect(Math.round(at.left * h), Math.round((at.y - (LAST_PX - 1) / 2) * v), Math.round(at.wide * h), Math.round(LAST_PX * v));
  say(scope, at.text, at.left + at.wide - (TICK_FROM_EDGE_PX - (scope.bitmapSize.width / h - at.left - at.wide)), at.y, font, ink);
  context.restore();
}
