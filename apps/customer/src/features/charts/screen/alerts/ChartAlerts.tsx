import { useMemo, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { chartValue } from '../../../../shared/chart-value';
import { createPortal } from 'react-dom';
import { useSession } from '../../../session';
import type { DeskMarket } from '../../../trade';
import { updatePriceAlert, type AlertCondition, type PriceAlert } from '../../../notifications';
import { useAlertMarkets, useAlerts } from '../../../notifications';
import type { ChartHost } from '../chart-host';
import { chartsCopy } from '../copy';
import { samePrice, snapToTick } from '../trading/chart-orders';
import { pricePane } from '../trading/ChartTrading';
import { alertHandleStarts, alertsOnMarket, ALERTS_PAGE } from './chart-alerts';
import { boxColours } from '../../../../shared/box-colours';
import { useChartOverlay } from '../../../../shared/chart-overlay';
import { useChartPart } from '../../../../shared/chart-part';
import { ChartMark, ChartOverlay } from '@intafaced/ui/lit';

type Note = { tone: 'good' | 'bad'; text: string };

const UNSURE: ReadonlySet<string> = new Set(['uncertain', 'unreachable', 'invalid_response', 'aborted']);

const DRAG_MIN_PX = 4;

const CONDITION_KEY = {
  crossing: 'Chart alert crossing',
  crossing_up: 'Chart alert crossing up',
  crossing_down: 'Chart alert crossing down',
  greater_than: 'Chart alert above',
  less_than: 'Chart alert below',
} as const satisfies Record<AlertCondition, string>;

const HANDLE_FIRST_PX = 8;
const HANDLE_GAP_PX = 8;
const LABELS = '.lt-chart-mark, .ct-line, .ct-plus';

type Starts = Readonly<Record<string, number>>;

function handleStarts(overlay: HTMLElement): Starts {
  const handles = [...overlay.querySelectorAll<HTMLElement>('[data-mark="alert"]')];
  const stage = overlay.parentElement;
  const others = stage ? [...stage.querySelectorAll<HTMLElement>(LABELS)].filter((el) => !overlay.contains(el)) : [];
  const box = overlay.getBoundingClientRect();
  const rtl = getComputedStyle(overlay).direction === 'rtl';
  const along = (rect: DOMRect) =>
    rtl ? { start: box.right - rect.right, end: box.right - rect.left } : { start: rect.left - box.left, end: rect.right - box.left };
  const starts = alertHandleStarts(
    handles.map((el) => {
      const rect = el.getBoundingClientRect();
      return { top: rect.top - box.top, bottom: rect.bottom - box.top, width: rect.width };
    }),
    others
      .map((el) => el.getBoundingClientRect())
      .filter((rect) => rect.width > 0)
      .map((rect) => ({ ...along(rect), top: rect.top - box.top, bottom: rect.bottom - box.top })),
    HANDLE_FIRST_PX,
    HANDLE_GAP_PX,
  );
  return Object.fromEntries(handles.map((el, i) => [el.dataset.alertId ?? '', starts[i] ?? HANDLE_FIRST_PX]));
}

const sameStarts = (a: Starts, b: Starts) =>
  Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([id, x]) => Math.abs((b[id] ?? -1) - x) < 0.5);

export function ChartAlerts({
  host,
  market,
  replaying = false,
  levels = true,
}: {
  host: ChartHost | null;
  market: DeskMarket;
  replaying?: boolean;
  levels?: boolean;
}) {
  const { userId } = useSession();
  const alerts = useAlerts();
  const markets = useAlertMarkets();
  const shown = useMemo(
    () =>
      alerts.state.status === 'ready' && markets.status === 'ready'
        ? alertsOnMarket(alerts.state.items, markets.markets, market.symbol, userId)
        : [],
    [alerts.state, markets, market.symbol, userId],
  );
  return <AlertLevels host={host} market={market} shown={shown} reload={alerts.reload} replaying={replaying} levels={levels} listed />;
}

