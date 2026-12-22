import { useMemo } from 'react';
import { boxColours } from '../../../../shared/box-colours';
import { useSeriesPrimitive } from '../../../../shared/chart-drawing';
import { useVisibleRange } from '../../../../shared/chart-view';
import type { ChartHost, ChartSeries } from '../chart-host';
import type { Bar } from './bars';
import { candleProfile, type CandleProfile } from './candle-profile';
import { colourVar } from './catalogue';

interface Scene {
  readonly bars: readonly Bar[];
  readonly rows: number;
  readonly color: string;
}
interface Placed {
  readonly chart: { timeScale(): { getVisibleRange(): { from: number; to: number } | null }; chartElement(): HTMLElement };
  readonly requestUpdate: () => void;
}
interface PaintTarget {
  useMediaCoordinateSpace(
    scope: (input: { context: CanvasRenderingContext2D; mediaSize: { width: number; height: number } }) => void,
  ): void;
}

const WIDEST = 0.2;
const WIDEST_PX = 260;
const INK = { control: 0.55, area: 0.3, rest: 0.14 } as const;
const ROW_GAP = 1;

export class ProfilePrimitive {
  private scene: Scene | null = null;
  private series: Pick<ChartSeries, 'priceToCoordinate'> | null = null;
  private placed: Placed | null = null;
  private held: { scene: Scene; from: number; to: number; profile: CandleProfile | null } | null = null;

  attached(placed: Placed): void {
    this.placed = placed;
  }

  detached(): void {
    this.placed = null;
  }

  bind(series: Pick<ChartSeries, 'priceToCoordinate'>): void {
    this.series = series;
  }

  set(scene: Scene): void {
    this.scene = scene;
    this.placed?.requestUpdate();
  }

  read(): CandleProfile | null {
    const { scene } = this;
    const view = this.placed?.chart.timeScale().getVisibleRange();
    if (!scene || !view) return null;
    const { held } = this;
    if (held?.scene === scene && held.from === view.from && held.to === view.to) return held.profile;
    const inView = scene.bars.filter((bar) => bar.t >= view.from * 1000 && bar.t <= view.to * 1000);
    const profile = candleProfile(inView, scene.rows);
    this.held = { scene, ...view, profile };
    return profile;
  }

  paneViews() {
    return [
      {
        zOrder: () => 'bottom' as const,
        renderer: () => ({ draw: (target: PaintTarget) => this.paint(target) }),
      },
    ];
  }

  private paint(target: PaintTarget): void {
    const [profile, { series, scene, placed }] = [this.read(), this];
    if (!profile || !series || !scene || !placed) return;
    const most = profile.volumes[profile.control]!;
    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      const widest = Math.min(mediaSize.width * WIDEST, WIDEST_PX);
      context.fillStyle = boxColours(placed.chart.chartElement())(colourVar(scene.color)) || 'currentColor';
      profile.volumes.forEach((volume, row) => {
        const bottom = series.priceToCoordinate(profile.low + row * profile.step);
        const top = series.priceToCoordinate(profile.low + (row + 1) * profile.step);
        if (top === null || bottom === null || volume === 0) return;
        const width = (volume / most) * widest;
        const inArea = row >= profile.area[0] && row <= profile.area[1];
        context.globalAlpha = row === profile.control ? INK.control : inArea ? INK.area : INK.rest;
        context.fillRect(mediaSize.width - width, top, width, Math.max(1, bottom - top - ROW_GAP));
      });
      context.globalAlpha = 1;
    });
  }
}

export function CandleProfileDrawn({
  host,
  onRead,
  ...scene
}: Scene & { host: ChartHost; onRead: (profile: CandleProfile | null) => void }) {
  const primitive = useMemo(() => new ProfilePrimitive(), []);
  const { bars, rows, color } = scene;
  const drawn = useMemo(() => ({ bars, rows, color }), [bars, rows, color]);
  useSeriesPrimitive<ChartSeries>(host.main, host.element, primitive, { scene: drawn, paint: () => primitive.set(drawn) });
  useVisibleRange(host.chart, drawn, () => onRead(primitive.read()));
  return null;
}
