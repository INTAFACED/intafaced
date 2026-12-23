import { useMemo, useState, type ReactNode } from 'react';
import { Coin, ErrLine, Key, Pane, PaneEmpty, PaneRow, Stats, TextKey, type Stat } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/ticket.css';
import { OffReference } from '../../../../shared/OffReference';
import { marketName, num, offReference, useVenueSparklines, useVenueTickers } from '../../../../data';
import { dec, str, times } from '../../../../data/decimal';
import { UNKNOWN } from '../../../../data/format';
import { MarketSpark } from '../../../../shared/MarketSpark';
import { usePolled } from '../../../protocol';
import { useAccountMode } from '../../account/AccountMode';
import type { VenueBalance, VenueOrder, VenueUp } from '../../venue-api';
import type { Conversion, ConvertPair } from '../../venue-convert-api';
import { useVenueAccount, useVenueApi } from '../../venue/VenueKit';
import { venueConvertCopy } from '../convert/venue-convert-copy';
import { useConvertApi } from '../convert/venue-conversion';
import { useOwnFigures } from '../own-figures';
import { SheetState } from '../sheet-parts';
import { coinNameOf, venueTradeCopy } from './copy';
import { inUnit, useStamp } from './figures';
import { cents, freeOf, inOrder, PAY, PERP_CASH, units } from './math';
import { ACTIVITY_HREF, LinkedLegs } from './steps';
import { CancelKey, isOpen, Listed, merged, Orders, POLL_MS, sum, THIRTY_DAYS_MS, useCancel, type Cancel } from './TradePage';
import { futuresFree } from './use-move-to-spot';
import { PracticeMark } from '../../../../shared/PracticeMark';

type OpenCoin = (coin?: string) => void;
export type Verb = 'buy' | 'sell' | 'convert';
const VERB = { buy: 'Buy', sell: 'Sell', convert: 'Convert' } as const;

export function TradeDesk({
  owner,
  status,
  pairs,
  chosen,
  onOpen,
  verb,
  market,
  hours,
  shown,
}: {
  owner: string | null;
  status: VenueUp;
  pairs: readonly ConvertPair[];
  chosen: string | null;
  onOpen: OpenCoin;
  verb: Verb;
  market: ReactNode;
  hours: ReactNode;
  shown: string | null;
}) {
  const { t } = venueTradeCopy.useCopy();
  if (!owner)
    return (
      <>
        <DeskPrices pairs={pairs} balances={null} chosen={chosen} shown={shown} onOpen={onOpen} verb={verb} />
        {market}
        <Pane title={t('Your orders')} testId="trade-empty">
          <PaneEmpty>{t('Connect to see orders')}</PaneEmpty>
        </Pane>
        {hours}
      </>
    );
  return (
    <OwnedDesk owner={owner} status={status} pairs={pairs} chosen={chosen} onOpen={onOpen} verb={verb} market={market} hours={hours} />
  );
}

function OwnedDesk({
  owner,
  status,
  pairs,
  chosen,
  onOpen,
  verb,
  market,
  hours,
}: {
  owner: string;
  status: VenueUp;
  pairs: readonly ConvertPair[];
  chosen: string | null;
  onOpen: OpenCoin;
  verb: Verb;
  market: ReactNode;
  hours: ReactNode;
}) {
  const { t } = venueTradeCopy.useCopy();
  const convert = useConvertApi();
  const venue = useVenueApi();
  const account = useVenueAccount(owner);
  const placed = usePolled((signal) => venue.orderHistory(owner, { limit: '20' }, signal), `trade-orders:${owner}`, POLL_MS);
  const history = usePolled((signal) => convert.history(owner, signal), `trade-conversions:${owner}`, POLL_MS);
  const cancel = useCancel(owner, status, () => {
    account.openOrders.reload();
    placed.reload();
    history.reload();
  });
  const open = account.openOrders.data?.value ?? null;
  const orders = useMemo(() => merged(open, placed.data?.orders ?? null), [open, placed.data]);
  const conversions = history.data?.conversions ?? null;
  const balances = account.balances.failure ? null : (account.balances.data?.value ?? null);
  const empty = orders?.length === 0 && conversions?.length === 0;
  return (
    <>
      <AccountStrip owner={owner} account={account} open={open} conversions={conversions} />
      <DeskPrices pairs={pairs} balances={balances} chosen={chosen} onOpen={onOpen} verb={verb} />
      {market}
      {empty ? (
        <Pane
          title={
            <>
              {t('Your orders')}
              <PracticeMark />
            </>
          }
          testId="trade-empty"
        >
          <PaneEmpty>
            <strong>{t('No orders')}</strong> {t('Nothing made')}
          </PaneEmpty>
        </Pane>
      ) : (
        <Pane
          flush
          title={
            <>
              {t('Your orders')}
              <PracticeMark />
            </>
          }
          count={t('Open first')}
          tools={
            <a className="app-link" href={ACTIVITY_HREF}>
              {t('Open in Activity')}
            </a>
          }
          testId="trade-orders"
        >
          <Listed
            rows={orders}
            failed={placed.failure !== null || account.openOrders.failure !== null}
            label={t('Your orders')}
            unread={t('Orders unread')}
            onRetry={() => {
              placed.reload();
              account.openOrders.reload();
            }}
            none={t('Orders show here')}
          >
            {(rows) => <Orders rows={rows} cancel={cancel} />}
          </Listed>
          {cancel.said ? <p className="tk-said">{cancel.said}</p> : null}
        </Pane>
      )}
      <PaneRow cols="minmax(0, 1.25fr) minmax(0, 1fr)">
        <DeskConversions read={history} rows={conversions} />
        <DeskWaiting rows={conversions} open={open} pairs={pairs} cancel={cancel} />
      </PaneRow>
      {hours}
      {cancel.review}
    </>
  );
}