export function AlertLevels({
  host,
  market,
  shown,
  reload,
  replaying = false,
  levels,
  listed,
}: {
  host: ChartHost | null;
  market: Pick<DeskMarket, 'quote' | 'tickSize'>;
  shown: readonly PriceAlert[];
  reload: () => void;
  replaying?: boolean;
  levels: boolean;
  listed: boolean;
}) {
  const { t } = chartsCopy.useCopy();
  const { api, userId } = useSession();
  const [drag, setDrag] = useState<{ id: string; y: number; from: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note | null>(null);
  const [starts, setStarts] = useState<Starts>({});
  const signedIn = userId !== null;

  const layOut = (overlay: HTMLDivElement | null) => {
    if (!overlay) return;
    const place = () =>
      setStarts((now) => {
        const next = handleStarts(overlay);
        return sameStarts(now, next) ? now : next;
      });
    place();
    const stage = overlay.parentElement;
    if (!stage) return;
    const watch = new MutationObserver((changes) => {
      if (changes.some((change) => !overlay.contains(change.target))) place();
    });
    watch.observe(stage, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'class'] });
    return () => watch.disconnect();
  };

  const words = (alert: PriceAlert) =>
    t('Chart alert level', {
      condition: t(CONDITION_KEY[alert.condition ?? 'greater_than']),
      price: alert.targetPrice,
      quote: market.quote,
    });

  useChartOverlay(signedIn ? host : null, {});

  const lineKey = shown.map((alert) => `${alert.id}:${alert.targetPrice}:${alert.status}`).join(',');
  const scene = useMemo(() => ({ lineKey, levels }), [lineKey, levels]);
  useChartPart<ChartHost, { host: ChartHost; lines: unknown[] }>(host, scene, {
    draw: (now, before) => {
      if (before) for (const line of before.lines) before.host.main.removePriceLine(line);
      if (!now || !levels) return null;
      const colour = boxColours(now.element)('--lit-text-1');
      const lines = shown.map((alert) =>
        now.main.createPriceLine({
          price: chartValue(alert.targetPrice),
          color: colour,
          lineWidth: 1,
          lineStyle: 1,
          axisLabelVisible: true,
          title: '',
        }),
      );
      return { host: now, lines };
    },
    erase: (drawn) => {
      for (const line of drawn.lines) drawn.host.main.removePriceLine(line);
    },
  });

  const dropped = async (alert: PriceAlert, y: number) => {
    if (!host || !userId || busy || replaying) return;
    const at = host.main.coordinateToPrice(y - pricePane(host).top);
    const to = at === null ? null : snapToTick(at, market.tickSize);
    if (!to || samePrice(to, alert.targetPrice)) return;
    setBusy(true);
    setNote(null);
    try {
      const result = await updatePriceAlert(api, alert.id, { targetPrice: to }, userId);
      if (result.ok) setNote({ tone: 'good', text: t('Chart alert moved', { price: result.data.alert.targetPrice, quote: market.quote }) });
      else setNote({ tone: 'bad', text: UNSURE.has(result.reason) ? t('Chart alert move unsure') : t('Chart alert not moved') });
    } finally {
      setBusy(false);
      reload();
    }
  };

  const onDown = (event: ReactPointerEvent<HTMLElement>, alert: PriceAlert) => {
    if (busy || replaying || !host) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const top = host.element.getBoundingClientRect().top;
    setDrag({ id: alert.id, y: event.clientY - top, from: event.clientY - top });
  };
  const onMove = (event: ReactPointerEvent<HTMLElement>) => {
    if (!drag || !host) return;
    setDrag({ ...drag, y: event.clientY - host.element.getBoundingClientRect().top });
  };
  const onUp = (event: ReactPointerEvent<HTMLElement>, alert: PriceAlert) => {
    if (!drag || !host) return;
    const y = event.clientY - host.element.getBoundingClientRect().top;
    const from = drag.from;
    setDrag(null);
    if (Math.abs(y - from) < DRAG_MIN_PX) return;
    void dropped(alert, y);
  };
  const onCancel = () => setDrag(null);

  if (!signedIn || shown.length === 0) return null;
  const stage = host?.element.parentElement ?? null;
  const paneTop = host ? pricePane(host).top : 0;
  const paneHeight = host ? pricePane(host).height : 0;
  const yOf = (price: string) => {
    const y = host ? host.main.priceToCoordinate(chartValue(price)) : null;
    return y === null || y < 0 || y > paneHeight ? null : paneTop + y;
  };

  const overlay =
    stage && host && levels
      ? createPortal(
          <ChartOverlay data-testid="chart-alerts-overlay" ref={layOut}>
            {shown.map((alert) => {
              const y = drag?.id === alert.id ? drag.y : yOf(alert.targetPrice);
              if (y === null) return null;
              return (
                <ChartMark
                  key={alert.id}
                  as="button"
                  kind="alert"
                  y={y}
                  x={starts[alert.id]}
                  data-testid="chart-alert-line"
                  data-alert-id={alert.id}
                  data-price={alert.targetPrice}
                  data-status={alert.status}
                  disabled={busy || replaying}
                  aria-label={t('Chart alert handle', { level: words(alert) })}
                  onPointerDown={(event) => onDown(event, alert)}
                  onPointerMove={onMove}
                  onPointerUp={(event) => onUp(event, alert)}
                  onPointerCancel={onCancel}
                  onLostPointerCapture={onCancel}
                >
                  {words(alert)}
                </ChartMark>
              );
            })}
          </ChartOverlay>,
          stage,
        )
      : null;

  const said = note ? (
    <p className={listed ? 'cw-note' : 'lt-note'} role="status" data-testid="chart-alerts-note" data-tone={note.tone}>
      {note.text}
    </p>
  ) : null;
  if (!listed)
    return (
      <>
        {overlay}
        {said}
      </>
    );
  return (
    <div className="lt-toolbar" data-testid="chart-alerts">
      {overlay}
      <ul className="ct-alerts" aria-label={t('Chart alerts list')}>
        {shown.map((alert) => (
          <li key={alert.id} data-testid="chart-alert-row" data-price={alert.targetPrice} data-status={alert.status}>
            {words(alert)}
            {alert.status === 'stopped' ? ` · ${t('Chart alert stopped')}` : ''}
          </li>
        ))}
      </ul>
      {replaying ? (
        <p className="cw-note" role="status" data-testid="chart-alerts-replay">
          {t('Chart alerts replay')}
        </p>
      ) : null}
      <a className="cw-link" href={ALERTS_PAGE}>
        {t('Chart alerts manage')}
      </a>
      {said}
    </div>
  );
}
