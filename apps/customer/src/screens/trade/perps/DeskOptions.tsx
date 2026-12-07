import { useId, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { z } from 'zod';
import { localeDate } from '@intafaced/i18n/display';
import { formatDateTime } from '@intafaced/i18n';
import { Button, EmptyState, Radio, Select, StateBlock, formatAsOf } from '@intafaced/ui/lit';
import { direction, fmtPct, fmtPrice, useVenueTickers, venuePrices } from '../../../data';
import { compareDecimal } from '../../../data/decimal';
import type { VenueMarket } from '../../../features/trade/venue-api';
import { isComplete, isOpen } from '../options/ChainTab';
import { useCheckStatus } from '../options/check';
import { optionsCopy } from '../options/copy';
import { useOptionMarkets, useOptionOrders, useOptionQuotes, useOptionsPolicy } from '../options/data';
import { analyse, utcCalendarDaysUntil, policyGaps, timeLeft, type Right, type Side } from '../options/model';
import { OrdersTab } from '../options/OrdersTab';
import { PayoffResult } from '../options/PayoffResult';
import { RefusedRegion, useFigure } from '../options/shared';
import { BLANK_ENTRY } from '../options/Ticket';
import type { ListedMarket, OptionQuote, OptionsPolicy } from '../rooms/api';
import { useNow } from '../rooms/read';
import { Refusal, WriteNotice } from '../rooms/RoomNotices';
import { fmtAmount, type Loadable } from '../rooms/ui';
import { useRoomWriter } from '../rooms/write';
import { perpsCopy } from './copy';
import { DeskIcon } from './desk-icons';
import { keptSettings, useDeskSettingsRecord } from './desk-settings';
import { OptionTicket, switchSide, useContractName } from './OptionTicket';
import { useLeaving } from './leaving';
import { deskOptionsCopy } from './options-copy';
import './redesign-panels.css';
import './options.css';

/**
 * The desk's Options layout: the redesign's chain and ticket on the options room's own contracts and orders
 * (screens/trade/options). What its panels share is held by the frame: the contract picked and what is typed for it.
 */
export function useDeskOptions() {
  const [contract, setContract] = useState<string | null>(null);
  const [ticket, setTicket] = useState(false);
  const entry = useState(BLANK_ENTRY);
  return { contract, setContract, ticket, setTicket, entry };
}
export type DeskOptions = ReturnType<typeof useDeskOptions>;

/**
 * Opens the ticket on `symbol` for `side`: another contract, or another side, starts on one contract (or the size typed)
 * at its quote's price for that side, the ask to buy and the bid to sell; the same contract and side keep what was typed.
 */
export function openTicket(options: DeskOptions, symbol: string, side: Side, quote: OptionQuote | undefined) {
  const [held, setEntry] = options.entry;
  if (symbol !== options.contract || side !== held.side)
    setEntry({ side, size: held.size === '' ? '1' : held.size, price: (side === 'buy' ? quote?.ask : quote?.bid) ?? '' });
  options.setContract(symbol);
  options.setTicket(true);
}

/** The desk trades paper contracts only: whatever the policy says of live orders, a live contract's ticket stays disabled. */
function paperOnly(policy: Loadable<OptionsPolicy>): Loadable<OptionsPolicy> {
  if (policy.status !== 'ready') return policy;
  return { ...policy, data: { ...policy.data, allowed: { ...policy.data.allowed, liveOptionsOrders: false } } };
}

const VIEWS = ['Chain', 'Returns', 'Orders'] as const;
/**
 * What an options chain panel keeps in its own layout settings, so a layout switch or a reload draws it as it was left: its
 * view, call or put, expiry and strike order. Each panel keeps its own; a value that does not read counts as absent.
 */
const chainKeptSchema = z
  .object({ view: z.enum(VIEWS), right: z.enum(['call', 'put']), day: z.string().max(10).nullable(), falling: z.boolean() })
  .partial()
  .strict();
export type ChainKept = z.infer<typeof chainKeptSchema>;
const keptChain = (value: unknown): ChainKept => {
  const read = chainKeptSchema.safeParse(value);
  return read.success ? read.data : {};
};
const dayOf = (m: ListedMarket) => m.expiryDatetime?.slice(0, 10) ?? null;

/**
 * The options chain on the panel's market: its contracts by strike, highest first, the market's price between them, for
 * the side, type and expiry picked above it; a row opens its order ticket over the desk, on one contract at its quote's
 * price. Beside it, the result at expiry of the order typed, and the person's option orders. A contract with no published
 * terms lists under every type and expiry.
 */
export function OptionChain({
  options,
  under,
  choose,
  bar,
  layer,
  kept,
  keep,
}: {
  options: DeskOptions;
  under: VenueMarket;
  /** Moves the panel's market to the one on this asset. */
  choose: (base: string) => void;
  /** Where the panel's row takes the chain's views. */
  bar: HTMLElement | null;
  layer: React.RefObject<HTMLDivElement | null>;
  /** The view and choices this panel kept in its layout settings (`keptChain` reads them); absent, it starts on the chain. */
  kept?: unknown;
  /** Keeps the view and choices in the panel's layout settings, on every change to them. */
  keep?: (chain: ChainKept) => void;
}) {
  const { t } = deskOptionsCopy.useCopy();
  const { t: o } = optionsCopy.useCopy();
  const policy = useOptionsPolicy();
  const read = useVenueTickers();
  const tickers = useMemo(() => venuePrices(read), [read]);
  const change = tickers.status === 'ready' ? (tickers.data[under.symbol]?.changePct24h ?? null) : null;
  const markets = useOptionMarkets();
  const writer = useRoomWriter();
  const { record } = useDeskSettingsRecord();
  const { check, note } = useCheckStatus(writer, options.contract);
  const [view, setView] = useState<(typeof VIEWS)[number]>(() => keptChain(kept).view ?? 'Chain');
  const keepChain = (next: ChainKept) => keep?.({ ...keptChain(kept), view, ...next });
  const bySymbol = useMemo(() => new Map((markets.status === 'ready' ? markets.data : []).map((m) => [m.symbol, m])), [markets]);
  const symbols = useMemo(() => new Set(bySymbol.keys()), [bySymbol]);
  const orders = useOptionOrders(symbols, view === 'Orders');
  const market = options.contract === null ? null : (bySymbol.get(options.contract) ?? null);
  const quotes = useOptionQuotes(under.baseAsset);
  const pick = (symbol: string) => openTicket(options, symbol, options.entry[0].side, quotes.get(symbol));
  const notice = (
    <>
      <WriteNotice writer={writer} onCheck={(id) => void check(id)} done={o('Request done')} />
      {note ? (
        <p role="status" className="lt-hint">
          {note}
        </p>
      ) : null}
    </>
  );
  const ticket = useLeaving(options.ticket ? market : null);
  return (
    <div className="rd pd-own pdo">
      {bar
        ? createPortal(
            <span className="pdo-views chain-header" role="radiogroup" aria-label={t('Chain view')}>
              <span className="chart-price lt-num">{fmtPrice(under.mark.known ? under.mark.value : null, under.tickSize)}</span>
              {change ? (
                <span className="chart-change lt-num" data-sign={direction(change) ?? undefined}>
                  <DeskIcon name="triangle" />
                  <span>{fmtPct(change)}</span>
                </span>
              ) : null}
              <Choices
                item="chain-tab"
                value={view}
                options={VIEWS.map((one) => [one, t(one)] as const)}
                onPick={(one) => {
                  setView(one);
                  keepChain({ view: one });
                }}
              />
            </span>,
            bar,
          )
        : null}
      {ticket.shown ? null : notice}
      {view === 'Returns' ? (
        <div className="pdo-page">
          <OptionPayoff options={options} />
        </div>
      ) : view === 'Orders' ? (
        <div className="pdo-page">
          <OrdersTab open={orders.open} closed={orders.closed} markets={bySymbol} writer={writer} />
        </div>
      ) : (
        <Chain
          options={options}
          under={under}
          choose={choose}
          markets={markets}
          policy={policy}
          quotes={quotes}
          pick={pick}
          kept={keptChain(kept)}
          keep={keepChain}
        />
      )}
      {ticket.shown ? (
        <OptionTicket
          market={ticket.shown}
          leave={ticket}
          quote={quotes.get(ticket.shown.symbol)}
          policy={paperOnly(policy)}
          writer={writer}
          entry={options.entry}
          startTif={keptSettings(record).orders?.option?.timeInForce}
          layer={layer}
          close={() => options.setTicket(false)}
          notice={notice}
        />
      ) : null}
    </div>
  );
}

function Chain({
  options,
  under,
  choose,
  markets,
  policy,
  quotes,
  pick,
  kept = {},
  keep = () => undefined,
}: {
  options: DeskOptions;
  under: VenueMarket;
  choose: (base: string) => void;
  markets: Loadable<ListedMarket[]>;
  policy: Loadable<OptionsPolicy>;
  /** Each contract's figures, by symbol, when the service has any. */
  quotes: ReadonlyMap<string, OptionQuote>;
  pick: (symbol: string) => void;
  /** Call or put, expiry and strike order as the panel kept them. */
  kept?: ChainKept;
  keep?: (chain: ChainKept) => void;
}) {
  const { t } = deskOptionsCopy.useCopy();
  const { t: o } = optionsCopy.useCopy();
  const now = useNow(30_000);
  const [{ side }, setEntry] = options.entry;
  const [right, setRight] = useState<Right>(kept.right ?? 'call');
  const [day, setDay] = useState<string | null>(kept.day ?? null);
  const [falling, setFalling] = useState(kept.falling ?? true);
  const [shown, setShown] = useState<string | null>(null);
  // Whether the expiry list was last reached by the pointer: Chromium rings a native list on a click as if by keyboard,
  // where the redesign's list, a key, rings only from the keyboard (issue 13829). A key pressed in it brings the ring back.
  const [byPointer, setByPointer] = useState(false);
  // As the redesign's options picture (S02) names it, "Exp Dec 4 (5D)": the year only when it isn't this one's.
  const expiryLabel = (one: string) => {
    const date = formatListDay(one, now);
    const left = utcCalendarDaysUntil(one, now);
    if (left === null || left < 0) return t('Expiry list', { date });
    return left === 0 ? t('Expiry list today', { date }) : t('Expiry list days left', { date, days: String(left) });
  };
  if (markets.status === 'refused') return <RefusedRegion code={markets.code} />;
  if (markets.status === 'loading' || markets.status === 'empty') return <StateBlock kind="loading" rows={3} />;
  if (markets.status === 'error')
    return <Refusal words={{ title: o('Could not load contracts'), body: o('Try again reason') }} onRetry={markets.retry} size="inline" />;
  if (markets.data.length === 0) {
    const gaps = policy.status === 'ready' ? policyGaps(policy.data) : [];
    const why = [...gaps.map((g) => (g === 'settlement' ? o('Blocker settlement') : o('Blocker fixing'))), o('Blocker terms')].join(' ');
    return (
      <div data-lit-empty="inline">
        <EmptyState title={o('No option contract is listed')} body={policy.status === 'ready' ? why : o('Blocker generic')} />
      </div>
    );
  }
  const listed = markets.data.filter((m) => m.base === under.baseAsset);
  if (listed.length === 0)
    return (
      <div className="scan-empty">
        <p>{t('None on base', { base: under.baseAsset })}</p>
        <div className="scan-chips">
          {[...new Set(markets.data.map((m) => m.base))].sort().map((base) => (
            <Button key={base} tone="bare" className="scan-chip" aria-label={t('Show base', { base })} onClick={() => choose(base)}>
              {base}
            </Button>
          ))}
        </div>
      </div>
    );
  const days = [...new Set(listed.flatMap((m) => dayOf(m) ?? []))].sort();
  const expiry = day !== null && days.includes(day) ? day : (days[0] ?? null);
  const rows = listed
    .filter((m) => (m.optionType ?? right) === right && (dayOf(m) ?? expiry) === expiry)
    .sort((a, b) => {
      if (!a.strike || !b.strike) return Number(!a.strike) - Number(!b.strike);
      return (compareDecimal(a.strike, b.strike) ?? 0) * (falling ? -1 : 1);
    });
  const mark = under.mark.known ? under.mark.value : null;
  const before = rows.findIndex((m) => !m.strike || compareDecimal(m.strike, mark) === (falling ? -1 : 1));
  const at = before === -1 ? rows.length : before;
  const line = (m: ListedMarket) => (
    <ChainRow
      key={m.symbol}
      market={m}
      quote={quotes.get(m.symbol)}
      side={side}
      now={now}
      picked={options.contract === m.symbol}
      shown={shown === m.symbol}
      setShown={setShown}
      pick={pick}
    />
  );
  return (
    <>
      <div className="lo-chain-controls">
        <Pair
          label={o('Buy or sell')}
          value={side}
          options={[
            ['buy', o('Buy')],
            ['sell', o('Sell')],
          ]}
          onPick={(next) =>
            setEntry((held) => switchSide(held, next, options.contract === null ? undefined : quotes.get(options.contract)))
          }
        />
        <Pair
          label={o('Call or put')}
          value={right}
          options={[
            ['call', o('Call')],
            ['put', o('Put')],
          ]}
          onPick={(next) => {
            setRight(next);
            keep({ right: next });
          }}
        />
        <span
          className="lo-select-wrap"
          data-pointer={byPointer || undefined}
          onPointerDown={() => setByPointer(true)}
          onKeyDown={() => setByPointer(false)}
          onBlur={() => setByPointer(false)}
        >
          <Select
            label={o('Expiry')}
            value={expiry ?? ''}
            options={days.map((one) => ({ value: one, label: expiryLabel(one) }))}
            onChange={(next) => {
              setDay(next);
              keep({ day: next });
            }}
          />
          <span className="lo-select-size" aria-hidden="true">
            {expiry === null ? '' : expiryLabel(expiry)}
          </span>
          <span className="lo-select-chev">
            <DeskIcon name="chevron" />
          </span>
        </span>
      </div>
      <div className="chain-table" role="table" aria-label={o('Option contracts')}>
        <div className="chain-head" role="row">
          <span className="chain-cell" role="columnheader" />
          <span className="chain-cell" role="columnheader" aria-sort={falling ? 'descending' : 'ascending'}>
            <Button
              tone="bare"
              className="pdo-sort"
              data-falling={falling || undefined}
              aria-label={t('Sort strikes')}
              onClick={() => {
                setFalling(!falling);
                keep({ falling: !falling });
              }}
            >
              {o('Strike')} <DeskIcon name="sortUp" />
            </Button>
          </span>
          {CHAIN_FIGURES.map(([short, full]) => (
            <span key={short} className="chain-cell" role="columnheader">
              <span className="pdo-head-full">{t(full)}</span>
              <span className="pdo-head-short" aria-hidden="true">
                {t(short)}
              </span>
            </span>
          ))}
          <span className="chain-cell" role="columnheader">
            {t(side === 'buy' ? 'Ask' : 'Bid')}
          </span>
        </div>
        {rows.slice(0, at).map(line)}
        {mark === null ? null : (
          <div className="chain-atm" role="row">
            <span role="cell">
              <Button
                tone="bare"
                className="chain-atm-price lt-num"
                aria-label={t('Underlying price', { price: fmtPrice(mark, under.tickSize) })}
                onClick={(event) => centreOnPrice(event.currentTarget)}
              >
                {fmtPrice(mark, under.tickSize)}
              </Button>
            </span>
          </div>
        )}
        {rows.slice(at).map(line)}
        <QuoteNote quoted={rows.map((m) => quotes.get(m.symbol))} />
      </div>
    </>
  );
}

/**
 * Scrolls the chain so the strikes either side of the underlying's price sit in its middle. The price row sticks to the
 * chain's edge while those strikes are scrolled away, so where it stands now is not where it belongs: its place is the
 * line between the row before it and the row after it.
 */
function centreOnPrice(key: HTMLElement) {
  const row = key.closest('.chain-atm');
  const table = row?.closest('.chain-table');
  if (!row || !table) return;
  const after = row.nextElementSibling;
  const before = row.previousElementSibling;
  const line = after?.classList.contains('chain-row') ? after.getBoundingClientRect().top : before?.getBoundingClientRect().bottom;
  if (line === undefined) return;
  // A phone's chain grows with its strikes and the page scrolls instead: the row after the price comes to the middle.
  if (table.scrollHeight <= table.clientHeight + 1) {
    after?.scrollIntoView({ block: 'center' });
    return;
  }
  const top = table.getBoundingClientRect().top;
  table.scrollTo({ top: table.scrollTop + line - top - table.clientHeight / 2 });
}

/**
 * The chain's figure columns, each named in full as the redesign's options picture (S02, issue 12921) names them, and by
 * its short name only in a chain too narrow for the full one (options.css, `chain` container).
 */
const CHAIN_FIGURES = [
  ['Vol', 'Volume'],
  ['OI', 'Open interest'],
  ['COP', 'Chance of profit'],
  ['Delta', 'Delta'],
] as const;

/**
 * Where the chain's figures come from: an outside market's quotes, named with the time of the latest read, and what any
 * row it doesn't quote shows instead; TEST figures; or no feed at all.
 */
function QuoteNote({ quoted }: { quoted: readonly (OptionQuote | undefined)[] }) {
  const { t } = deskOptionsCopy.useCopy();
  const outside = quoted.flatMap((q) => (q?.quoteSource ? [q.quoteSource] : []));
  const first = outside[0];
  if (first) {
    const latest = outside.reduce((at, s) => (s.at > at ? s.at : at), first.at);
    const missing = quoted.some((q) => q && !q.quoteSource);
    return (
      <p className="pds-note pdo-note" data-testid="perps-options-quote-source">
        {t('Outside quotes', { source: first.name, time: formatDateTime(latest) })}
        {missing ? ` ${t(quoted.some((q) => q?.test) ? 'Some test quotes' : 'Some unquoted', { source: first.name })}` : ''}
        {outside.some((s) => s.stale) ? ` ${t('Some stale', { source: first.name })}` : ''}
      </p>
    );
  }
  return <p className="pds-note pdo-note">{t(quoted.some((q) => q?.test) ? 'Test quotes' : 'No quotes')}</p>;
}

/** An expiry in the chain's list: month and day, with the year only when it isn't the year now (UTC). */
const formatListDay = (day: string, now: number) =>
  localeDate(new Date(day), {
    day: 'numeric',
    month: 'short',
    ...(new Date(day).getUTCFullYear() === new Date(now).getUTCFullYear() ? {} : { year: 'numeric' }),
    timeZone: 'UTC',
  });

/**
 * One choice of a few, as the reference draws its switches: a round button for each, hidden, under the words that are
 * pressed (issue 13829). A screen reader hears a group of round buttons, and the arrow keys move between them.
 */
function Choices<V extends string>({
  item,
  value,
  options,
  onPick,
}: {
  /** The class each choice's words are drawn with. */
  item: string;
  value: V;
  options: readonly (readonly [V, string])[];
  onPick: (next: V) => void;
}) {
  const name = useId();
  return options.map(([id, word]) => (
    <Radio
      key={id}
      name={name}
      value={id}
      className={`pdo-switch ${item}${id === value ? ' is-active' : ''}`}
      checked={id === value}
      onSelect={() => onPick(id)}
    >
      {word}
    </Radio>
  ));
}

function Pair<V extends string>({
  label,
  value,
  options,
  onPick,
}: {
  label: string;
  value: V;
  options: readonly (readonly [V, string])[];
  onPick: (next: V) => void;
}) {
  return (
    <div className="lo-chain-seg" role="radiogroup" aria-label={label}>
      <Choices item="lo-chain-seg-btn" value={value} options={options} onPick={onPick} />
    </div>
  );
}

/** One contract: its strike and figures; pressing the row (or Enter or Space on it) opens its ticket, its chevron unfolds its terms. */
function ChainRow({
  market: m,
  quote,
  side,
  now,
  picked,
  shown,
  setShown,
  pick,
}: {
  market: ListedMarket;
  /** Its figures, when the service has any. */
  quote: OptionQuote | undefined;
  side: 'buy' | 'sell';
  now: number;
  picked: boolean;
  shown: boolean;
  setShown: (symbol: string | null) => void;
  pick: (symbol: string) => void;
}) {
  const { t } = deskOptionsCopy.useCopy();
  const { t: o } = optionsCopy.useCopy();
  const figure = useFigure();
  const name = useContractName()(m);
  const left = timeLeft(m.expiryDatetime, now);
  const price = side === 'buy' ? quote?.ask : quote?.bid;
  const priced = price ? figure(fmtAmount(price), quote?.test) : null;
  // A price from the last good read, its latest read having failed, says how old it is.
  const stale = priced && quote?.quoteSource?.stale ? quote.quoteSource : null;
  const asOf = stale ? formatAsOf(Date.parse(stale.at), { now }) : null;
  const columns = [
    ['Vol', fmtAmount(quote?.volume)],
    ['OI', fmtAmount(quote?.openInterest)],
    ['COP', fmtPct(quote?.chanceOfProfit?.[side], { signed: false, places: 1 })],
    ['Delta', fmtAmount(quote?.delta, { places: 4, fixed: true })],
  ] as const;
  const state = !isComplete(m) ? o('Terms incomplete') : isOpen(m) ? o('Open') : o('Closed');
  return (
    <>
      <div
        className="chain-row"
        role="row"
        tabIndex={0}
        aria-label={t('Open ticket', { contract: name })}
        data-symbol={m.symbol}
        data-picked={picked || undefined}
        onClick={(e) => {
          if (!(e.target as Element).closest('button')) pick(m.symbol);
        }}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
          e.preventDefault();
          pick(m.symbol);
        }}
      >
        <span className="chain-cell chain-expand" role="cell">
          <Button
            tone="bare"
            aria-label={t('Contract terms', { contract: name })}
            aria-expanded={shown}
            onClick={() => setShown(shown ? null : m.symbol)}
          >
            <DeskIcon name="chevron" />
          </Button>
        </span>
        <span
          className="chain-cell chain-strike lt-num"
          role="cell"
          data-named={m.strike ? undefined : ''}
          title={m.strike ? undefined : m.symbol}
        >
          {m.strike ? figure(fmtAmount(m.strike, { places: 8 }), m.paper) : m.symbol}
        </span>
        {columns.map(([column, value]) => (
          <span key={column} className="chain-cell pdo-figure lt-num" role="cell">
            {figure(value, quote?.test)}
          </span>
        ))}
        <span className="pdo-ask" role="cell">
          <Button
            tone="bare"
            className="chain-ask"
            aria-label={
              stale && asOf && priced
                ? t('Open ticket stale', { contract: name, price: priced, source: stale.name, time: asOf })
                : priced
                  ? t('Open ticket at', { contract: name, price: priced })
                  : t('Open ticket', { contract: name })
            }
            onClick={() => pick(m.symbol)}
          >
            {priced ?? t('Trade')}
            {stale && asOf ? (
              <time className="pdo-asof" dateTime={stale.at} data-testid="perps-option-row-as-of">
                {t('As of', { time: asOf })}
              </time>
            ) : null}
          </Button>
        </span>
      </div>
      {shown ? (
        <div className="pdo-terms" role="row">
          <span role="cell">
            {[
              m.symbol,
              m.expiryDatetime
                ? `${o('Expires')} ${formatAsOf(Date.parse(m.expiryDatetime), { now })} ${left ? o('in {time}', { time: left }) : o('Expired')}`
                : null,
              m.contractSize ? `${o('Contract size')} ${figure(fmtAmount(m.contractSize, { places: 8 }), m.paper)}` : null,
              m.settle ? `${o('Settles in')} ${m.settle}` : null,
              quote?.iv ? t('Implied volatility', { value: figure(fmtPct(quote.iv, { signed: false, places: 0 }), quote.test) }) : null,
              m.paper ? o('Paper') : o('Live'),
              state,
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </div>
      ) : null}
    </>
  );
}

/** The result at expiry of the contract picked, from the side, size and price in its ticket. */
export function OptionPayoff({ options }: { options: DeskOptions }) {
  const { t } = perpsCopy.useCopy();
  const markets = useOptionMarkets();
  const market = (markets.status === 'ready' ? markets.data : []).find((m) => m.symbol === options.contract);
  if (!market) return <p className="lt-hint">{t('Payoff needs a contract')}</p>;
  if (!market.optionType || !market.strike || !market.contractSize) return <p className="lt-hint">{t('Payoff needs terms')}</p>;
  const [{ side, size, price }] = options.entry;
  const analysis = analyse([{ side, right: market.optionType, strike: market.strike, qty: size, premium: price }], market.contractSize);
  return analysis ? <PayoffResult analysis={analysis} paper={market.paper} /> : <p className="lt-hint">{t('Payoff needs numbers')}</p>;
}