function AccountStrip({
  owner,
  account,
  open,
  conversions,
}: {
  owner: string;
  account: ReturnType<typeof useVenueAccount>;
  open: readonly VenueOrder[] | null;
  conversions: readonly Conversion[] | null;
}) {
  const { t } = venueTradeCopy.useCopy();
  const { own } = useOwnFigures();
  const mode = useAccountMode(owner);
  const [since] = useState(() => Date.now() - THIRTY_DAYS_MS);
  const held = account.balances.failure ? null : (account.balances.data?.value ?? null);
  const spotFree = freeOf(held, PAY);
  const futures = futuresFree(mode, held);
  const spot = held?.find((b) => b.asset === PAY) ?? null;
  const perps =
    (mode.state === 'known' ? mode.read.perps : null)?.find((b) => b.asset === PAY) ?? held?.find((b) => b.asset === PERP_CASH) ?? null;
  const count = (n: number | null) => (n === null ? UNKNOWN : num.count(n));
  const recent = conversions?.filter((c) => c.state !== 'resting' && Date.parse(c.filledAt ?? c.acceptedAt) >= since).length ?? null;
  if (held === null && account.balances.failure)
    return (
      <Pane label={t('Trading account')} testId="trade-account">
        <ErrLine
          action={
            <Key variant="quiet" onClick={account.balances.reload}>
              {t('Try again')}
            </Key>
          }
        >
          {t('Balances unread')}
        </ErrLine>
      </Pane>
    );
  const items: Stat[] = [
    {
      key: 'spot',
      label: t('Spot available'),
      value: held === null ? UNKNOWN : `${own(cents(spotFree))} ${PAY}`,
      testId: 'trade-spot-free',
    },
    ...(futures === null
      ? []
      : [
          { key: 'futures', label: t('Futures available'), value: `${own(cents(futures))} ${PAY}` },
          { key: 'free', label: t('Available to trade'), value: `${own(cents(sum(spotFree, futures)))} ${PAY}` },
        ]),
    {
      key: 'locked',
      label: t('Set aside short'),
      value: held === null ? UNKNOWN : `${own(cents(sum(spot?.lockedBy?.inOrders ?? spot?.locked, perps?.lockedBy?.inOrders)))} ${PAY}`,
    },
    { key: 'open', label: t('Open orders'), value: count(open?.filter(isOpen).length ?? null) },
    { key: 'converted', label: t('Conversions, 30 days'), value: count(recent) },
  ];
  return (
    <Pane label={t('Trading account')} testId="trade-account">
      <div className="tk-strip">
        <Stats items={items} label={t('Trading account')} />
      </div>
    </Pane>
  );
}

