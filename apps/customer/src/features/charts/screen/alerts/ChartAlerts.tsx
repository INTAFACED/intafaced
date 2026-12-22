import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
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
import { alertHandleHeight, alertHandleStarts, alertsOnMarket, ALERTS_PAGE } from './chart-alerts';
import { boxColours } from '../../../../shared/box-colours';
import { clearTopOf, useChartOverlay } from '../../../../shared/chart-overlay';
import { useChartPart } from '../../../../shared/chart-part';
import { observeResize, useEventListener } from '../../../../shared/outside';
import { ChartMark, ChartOverlay } from '@intafaced/ui/lit';
import { Bell } from 'lucide-react';
import { useTagRail } from '../tag-rail';

type Note = { tone: 'good' | 'bad'; text: string };

const UNSURE: ReadonlySet<string> = new Set(['uncertain', 'unreachable', 'invalid_response', 'aborted']);

const DRAG_MIN_PX = 4;
const LINE_REACH_PX = 4;

interface Drag {
  alert: PriceAlert;
  y: number;
  from: number;
  grabbedAt: number;
}
interface AlertLine {
  applyOptions?(options: Record<string, unknown>): void;
}

const CONDITION_KEY = {
  crossing: 'Chart alert crossing',
  crossing_up: 'Chart alert crossing up',
  crossing_down: 'Chart alert crossing down',
  greater_than: 'Chart alert above',
  less_than: 'Chart alert below',
} as const satisfies Record<AlertCondition, string>;

const CONDITION_SIGN = { crossing: '⇅', crossing_up: '↗', crossing_down: '↘', greater_than: '≥', less_than: '≤' } as const satisfies Record<
  AlertCondition,
  string
>;

const HANDLE_FIRST_PX = 8;
const HANDLE_GAP_PX = 8;
const LABELS = '.lt-chart-mark, .ct-line, .ct-plus';

type Starts = Readonly<Record<string, number>>;

