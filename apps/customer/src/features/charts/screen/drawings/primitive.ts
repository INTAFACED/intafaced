import { planDrawing, hitTest, type Hit, type Op, type Plan, type View } from './render';
import { chartValue } from '../../../../shared/chart-value';
import { barIndexAt, barPlaceAt, placeToX, type Drawing } from './model';
import type { Decimal } from './decimal';
import { anchoredAverage } from './anchored-vwap';
import type { Candle } from '../../../../data/types';
import { boxColours } from '../../../../shared/box-colours';

export interface PrimitiveState {
  drawings: readonly Drawing[];
  selectedId: string | null;
  pointedId: string | null;
  named: boolean;
  preview: Drawing | null;
  tick: Decimal;
  barTimes: readonly number[];
  bars: readonly Candle[];
  t(key: string, vars?: Record<string, string>): string;
}

export interface AxisLabel {
  coordinate(): number;
  text(): string;
  textColor(): string;
  backColor(): string;
  visible(): boolean;
  tickVisible(): boolean;
}

export interface PaintedText {
  id: string;
  text: string;
  x: number;
  y: number;
  font: string;
  colour: string;
}

interface SeriesLike {
  priceToCoordinate(price: number): number | null;
}
interface ChartLike {
  timeScale(): { timeToCoordinate(time: number): number | null };
  chartElement?(): HTMLElement;
}
interface PaintTarget {
  useMediaCoordinateSpace(
    scope: (input: { context: CanvasRenderingContext2D; mediaSize: { width: number; height: number } }) => void,
  ): void;
}

const TONE_TOKEN = {
  accent: '--lit-text-1',
  up: '--market-up',
  down: '--market-down',
  text: '--lit-text-2',
  average: '--lit-link-2',
  ground: '--lit-page',
} as const;

export class DrawingsPrimitive {
  private state: PrimitiveState | null = null;
  private series: SeriesLike | null = null;
  private chart: ChartLike | null = null;
  private update: (() => void) | null = null;
  private plans: Plan[] = [];
  private texts: PaintedText[] = [];
  private size = { width: 0, height: 0 };

  attached(param: { chart: unknown; series?: unknown; requestUpdate: () => void }): void {
    this.chart = param.chart as ChartLike;
    this.series = (param.series as SeriesLike | undefined) ?? this.series;
    this.update = param.requestUpdate;
  }

  detached(): void {
    this.chart = null;
    this.series = null;
    this.update = null;
    this.plans = [];
  }

  bind(series: SeriesLike): void {
    this.series = series;
  }

  set(state: PrimitiveState | null): void {
    this.state = state;
    this.update?.();
  }

  current(): readonly Plan[] {
    return this.plans;
  }

  hit(x: number, y: number): Hit | null {
    return hitTest(this.plans, x, y);
  }

  hitTest(x: number, y: number): { externalId: string; zOrder: 'normal'; cursorStyle: string } | null {
    const hit = this.hit(x, y);
    return hit ? { externalId: hit.id, zOrder: 'normal', cursorStyle: hit.handle === undefined ? 'pointer' : 'grab' } : null;
  }

  paintedTexts(): readonly PaintedText[] {
    return this.texts;
  }

  paintedSize(): { width: number; height: number } {
    return this.size;
  }

  paneViews() {
    return [
      {
        zOrder: () => 'normal' as const,
        renderer: () => ({ draw: (target: PaintTarget) => this.paint(target) }),
        update: () => undefined,
      },
    ];
  }

  updateAllViews(): void {}

  priceAxisViews(): AxisLabel[] {
    const state = this.state;
    const series = this.series;
    if (!state || !series) return [];
    const levels = [...state.drawings, ...(state.preview ? [state.preview] : [])].filter(
      (d) => (d.kind === 'horizontal' || d.kind === 'cross') && d.points.length > 0,
    );
    if (levels.length === 0) return [];
    const colours = readTones(this.chart?.chartElement?.());
    const page = boxColours(this.chart?.chartElement?.())('--lit-page') || 'currentColor';
    return levels.flatMap((d) => {
      const price = d.points[0]!.price;
      const value = chartValue(price);
      const y = Number.isFinite(value) ? series.priceToCoordinate(value) : null;
      if (y === null) return [];
      return [
        {
          coordinate: () => y,
          text: () => price,
          textColor: () => page,
          backColor: () => colours[d.tone],
          visible: () => true,
          tickVisible: () => true,
        },
      ];
    });
  }

