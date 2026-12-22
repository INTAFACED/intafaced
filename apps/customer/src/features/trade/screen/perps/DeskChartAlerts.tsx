import { useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Bell } from 'lucide-react';
import { Button } from '@intafaced/ui/lit';
import { useAppProduct } from '@intafaced/ui/product';
import { useSession } from '../../../session';
import type { ApiClient } from '../../../../shared/api';
import { pricePane, type CrosshairPoint } from '../../../../shared/chart-overlay';
import { useChartPart } from '../../../../shared/chart-part';
import { displayAmount } from '../../../../shared/money';
import { useEventListener } from '../../../../shared/outside';
import type { VenueMarket } from '../../venue-api';
import { AlertLevels } from '../../../charts';
import { alertsOnVenueMarket } from '../../../charts';
import type { ChartHost } from '../../../charts';
import { venuePriceAt } from '../futures/chart-price';
import { deskAlertsCopy } from './alerts-copy';
import { closeSavedNotice, editDeskAlert, openDeskAlert } from './alerts-open';
import { useDeskAlerts } from './desk-alerts-read';

interface Props {
  host: ChartHost | null;
  market: VenueMarket;
  levels: boolean;
}

export function DeskChartAlerts(props: Props) {
  const { api, userId } = useSession();
  const desktop = useAppProduct() === 'desktop';
  return (
    <>
      {userId ? <SignedIn {...props} api={api} userId={userId} /> : null}
      {desktop && props.host ? <PointerBell host={props.host} market={props.market} /> : null}
    </>
  );
}

const legendsOf = (plot: HTMLElement) => [...(plot.closest('.chart-body')?.querySelectorAll('.volume-line') ?? [])];

function SignedIn({ host, market, levels, api, userId }: Props & { api: ApiClient; userId: string }) {
  const { data, reload } = useDeskAlerts(api, userId);
  const shown = useMemo(() => (data ? alertsOnVenueMarket(data.items, market.symbol, userId) : []), [data, market.symbol, userId]);
  return (
    <AlertLevels
      host={host}
      market={{ quote: market.quoteAsset, tickSize: market.tickSize }}
      shown={shown}
      reload={reload}
      levels={levels}
      listed={false}
      legendsOf={legendsOf}
      priceWords={displayAmount}
      onOpen={editDeskAlert}
      onHold={closeSavedNotice}
    />
  );
}

interface Listening {
  host: ChartHost;
  follow: (param: CrosshairPoint) => void;
}

function PointerBell({ host, market }: { host: ChartHost; market: VenueMarket }) {
  const { t } = deskAlertsCopy.useCopy();
  const key = useRef<HTMLSpanElement>(null);
  const price = useRef<string | null>(null);
  const stage = host.element.parentElement;
  const hide = () => {
    if (key.current) key.current.hidden = true;
  };
  const follow = (param: CrosshairPoint) => {
    const el = key.current;
    if (!el || !param.point) return;
    const pane = pricePane(host);
    if (param.paneIndex !== undefined && param.paneIndex !== pane.index) return hide();
    const at = venuePriceAt(host.main.coordinateToPrice(param.point.y), market);
    if (!at) return hide();
    price.current = at;
    el.hidden = false;
    el.style.insetBlockStart = `${pane.top + param.point.y}px`;
    el.style.insetInlineEnd = `${host.main.priceScale().width()}px`;
    const words = t('Alert at', { price: displayAmount(at) });
    const button = el.firstElementChild;
    button?.setAttribute('aria-label', words);
    button?.setAttribute('title', words);
  };
  const latest = useRef(follow);
  latest.current = follow;
  useChartPart<ChartHost, Listening>(host, market.symbol, {
    draw: (now, before) => {
      if (before) before.host.chart.unsubscribeCrosshairMove(before.follow);
      if (!now) return null;
      const listening: Listening = { host: now, follow: (param) => latest.current(param) };
      now.chart.subscribeCrosshairMove(listening.follow);
      return listening;
    },
    erase: ({ host: had, follow: heard }) => had.chart.unsubscribeCrosshairMove(heard),
  });
  useEventListener(stage, 'pointerleave', hide);
  useEventListener<PointerEvent>(
    stage,
    'pointerdown',
    (press) => {
      if (!(press.target instanceof Node && key.current?.contains(press.target))) hide();
    },
    true,
  );
  return stage
    ? createPortal(
        <span ref={key} hidden className="pda-at-pointer">
          <Button
            tone="bare"
            className="pda-at-pointer-key"
            tabIndex={-1}
            data-testid="perps-alert-at-pointer"
            onClick={() => {
              if (price.current) openDeskAlert({ symbol: market.symbol, price: price.current });
            }}
          >
            <Bell size={12} aria-hidden />
          </Button>
        </span>,
        stage,
      )
    : null;
}