function handleStarts(overlay: HTMLElement, legends: readonly Element[]): Starts {
  const handles = [...overlay.querySelectorAll<HTMLElement>('[data-mark="alert"]')];
  const stage = overlay.parentElement;
  const labels = stage ? [...stage.querySelectorAll<HTMLElement>(LABELS)].filter((el) => !overlay.contains(el)) : [];
  const others = [...labels, ...legends];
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
  legendsOf,
  priceWords = (price) => price,
  onOpen,
  onHold,
}: {
  host: ChartHost | null;
  market: Pick<DeskMarket, 'quote' | 'tickSize'>;
  shown: readonly PriceAlert[];
  reload: () => void;
  replaying?: boolean;
  levels: boolean;
  listed: boolean;
  legendsOf?: (plot: HTMLElement) => readonly Element[];
  priceWords?: (price: string) => string;
  onOpen?: (alert: PriceAlert) => void;
  onHold?: () => void;
}) {
  const { t } = chartsCopy.useCopy();
  const { api, userId } = useSession();
  const [drag, setDragShown] = useState<Drag | null>(null);
  const dragNow = useRef<Drag | null>(null);
  const setDrag = (next: Drag | null) => {
    dragNow.current = next;
    setDragShown(next);
  };
  const [moved, setMoved] = useState<{ id: string; from: string; to: string } | null>(null);
  if (moved && shown.some((alert) => alert.id === moved.id && alert.targetPrice !== moved.from)) setMoved(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note | null>(null);
  const [starts, setStarts] = useState<Starts>({});
  const signedIn = userId !== null;
  const rail = useTagRail();

  const layOut = (overlay: HTMLDivElement | null) => {
    if (!overlay) return;
    const legends = host && legendsOf ? legendsOf(host.element) : [];
    const place = () =>
      setStarts((now) => {
        const next = handleStarts(overlay, legends);
        return sameStarts(now, next) ? now : next;
      });
    place();
    const stage = overlay.parentElement;
    if (!stage) return;
    const watch = new MutationObserver((changes) => {
      if (changes.some((change) => !overlay.contains(change.target))) place();
    });
    watch.observe(stage, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'class'] });
    const stop = observeResize(legends, place);
    return () => {
      watch.disconnect();
      stop();
    };
  };

  const priceUnder = (y: number) => {
    const at = host ? host.main.coordinateToPrice(y - pricePane(host).top) : null;
    return at === null ? null : snapToTick(at, market.tickSize);
  };
  const heldAt = (alert: PriceAlert) => (moved?.id === alert.id && moved.from === alert.targetPrice ? moved.to : alert.targetPrice);
  const priceOf = (alert: PriceAlert) => (drag?.alert.id === alert.id ? (priceUnder(drag.y) ?? heldAt(alert)) : heldAt(alert));
  const words = (alert: PriceAlert, price = heldAt(alert)) => {
    const level = t('Chart alert level', {
      condition: t(CONDITION_KEY[alert.condition ?? 'greater_than']),
      price: priceWords(price),
      quote: market.quote,
    });
    return alert.status === 'stopped' && !listed ? `${level} · ${t('Chart alert paused')}` : level;
  };

  useChartOverlay(signedIn ? host : null, {});

  const lineKey = shown.map((alert) => `${alert.id}:${heldAt(alert)}:${alert.status}`).join(',');
  const scene = useMemo(() => ({ lineKey, levels }), [lineKey, levels]);
  const drawn = useChartPart<ChartHost, { host: ChartHost; lines: Map<string, unknown> }>(host, scene, {
    draw: (now, before) => {
      if (before) for (const line of before.lines.values()) before.host.main.removePriceLine(line);
      if (!now || !levels) return null;
      const colour = boxColours(now.element)(rail ? '--lit-text-2' : '--lit-text-1');
      const lines = new Map(
        shown.map((alert) => [
          alert.id,
          now.main.createPriceLine({
            price: chartValue(heldAt(alert)),
            color: colour,
            lineWidth: 1,
            lineStyle: rail ? 2 : 1,
            axisLabelVisible: !rail,
            title: '',
          }),
        ]),
      );
      return { host: now, lines };
    },
    erase: (drawn) => {
      for (const line of drawn.lines.values()) drawn.host.main.removePriceLine(line);
    },
  });
  const carryLine = (alert: PriceAlert, price: string) =>
    (drawn.current?.lines.get(alert.id) as AlertLine | undefined)?.applyOptions?.({ price: chartValue(price) });

  const dropped = async (alert: PriceAlert, to: string | null) => {
    if (!userId || busy || replaying) return;
    if (!to || samePrice(to, alert.targetPrice)) return carryLine(alert, heldAt(alert));
    setBusy(true);
    setNote(null);
    setMoved({ id: alert.id, from: alert.targetPrice, to });
    try {
      const result = await updatePriceAlert(api, alert.id, { targetPrice: to }, userId);
      if (result.ok) {
        const price = priceWords(result.data.alert.targetPrice);
        setNote({ tone: 'good', text: t('Chart alert moved', { price, quote: market.quote }) });
      } else {
        setMoved(null);
        carryLine(alert, alert.targetPrice);
        setNote({ tone: 'bad', text: UNSURE.has(result.reason) ? t('Chart alert move unsure') : t('Chart alert not moved') });
      }
    } finally {
      setBusy(false);
      reload();
    }
  };

  const yOf = (price: string) => {
    if (!host) return null;
    const pane = pricePane(host);
    const y = host.main.priceToCoordinate(chartValue(price));
    return y === null || y < 0 || y > pane.height ? null : pane.top + y;
  };
  const heightOf = (event: { clientY: number }) => (host ? event.clientY - host.element.getBoundingClientRect().top : 0);
  const grab = (alert: PriceAlert, y: number, grabbedAt: number) => {
    setDrag({ alert, y, from: y, grabbedAt });
    onHold?.();
  };
  const carry = (event: { clientY: number }) => {
    const held = dragNow.current;
    if (!held) return;
    const y = heightOf(event) - held.grabbedAt;
    setDrag({ ...held, y });
    const price = priceUnder(y);
    if (price) carryLine(held.alert, price);
  };
  const letGo = (event: { clientY: number }): boolean => {
    const held = dragNow.current;
    if (!held) return false;
    const y = heightOf(event) - held.grabbedAt;
    setDrag(null);
    const far = Math.abs(y - held.from) >= DRAG_MIN_PX;
    void dropped(held.alert, far ? priceUnder(y) : null);
    return far;
  };
  const onCancel = () => {
    const held = dragNow.current;
    if (!held) return;
    setDrag(null);
    carryLine(held.alert, heldAt(held.alert));
  };
  const carried = useRef(false);
  const onDown = (event: ReactPointerEvent<HTMLElement>, alert: PriceAlert) => {
    carried.current = false;
    if (busy || replaying || !host || event.button > 0) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    const line = yOf(heldAt(alert)) ?? heightOf(event);
    grab(alert, line, heightOf(event) - line);
  };

  const lineUnder = (event: PointerEvent): { alert: PriceAlert; off: number } | null => {
    if (!host || !levels || busy || replaying || event.pointerType === 'touch') return null;
    const { left, width } = host.element.getBoundingClientRect();
    if (event.clientX - left > width - (host.main.priceScale?.().width() ?? 0)) return null;
    const pane = pricePane(host);
    const at = heightOf(event) - pane.top;
    if (at < 0 || at > pane.height) return null;
    return shown.reduce<{ alert: PriceAlert; off: number } | null>((best, alert) => {
      const line = host.main.priceToCoordinate(chartValue(heldAt(alert)));
      if (line === null || Math.abs(at - line) > LINE_REACH_PX) return best;
      return best && Math.abs(best.off) <= Math.abs(at - line) ? best : { alert, off: at - line };
    }, null);
  };
  const plot = signedIn && !listed ? (host?.element ?? null) : null;
  const hold = (event: PointerEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };
  useEventListener<PointerEvent>(
    plot,
    'pointerdown',
    (event) => {
      if (event.button !== 0) return;
      const under = lineUnder(event);
      if (!under) return;
      hold(event);
      plot?.setPointerCapture(event.pointerId);
      grab(under.alert, heightOf(event) - under.off, under.off);
    },
    true,
  );
  useEventListener<PointerEvent>(
    plot,
    'pointermove',
    (event) => {
      if (dragNow.current) {
        hold(event);
        carry(event);
      } else if (event.buttons === 0) plot?.toggleAttribute('data-alert-line', lineUnder(event) !== null);
    },
    true,
  );
  useEventListener<PointerEvent>(
    plot,
    'pointerup',
    (event) => {
      if (!dragNow.current) return;
      hold(event);
      letGo(event);
    },
    true,
  );
  useEventListener<PointerEvent>(plot, 'pointercancel', onCancel, true);

  if (!signedIn || shown.length === 0) return null;
  const stage = host?.element.parentElement ?? null;
  const clearTop = clearTopOf(host?.element ?? null);

  const overlay =
    stage && host && levels
      ? createPortal(
          <ChartOverlay data-testid="chart-alerts-overlay" ref={rail ? undefined : layOut}>
            {shown.map((alert) => {
              const y = drag?.alert.id === alert.id ? drag.y : yOf(heldAt(alert));
              if (y === null && !rail) return null;
              const level = words(alert, priceOf(alert));
              const sign = CONDITION_SIGN[alert.condition ?? 'greater_than'];
              const shownPrice = priceWords(priceOf(alert));
              const visit = (element: HTMLElement | null) =>
                element && rail
                  ? rail.holdGuest(alert.id, { element, words: sign, price: priceOf(alert), shownPrice, held: drag?.alert.id === alert.id })
                  : undefined;
              return (
                <ChartMark
                  key={alert.id}
                  as="button"
                  kind="alert"
                  y={rail ? 0 : alertHandleHeight(y ?? 0, pricePane(host), clearTop)}
                  x={rail ? 0 : starts[alert.id]}
                  ref={visit}
                  className={rail ? 'chart-guest' : undefined}
                  title={rail ? level : undefined}
                  data-testid="chart-alert-line"
                  data-alert-id={alert.id}
                  data-price={priceOf(alert)}
                  data-status={alert.status}
                  data-dragging={drag?.alert.id === alert.id || undefined}
                  disabled={busy || replaying}
                  aria-label={t(onOpen ? 'Chart alert handle opens' : 'Chart alert handle', { level })}
                  onPointerDown={(event) => onDown(event, alert)}
                  onPointerMove={carry}
                  onPointerUp={(event) => {
                    carried.current = letGo(event);
                  }}
                  onPointerCancel={onCancel}
                  onLostPointerCapture={onCancel}
                  onClick={() => {
                    if (!carried.current) onOpen?.(alert);
                    carried.current = false;
                  }}
                >
                  {rail ? (
                    <>
                      <span className="chart-guest-rule">
                        <Bell size={10} aria-hidden /> {sign}
                      </span>
                      <span>{shownPrice}</span>
                    </>
                  ) : (
                    level
                  )}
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
