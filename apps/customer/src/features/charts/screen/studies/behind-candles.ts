import { boxColours } from '../../../../shared/box-colours';
import type { ChartApi, ChartHost, ChartSeries } from '../chart-host';
import { colourVar } from './catalogue';

interface PaintTarget {
  useMediaCoordinateSpace(
    scope: (input: { context: CanvasRenderingContext2D; mediaSize: { width: number; height: number } }) => void,
  ): void;
}

export interface Sheet {
  readonly context: CanvasRenderingContext2D;
  readonly width: number;
  x(time: number): number | null;
  y(price: number): number | null;
  ink(token: string): string;
}

type Priced = Pick<ChartSeries, 'priceToCoordinate'>;

export class BehindCandles {
  private paint: ((sheet: Sheet) => void) | null = null;
  private series: Priced | null = null;
  private redraw: (() => void) | null = null;
  private readonly chart: Pick<ChartApi, 'timeScale'>;
  private readonly element: HTMLElement;

  constructor({ chart, element }: Pick<ChartHost, 'chart' | 'element'>) {
    this.chart = chart;
    this.element = element;
  }

  attached({ requestUpdate }: { requestUpdate: () => void }): void {
    this.redraw = requestUpdate;
  }

  detached(): void {
    this.redraw = null;
  }

  bind(series: Priced): void {
    this.series = series;
  }

  show(paint: (sheet: Sheet) => void): void {
    this.paint = paint;
    this.redraw?.();
  }

  paneViews() {
    return [{ zOrder: () => 'bottom' as const, renderer: () => ({ draw: (target: PaintTarget) => this.draw(target) }) }];
  }

  private draw(target: PaintTarget): void {
    const colour = boxColours(this.element);
    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      this.paint?.({
        context,
        width: mediaSize.width,
        x: (time) => this.chart.timeScale().timeToCoordinate(time),
        y: (price) => this.series?.priceToCoordinate(price) ?? null,
        ink: (token) => colour(colourVar(token)) || 'currentColor',
      });
      context.globalAlpha = 1;
    });
  }
}