  private viewFor(width: number, height: number, state: PrimitiveState): View | null {
    const chart = this.chart;
    const series = this.series;
    if (!chart || !series) return null;
    const timeScale = chart.timeScale();
    return {
      width,
      height,
      x: (time) => {
        const place = barPlaceAt(state.barTimes, time);
        return place === null ? null : placeToX(state.barTimes, place, (at) => timeScale.timeToCoordinate(at));
      },
      y: (price) => {
        const value = chartValue(price);
        return Number.isFinite(value) ? series.priceToCoordinate(value) : null;
      },
      indexOf: (time) => barIndexAt(state.barTimes, time),
      placeOf: (time) => barPlaceAt(state.barTimes, time),
      averageFrom: (time) => anchoredAverage(state.bars, state.barTimes, time),
      yOf: (value) => series.priceToCoordinate(value),
      tick: state.tick,
      t: state.t,
    };
  }

  private paint(target: PaintTarget): void {
    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      this.size = { width: mediaSize.width, height: mediaSize.height };
      const state = this.state;
      this.plans = [];
      this.texts = [];
      if (!state || (state.drawings.length === 0 && !state.preview)) return;
      const view = this.viewFor(mediaSize.width, mediaSize.height, state);
      if (!view) return;
      const colours = readTones(this.chart?.chartElement?.());
      const plans: Plan[] = [];
      for (const drawing of state.drawings) {
        plans.push(
          planDrawing(drawing, view, {
            selected: drawing.id === state.selectedId,
            pointed: drawing.id === state.pointedId,
            named: state.named,
          }),
        );
      }
      this.plans = plans;
      for (const plan of plans)
        for (const op of plan.ops) {
          paintOp(context, op, colours);
          if (op.op === 'text')
            this.texts.push({ id: plan.id, text: op.text, x: op.x, y: op.y, font: context.font, colour: colours[op.tone] });
        }
      if (state.preview) {
        const preview = planDrawing(state.preview, view, { selected: false, named: state.named });
        context.globalAlpha = 0.6;
        for (const op of preview.ops) paintOp(context, op, colours);
        context.globalAlpha = 1;
      }
    });
  }
}

function readTones(box: Element | undefined): Record<keyof typeof TONE_TOKEN, string> {
  const colour = boxColours(box);
  const read = (token: string) => colour(token) || 'currentColor';
  return {
    accent: read(TONE_TOKEN.accent),
    up: read(TONE_TOKEN.up),
    down: read(TONE_TOKEN.down),
    text: read(TONE_TOKEN.text),
    average: read(TONE_TOKEN.average),
    ground: read(TONE_TOKEN.ground),
  };
}

const RING_RADIUS = 2.25;

function paintOp(ctx: CanvasRenderingContext2D, op: Op, colours: Record<keyof typeof TONE_TOKEN, string>): void {
  const colour = colours[op.tone];
  ctx.strokeStyle = colour;
  ctx.fillStyle = colour;
  switch (op.op) {
    case 'line':
      ctx.lineWidth = op.width;
      ctx.setLineDash(op.dash ? [6, 4] : []);
      ctx.beginPath();
      ctx.moveTo(op.x1, op.y1);
      ctx.lineTo(op.x2, op.y2);
      ctx.stroke();
      ctx.setLineDash([]);
      break;
    case 'poly':
      if (op.pts.length < 2) break;
      ctx.lineWidth = op.width;
      ctx.beginPath();
      ctx.moveTo(op.pts[0]![0], op.pts[0]![1]);
      for (const [x, y] of op.pts.slice(1)) ctx.lineTo(x, y);
      ctx.stroke();
      break;
    case 'rect':
      if (op.fill) {
        ctx.globalAlpha = 0.12;
        ctx.fillRect(op.x, op.y, op.w, op.h);
        ctx.globalAlpha = 1;
      } else {
        ctx.lineWidth = op.width;
        ctx.strokeRect(op.x, op.y, op.w, op.h);
      }
      break;
    case 'ellipse':
      ctx.lineWidth = op.width;
      ctx.beginPath();
      ctx.ellipse(op.cx, op.cy, Math.max(0, op.rx), Math.max(0, op.ry), 0, 0, Math.PI * 2);
      ctx.stroke();
      break;
    case 'text':
      ctx.font = `${op.bold ? '600 ' : ''}${op.size}px system-ui, sans-serif`;
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(op.text, op.x, op.y);
      break;
    case 'dot':
      ctx.beginPath();
      ctx.arc(op.x, op.y, 4, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'ring':
      ctx.fillStyle = colours.ground;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(op.x, op.y, RING_RADIUS, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      break;
    default:
      break;
  }
}