export function DeskPrices({
  pairs,
  balances,
  chosen,
  onOpen,
  verb,
  visitor = false,
  shown = chosen,
}: {
  pairs: readonly Pick<ConvertPair, 'symbol' | 'base' | 'quote'>[];
  balances: readonly VenueBalance[] | null;
  chosen: string | null;
  onOpen: OpenCoin;
  verb: Verb;
  visitor?: boolean;
  shown?: string | null;
}) {
  const { t } = venueTradeCopy.useCopy();
  const { hidden, own } = useOwnFigures();
  const tickers = useVenueTickers();
  const rows = tickers.status === 'ready' ? tickers.data.value : null;
  const listed = pairs.filter((p) => p.quote === PAY);
  const coins = inOrder(listed.map((p) => p.base));
  const symbols = coins.map((base) => listed.find((p) => p.base === base)?.symbol ?? '');
  const lines = useVenueSparklines(symbols);
  if (coins.length === 0) return null;
  return (
    <Pane flush title={t('Prices')} count={t('Against USDC', { asset: PAY })} sub={t('Pick a coin to trade it')} testId="trade-prices">
      <table className="tk-table tk-table--prices" aria-label={t('Prices')}>
        <thead>
          <tr>
            <th scope="col">{t('Coin')}</th>
            <th scope="col">{t('Price, USDC', { asset: PAY })}</th>
            <th scope="col">{t('24 h')}</th>
            <th scope="col">{t('Day range')}</th>
            <th scope="col">{t('Day trend')}</th>
            <th scope="col">{t('Day volume')}</th>
            {visitor ? null : (
              <>
                <th scope="col">{t('You have')}</th>
                <th scope="col">{t('Value')}</th>
              </>
            )}
            <th scope="col">
              <span className="app-sr">{t(VERB[verb])}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {coins.map((base, i) => {
            const symbol = symbols[i]!;
            const ticker = rows?.[symbol];
            const price = ticker?.last ?? ticker?.mark ?? null;
            const change = ticker?.changePct ?? null;
            const trend = num.trend(change);
            const name = coinNameOf(base, t);
            const held = balances?.find((b) => b.asset === base)?.total ?? null;
            const amount = units(held);
            const mark = dec(price);
            const value = amount === null || mark === null || amount === 0n ? null : str(times(mark, amount));
            const line = lines.status === 'ready' ? lines.data[symbol] : undefined;
            const picked = chosen === base;
            return (
              <tr key={base} aria-current={shown === base || undefined} data-picked={picked || undefined}>
                <th scope="row">
                  <span className="tk-coin">
                    <Coin asset={base} />
                    <b>{marketName(base)}</b>
                    {name ? <small>{name}</small> : null}
                  </span>
                </th>
                <td className="app-num">
                  {price === null ? UNKNOWN : num.price(price)} <OffReference off={offReference(price, ticker?.index)} />
                </td>
                <td className="app-num" data-trend={trend === 'flat' ? undefined : trend}>
                  {change === null ? UNKNOWN : num.percent(change)}
                </td>
                <td>
                  <DayRange
                    low={ticker?.low ?? line?.low ?? null}
                    high={ticker?.high ?? line?.high ?? null}
                    last={price}
                    reading={tickers.status === 'loading' || lines.status === 'loading'}
                  />
                </td>
                <td className="tk-spark">
                  {line ? (
                    <MarketSpark points={line.closes} times={line.times} opening={line.opening} trend={trend === 'flat' ? 'flat' : trend} />
                  ) : null}
                </td>
                <td className="app-num">{ticker?.quoteVolume ? num.volume(ticker.quoteVolume, PAY) : UNKNOWN}</td>
                {visitor ? null : (
                  <>
                    <td className="app-num">
                      <span data-testid="trade-have" data-asset={base} data-total={hidden ? undefined : (held ?? '')}>
                        {balances === null
                          ? UNKNOWN
                          : own(held === null || amount === 0n ? t('None') : `${num.coin(held)} ${marketName(base)}`)}
                      </span>
                    </td>
                    <td className="app-num">{hidden && balances !== null ? own('') : value === null ? UNKNOWN : num.money(value)}</td>
                  </>
                )}
                <td>
                  <TextKey label={t('Trade named', { coin: marketName(base) })} onPress={() => onOpen(base)}>
                    {picked ? t('In the ticket') : t(VERB[verb])}
                  </TextKey>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Pane>
  );
}

function DayRange({ low, high, last, reading }: { low: string | null; high: string | null; last: string | null; reading: boolean }) {
  const { t } = venueTradeCopy.useCopy();
  const lo = dec(low),
    hi = dec(high),
    at = dec(last);
  if (lo === null || hi === null || hi < lo) return <span className="app-t2">{reading ? UNKNOWN : t('Not known')}</span>;
  // A coin that kept one price all day has a range with no width, so its mark stands in the middle.
  const place = at === null ? null : hi === lo ? 50 : Number(((at - lo) * 1000n) / (hi - lo)) / 10;
  return (
    <span className="tk-range" role="img" aria-label={t('Day range words', { low: num.price(low), high: num.price(high) })}>
      {place === null ? null : <i style={{ insetInlineStart: `${Math.min(100, Math.max(0, place))}%` }} />}
    </span>
  );
}

const DESK_CONVERSIONS_SHOWN = 12;

function DeskConversions({ read, rows }: { read: { failure: unknown; reload: () => void }; rows: readonly Conversion[] | null }) {
  const { t } = venueTradeCopy.useCopy();
  const vt = venueConvertCopy.useCopy().t;
  const { own } = useOwnFigures();
  const time = useStamp();
  const [since] = useState(() => Date.now() - THIRTY_DAYS_MS);
  const recent =
    rows?.filter((c) => c.state !== 'resting' && Date.parse(c.filledAt ?? c.acceptedAt) >= since).slice(0, DESK_CONVERSIONS_SHOWN) ?? null;
  return (
    <Pane
      flush
      title={
        <>
          {t('Recent conversions')}
          <PracticeMark />
        </>
      }
      count={t('Last 30 days')}
      tools={
        <a className="app-link" href={ACTIVITY_HREF}>
          {t('Open in Activity')}
        </a>
      }
      testId="cvt-recent"
    >
      <Listed
        rows={recent}
        failed={read.failure !== null}
        label={t('Recent conversions')}
        unread={vt('Recent unread')}
        onRetry={read.reload}
        none={t('No conversions')}
      >
        {(shown) => (
          <table className="tk-table" aria-label={t('Recent conversions')}>
            <thead>
              <tr>
                <th scope="col">{t('Time')}</th>
                <th scope="col">{t('You paid')}</th>
                <th scope="col">{t('You got')}</th>
                <th scope="col">{t('Status')}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((c) => (
                <tr
                  key={c.actionKey}
                  data-testid="cvt-recent-row"
                  data-key={c.actionKey}
                  data-client-id={c.venueClientOrderId ?? ''}
                  data-state={c.state}
                >
                  <td className="app-t2">
                    <span data-cell="time">{time(c.filledAt ?? c.acceptedAt)}</span>
                  </td>
                  <td className="app-num">
                    <span data-cell="paid">{inUnit(c.paid.amount, c.paid.asset, own)}</span>
                    {c.legs ? <LinkedLegs own={own} legs={c.legs} testId="cvt-recent-legs" /> : null}
                  </td>
                  <td className="app-num">
                    <span data-cell="received">{inUnit(c.received.amount, c.received.asset, own)}</span>
                  </td>
                  <td className="app-t2">{vt(`state_${c.state}` as const)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Listed>
    </Pane>
  );
}

function DeskWaiting({
  rows,
  open,
  pairs,
  cancel,
}: {
  rows: readonly Conversion[] | null;
  open: readonly VenueOrder[] | null;
  pairs: readonly ConvertPair[];
  cancel: Cancel;
}) {
  const { t } = venueTradeCopy.useCopy();
  const { own } = useOwnFigures();
  const tickers = useVenueTickers();
  const now = (symbol: string) => {
    const ticker = tickers.status === 'ready' ? tickers.data.value[symbol] : undefined;
    return ticker?.last ?? ticker?.mark ?? null;
  };
  const resting = rows?.filter((c) => c.state === 'resting') ?? null;
  return (
    <Pane
      flush
      title={
        <>
          {t('Waiting limit converts')}
          <PracticeMark />
        </>
      }
      count={resting === null ? undefined : num.count(resting.length)}
      testId="cvt-waiting"
    >
      {resting === null ? (
        <SheetState kind="loading" rows={1} label={t('Waiting limit converts')} />
      ) : resting.length === 0 ? (
        <PaneEmpty>{t('No limit converts')}</PaneEmpty>
      ) : (
        <table className="tk-table" aria-label={t('Waiting limit converts')}>
          <thead>
            <tr>
              <th scope="col">{t('Convert')}</th>
              <th scope="col">{t('Waits for')}</th>
              <th scope="col">
                <span className="app-sr">{t('Cancel')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {resting.map((c) => {
              const order = open?.find((o) => o.venueClientOrderId !== null && o.venueClientOrderId === c.venueClientOrderId) ?? null;
              const base = marketName(c.side === 'buy' ? c.to : c.from);
              const said = { base, sign: c.side === 'buy' ? '≤' : '≥', price: num.exactPrice(c.limitPrice) };
              const live = now(pairs.find((p) => p.symbol === c.market)?.symbol ?? c.market);
              const held = order ? inUnit(order.locked, order.lockedAsset, own) : null;
              return (
                <tr key={c.actionKey} data-testid="cvt-waiting-row" data-client-id={c.venueClientOrderId ?? ''}>
                  <td>
                    {t('Convert {amount} to {to}', { amount: held ?? marketName(c.from), to: marketName(c.to) })}
                    {held ? <small className="tk-note">{t('Set aside until', { amount: held })}</small> : null}
                  </td>
                  <td className="app-num">
                    {live === null ? t('Waits for {price}', said) : t('Waits for now', { ...said, now: num.price(live) })}
                  </td>
                  <td>
                    {cancel.can(c.venueClientOrderId) ? (
                      <CancelKey
                        cancel={cancel}
                        order={{ symbol: c.market, side: c.side, venueClientOrderId: c.venueClientOrderId }}
                        row={order}
                        label={t('Cancel')}
                      />
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Pane>
  );
}
