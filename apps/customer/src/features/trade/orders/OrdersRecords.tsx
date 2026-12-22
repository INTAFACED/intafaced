import { useState, type ReactNode } from 'react';
import { Pane, PaneEmpty, Stats, type Stat } from '@intafaced/ui/app';
import { usePolled } from '../../protocol';
import { fmtAmount } from '../../../data/format';
import { displayAmount } from '../../../shared/money';
import type { VenueBestPrices, VenueFill, VenueUp } from '../venue-api';
import { VENUE_POLL_MS } from '../venue/poll';
import { WalletBar, useVenueAccount, useVenueApi, word } from '../venue/VenueKit';
import { venueCopy } from '../venue/venue-copy';
import { RecordsFrame } from '../screen/records/RecordsFrame';
import { VenueRecords } from '../screen/records/VenueRecords';
import { Amount, Percent, trendOf } from '../screen/records/figures';
import { recordsCopy } from '../screen/records/records-copy';
import { VenueOrdersPanel, type OrdersLayout } from './VenueOrders';
import { useVenueOrdersTitle } from './venue-orders-address';
import { filledOf, waitingOf, type Waiting } from './orders-records-math';
import { ordersRecordsCopy } from './orders-records-copy';

type T = ReturnType<typeof ordersRecordsCopy.useCopy>['t'];

export default function OrdersRecords({ path, order, off }: { path: string; order: string | null; off: ReactNode }) {
  const title = useVenueOrdersTitle(path);
  return (
    <VenueRecords room="orders" off={off}>
      {({ owner, status }) => <Owned path={path} order={order} owner={owner} status={status} title={title} />}
    </VenueRecords>
  );
}

function useBestPrices(symbols: readonly string[]): Map<string, VenueBestPrices> | null {
  const venue = useVenueApi();
  const list = [...new Set(symbols)].sort();
  const read = usePolled<VenueBestPrices[]>(
    async (signal) => {
      const all = await Promise.all(list.map((symbol) => venue.bestPrices(symbol, signal)));
      return { ok: true, data: all.flatMap((r) => (r.ok ? [r.data.value] : [])) };
    },
    `records-best:${list.join(',')}`,
    VENUE_POLL_MS,
  );
  return read.data === null ? null : new Map(read.data.map((p) => [p.symbol, p]));
}

function Owned({
  path,
  order,
  owner,
  status,
  title,
}: {
  path: string;
  order: string | null;
  owner: string | null;
  status: VenueUp;
  title: string;
}) {
  const { t } = ordersRecordsCopy.useCopy();
  const c = recordsCopy.useCopy().t;
  const [side, setSide] = useState<HTMLElement | null>(null);
  const account = useVenueAccount(owner);
  const open = account.openOrders.data?.value ?? null;
  const fills = account.fills.data?.value ?? null;
  const prices = useBestPrices(open?.map((o) => o.symbol) ?? []);
  const pricesOf = (symbol: string) => prices?.get(symbol);
  const waiting = open === null ? null : waitingOf(open, pricesOf);
  const filled = fills === null ? null : filledOf(fills);
  const detail = order !== null;
  const layout: OrdersLayout = { side, chosen: order, pricesOf };
  const stats: Stat[] = [
    {
      key: 'open',
      label: t('open'),
      value: waiting === null ? '—' : String(waiting.count),
      sub: waiting === null ? undefined : t('openSub', { buys: String(waiting.buys), sells: String(waiting.sells) }),
    },
    { key: 'waiting', label: t('waiting'), value: <Amount value={waiting?.notional} />, sub: t('waitingSub') },
    {
      key: 'closest',
      label: t('closest'),
      value: waiting?.closest ? <Percent value={waiting.closest.gap} /> : '—',
      sub:
        waiting === null ? undefined : waiting.closest && !detail ? t('closestSub', { symbol: waiting.closest.symbol }) : t('closestNone'),
    },
    {
      key: 'filled',
      label: t('filled'),
      value: filled === null ? '—' : String(filled.count),
      sub: filled?.volume ? t('filledSub', { volume: `${fmtAmount(filled.volume, { places: 2, fixed: true })} USDC` }) : undefined,
    },
    {
      key: 'fees',
      label: t('fees'),
      value: <Amount value={filled?.fees} asset={filled?.feeAsset ?? ''} />,
      sub: t('feesSub'),
    },
    {
      key: 'realised',
      label: t('realised'),
      value: <Amount value={filled?.realised} signed />,
      trend: trendOf(filled?.realised),
      sub: t('realisedSub'),
    },
    { key: 'maker', label: t('maker'), value: <Percent value={filled?.makerShare} />, sub: t('makerSub') },
  ];
  return (
    <RecordsFrame
      room="orders"
      title={title}
      sub={c('from', { venue: status.venue.displayName })}
      side={
        <div className="rec-side" ref={setSide}>
          {detail ? null : (
            <div className="rec-side-idle">
              <Pane title={t('byMarket')} level={2}>
                <ByMarket waiting={waiting} t={t} />
              </Pane>
              <Pane title={t('lastFills')} level={2}>
                <LastFills fills={fills} t={t} />
              </Pane>
            </div>
          )}
          <div className="rec-wallet">
            <WalletBar />
          </div>
        </div>
      }
    >
      {owner ? (
        <section className="rec-strip" aria-label={t('strip')}>
          <Stats items={stats} label={t('strip')} />
        </section>
      ) : null}
      <div className="rec-fill rec-orders">
        <VenueOrdersPanel path={path} owner={owner} status={status} order={order} records={layout} />
      </div>
    </RecordsFrame>
  );
}

function ByMarket({ waiting, t }: { waiting: Waiting | null; t: T }) {
  if (waiting === null) return null;
  if (waiting.bySymbol.length === 0) return <PaneEmpty>{t('byMarketNone')}</PaneEmpty>;
  return (
    <ul className="rec-closest">
      {waiting.bySymbol.map((m) => (
        <li key={m.symbol}>
          <strong>{m.symbol}</strong>
          <small>{m.count === 1 ? t('order') : t('orders', { count: String(m.count) })}</small>
          <Amount value={m.notional} />
        </li>
      ))}
    </ul>
  );
}

function LastFills({ fills, t }: { fills: readonly VenueFill[] | null; t: T }) {
  const v = venueCopy.useCopy().t;
  if (fills === null) return null;
  if (fills.length === 0) return <PaneEmpty>{t('lastFillsNone')}</PaneEmpty>;
  const latest = [...fills].sort((a, b) => Date.parse(b.filledAt) - Date.parse(a.filledAt)).slice(0, 8);
  return (
    <ul className="rec-closest">
      {latest.map((f) => (
        <li key={f.fillId} data-trend={trendOf(f.realisedPnl)}>
          <strong>{f.symbol}</strong>
          <small>{t('fillLine', { side: word(v, 'side', f.side), amount: displayAmount(f.amount), price: displayAmount(f.price) })}</small>
          <span>{f.realisedPnl === null ? '' : <Amount value={f.realisedPnl} asset="" signed />}</span>
        </li>
      ))}
    </ul>
  );
}
