import { useRef, useState } from 'react';
import { boxColours } from '../../../shared/box-colours';
import { useSeriesPrimitive } from '../../../shared/chart-drawing';
import { chartValue } from '../../../shared/chart-value';
import type { ChartHost } from './chart-host';
import { pricePane, type PricePaneHost } from './trading/ChartTrading';

export const LABEL_PX = 17;

type LabelHost = PricePaneHost & { main: { priceToCoordinate(price: number): number | null } };

export function latestPlace(host: LabelHost, price: string): { y: number; off: boolean } | null {
  const at = host.main.priceToCoordinate(chartValue(price));
  const { height } = pricePane(host);
  if (at === null || height === 0) return null;
  const half = LABEL_PX / 2;
  return { y: Math.min(Math.max(at, half), height - half), off: at < 0 || at > height };
}

export function useLatestLabel(
  host: ChartHost | null,
  label: { price: string | undefined; text: string; shown: boolean; behind: boolean },
): void {
  const latest = useRef({ host, label });
  latest.current = { host, label };
  const [primitive] = useState(() => {
    const place = () => {
      const { host: on, label: now } = latest.current;
      return on && now.shown && now.price !== undefined ? latestPlace(on, now.price) : null;
    };
    const colour = (token: string) => boxColours(latest.current.host?.element ?? null)(token);
    const views = [
      {
        coordinate: () => place()?.y ?? 0,
        text: () => latest.current.label.text,
        textColor: () => colour('--lit-page'),
        backColor: () => colour('--lit-text-2'),
        visible: () => {
          const at = place();
          return at !== null && (latest.current.label.behind || at.off);
        },
        tickVisible: () => false,
      },
    ];
    let redraw = () => undefined as void;
    return {
      attached: (param: { requestUpdate: () => void }) => void (redraw = param.requestUpdate),
      detached: () => void (redraw = () => undefined),
      bind: () => undefined,
      paint: () => redraw(),
      updateAllViews: () => undefined,
      priceAxisViews: () => views,
    };
  });
  useSeriesPrimitive(host?.main, null, primitive, {
    paint: primitive.paint,
    scene: `${label.text}|${label.shown}|${label.behind}`,
  });
}
