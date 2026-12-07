/**
 * The trading session of a market that follows a home market with its own hours, highlighted on the desk's chart. The
 * venue publishes the session as it is now and, while it is shut, when it reopens, and no past sessions: so the band covers
 * the newest candle and, while shut, runs on to the reopening. A market with no published session draws nothing.
 */
import { useRef, useState } from 'react';
import type { VenueMarket } from '../../../features/trade/venue-api';
import { boxColours } from '../../../shared/box-colours';
import { useSeriesPrimitive } from '../../../shared/chart-drawing';
import { usePreferences } from '../../../shared/preferences';
import type { ChartHost } from '../../charts/chart-host';
import { dayTime } from '../desk/time';
import { perpsChartCopy } from './chart-copy';

type Session = Extract<VenueMarket['session'], { known: true }>['value'];

/** How many bars the band covers from the newest candle: that one, and while shut every one up to the reopening. */
export function sessionBars(session: Pick<Session, 'state' | 'reopensAt'>, newestMs: number, stepMs: number): number {
  if (session.state === 'open' || session.reopensAt === null) return 1;
  return Math.max(1, Math.ceil((Date.parse(session.reopensAt) - newestMs) / stepMs));
}

interface PaintTarget {
  useMediaCoordinateSpace(
    scope: (input: { context: CanvasRenderingContext2D; mediaSize: { width: number; height: number } }) => void,
  ): void;
}

export function ChartSession({
  host,
  session,
  newestMs,
  stepMs,
}: {
  host: ChartHost;
  session: Session;
  /** The newest candle's opening time. */
  newestMs: number;
  stepMs: number;
}) {
  const { t } = perpsChartCopy.useCopy();
  const { timeZone } = usePreferences();
  const bars = sessionBars(session, newestMs, stepMs);
  const draw = (target: PaintTarget) => {
    const scale = host.chart.timeScale();
    const x = scale.timeToCoordinate(Math.floor(newestMs / 1000));
    const at = x === null ? null : scale.coordinateToLogical(x);
    const next = at === null ? null : scale.logicalToCoordinate(at + 1);
    if (x === null || next === null) return;
    const step = next - x;
    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      context.save();
      context.globalAlpha = 0.14;
      context.fillStyle = boxColours(host.element)(session.state === 'open' ? '--lit-text-1' : '--lit-text-2');
      context.fillRect(x - step / 2, 0, step * bars, mediaSize.height);
      context.restore();
    });
  };
  const latest = useRef(draw);
  latest.current = draw;
  const update = useRef<(() => void) | null>(null);
  const [primitive] = useState(() => {
    const view = { zOrder: () => 'bottom', renderer: () => ({ draw: (target: PaintTarget) => latest.current(target) }) };
    return {
      bind: () => undefined,
      attached: (param: { requestUpdate: () => void }) => {
        update.current = param.requestUpdate;
      },
      detached: () => {
        update.current = null;
      },
      updateAllViews: () => undefined,
      paneViews: () => [view],
    };
  });
  useSeriesPrimitive(host.main, null, primitive, {
    paint: () => update.current?.(),
    scene: `${session.state}:${newestMs}:${bars}`,
  });
  return (
    <span className="pdc-session" data-session={session.state} data-bars={bars} data-testid="perps-chart-session">
      {t(`Session ${session.state}`, { home: session.homeMarket })}
      {session.state !== 'open' && session.reopensAt
        ? ` ${t('Session reopens', { time: dayTime(Date.parse(session.reopensAt), timeZone) })}`
        : ''}
    </span>
  );
}
