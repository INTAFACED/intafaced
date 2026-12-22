import { Pane, PaneEmpty, Stats, type Stat } from '@intafaced/ui/app';
import { num } from '../../../data/figures';
import { marketName } from '../../../data/market-name';
import type { VenueFill } from '../venue-api';
import { Amount, Percent, Unknown, centsText, trendOf } from '../screen/records/figures';
import type { Filled, Waiting } from './orders-records-math';
import { recordsCopy } from '../screen/records/records-copy';
import { ordersRecordsCopy } from './orders-records-copy';

/** External: What is waiting and what traded, at a glance; on one order's page it names no market, so a missing order gives nothing away. */
export function OrdersStrip({ waiting, filled, named }: { waiting: Waiting | null; filled: Filled | null; named: boolean }) {
  const { t } = ordersRecordsCopy.useCopy();
  const items: Stat[] = [
    {
      key: 'open',
      label: t('open'),
      value: waiting === null ? <Unknown /> : num.count(waiting.count),
      sub: waiting === null ? undefined : t('openSub', { buys: num.count(waiting.buys), sells: num.count(waiting.sells) }),
    },
    { key: 'waiting', label: t('waiting'), value: <Amount value={waiting?.notional} />, sub: t('waitingSub') },
    {
      key: 'closest',
      label: t('closest'),
      value: waiting?.closest ? <Percent value={waiting.closest.gap} /> : <Unknown />,
      sub:
        waiting === null
          ? undefined
          : waiting.closest
            ? named
              ? t('closestSub', { symbol: marketName(waiting.closest.symbol) })
              : t('closestMoves')
            : waiting.unpriced > 0
              ? undefined
              : t('closestNone'),
    },
    {
      key: 'filled',
      label: t('filled'),
      value: filled === null ? <Unknown /> : num.count(filled.count),
      sub: filled?.volume ? t('filledSub', { volume: centsText(filled.volume) }) : undefined,
    },
    { key: 'fees', label: t('fees'), value: <Amount value={filled?.fees} asset={filled?.feeAsset ?? ''} />, sub: t('feesSub') },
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
    <section className="rec-strip" aria-label={t('strip')}>
      <Stats items={items} label={t('strip')} />
    </section>
  );
}

export function OrdersSideIdle({
  waiting,
  fills,
  sideWord,
  connected = true,
}: {
  waiting: Waiting | null;
  fills: readonly VenueFill[] | null;
  sideWord: (side: 'buy' | 'sell') => string;
  connected?: boolean;
}) {
  const { t } = ordersRecordsCopy.useCopy();
  const c = recordsCopy.useCopy().t;
  const latest = fills === null ? null : [...fills].sort((a, b) => Date.parse(b.filledAt) - Date.parse(a.filledAt)).slice(0, 10);
  return (
    <div className="rec-side-idle">
      <Pane title={t('byMarket')} level={2}>
        {!connected ? (
          <PaneEmpty>{c('noWallet')}</PaneEmpty>
        ) : waiting === null ? null : waiting.bySymbol.length === 0 ? (
          <PaneEmpty>{t('byMarketNone')}</PaneEmpty>
        ) : (
          <ul className="rec-list">
            {waiting.bySymbol.map((m) => (
              <li key={m.symbol}>
                <span className="rec-list-name">
                  {marketName(m.symbol)} <small>{t('orders', { count: num.count(m.count) })}</small>
                </span>
                <span className="rec-list-figure">
                  <Amount value={m.notional} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </Pane>
      <Pane title={t('lastFills')} level={2}>
        {!connected ? (
          <PaneEmpty>{c('noWallet')}</PaneEmpty>
        ) : latest === null ? null : latest.length === 0 ? (
          <PaneEmpty>{t('lastFillsNone')}</PaneEmpty>
        ) : (
          <ul className="rec-list">
            {latest.map((f) => (
              <li key={f.fillId} data-trend={trendOf(f.realisedPnl)}>
                <span className="rec-list-name">
                  {marketName(f.symbol)}{' '}
                  <small>{t('fillLine', { side: sideWord(f.side), amount: num.exact(f.amount), price: num.exact(f.price) })}</small>
                </span>
                <span className="rec-list-figure">{f.realisedPnl === null ? null : <Amount value={f.realisedPnl} asset="" signed />}</span>
              </li>
            ))}
          </ul>
        )}
      </Pane>
    </div>
  );
}
