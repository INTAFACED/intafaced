import { useMemo, useReducer, useRef, useState } from 'react';
import { LocateFixed, SlidersHorizontal } from 'lucide-react';
import { Button, HIDDEN_MASK, Menu, type MenuItemSpec } from '@intafaced/ui/lit';
import { DIRECTION_GLYPH, UNKNOWN, displayAmount, formatAmount, fractionDigits, parseAmount } from './depth-reads';
import type { VenueMarket } from '../../venue-api';
import { ReadProblem, useVenueAccount } from '../../venue/VenueKit';
import { priceAtTick } from '../../venue/own-step';
import type { ChartLayers } from '../futures/desk-parts';
import { useAtMarks } from '../futures/at-mark';
import { useDeskView } from '../futures/desk-view';
import { signedMoney } from '../futures/signed-money';
import { smallestSize } from '../futures/value-size';
import { TAPE_ROWS } from '../desk/VenueMarketData';
import { useVenueTape } from '../../venue/live-reads';
import { saidBy } from '../../venue/last-said';
import { LadderFlatten } from '../perps/LadderFlatten';
import { DepthKeys } from './DepthKeys';
import { BookRow, EmptyRow, HEAD_REM, LadderRow, MIDDLE_REM, ROW_REM } from './DepthRows';
import { readDepthChoice, type DepthChoice } from './depth-choice';
import { depthCopy } from './depth-copy';
import { stepFocus, usePointed, usePricePicks, useRoom, type PricePick } from './depth-hooks';
import { useBookState, useDeepBook } from './depth-reads';
import {
  axisRows,
  baseStepOf,
  crosses,
  fittingChoice,
  groupLevels,
  heldChoice,
  levelOf,
  middleOf,
  ownKey,
  ownMarks,
  placesFor,
  shareOf,
  sizeWords,
  steadyScale,
  stepChoices,
  type DepthLevel,
  type DepthSide,
} from './depth-rows';
import '../perps/depth.css';
import { deskName } from '../../venue/desk-name';

const ROWS_UNMEASURED = 9;
const COMFORT = 0.3;
const NONE: readonly { price: string; amount: string }[] = [];

export interface DepthProps {
  id: string;
  market: VenueMarket;
  venueName: string;
  layers: ChartLayers;
  kept: unknown;
  keep: (next: DepthChoice) => void;
}

export const Depth = (props: DepthProps) => <DepthOf key={props.market.symbol} {...props} />;

function DepthOf({ id, market, venueName, layers, kept, keep }: DepthProps) {
  const { t } = depthCopy.useCopy();
  const symbol = market.symbol;
  const choice = readDepthChoice(kept);
  const change = (next: Partial<DepthChoice>) => keep({ ...choice, ...next });
  const book = useDeepBook(symbol);
  const tape = useVenueTape(symbol, TAPE_ROWS);
  const account = useVenueAccount(layers.owner, { positions: true });
  const { hideBalances } = useDeskView();
  const read = book.data?.value ?? null;
  const rawBids = read?.bids ?? NONE;
  const rawAsks = read?.asks ?? NONE;
  const bestBid = rawBids[0] ? parseAmount(rawBids[0].price) : null;
  const bestAsk = rawAsks[0] ? parseAmount(rawAsks[0].price) : null;
  const best = { bid: bestBid, ask: bestAsk };
  const prints = tape.data?.value ?? null;
  const lastPrice = prints?.[0]?.price ?? null;
  const last = lastPrice === null ? null : parseAmount(lastPrice);

  const base = useMemo(
    () =>
      baseStepOf(
        market,
        [...rawBids, ...rawAsks].map((level) => level.price),
      ),
    [market, rawBids, rawAsks],
  );
  const choices = stepChoices(base, bestBid ?? bestAsk);
  const spread = bestBid !== null && bestAsk !== null && bestAsk >= bestBid ? bestAsk - bestBid : null;
  const fitted = useRef<number | null>(null);
  if (fitted.current === null && spread !== null) fitted.current = fittingChoice(base, spread, choices);
  const many = heldChoice(choice.group ?? (choice.view === 'ladder' ? (fitted.current ?? 1) : 1), choices);
  const step = base * BigInt(many);
  const pricePlaces = fractionDigits(formatAmount(step)) ?? 0;
  const priceWords = (price: bigint) => displayAmount(formatAmount(price), pricePlaces);
  const exactPrice = (price: bigint) => displayAmount(formatAmount(price));

  const { asks, bids } = useMemo(
    () => ({ asks: groupLevels(rawAsks, step, 'ask', choice.unit), bids: groupLevels(rawBids, step, 'bid', choice.unit) }),
    [rawAsks, rawBids, step, choice.unit],
  );
  const places = useRef<{ key: string; at: number } | null>(null);
  const placesKey = `${choice.unit}:${step}`;
  if (places.current?.key !== placesKey && asks.length + bids.length > 0)
    places.current = {
      key: placesKey,
      at: placesFor(
        [...asks, ...bids].map((level) => level.amount),
        choice.unit === 'quote' ? 2 : (fractionDigits(market.lotSize) ?? 0),
      ),
    };
  const words = (amount: bigint) => sizeWords(amount, places.current?.at ?? 0);
  const unit = choice.unit === 'quote' ? market.quoteAsset : deskName(market.baseAsset);

  const viewport = useRef<HTMLDivElement>(null);
  const room = useRoom(viewport, HEAD_REM);
  const table = useRef<HTMLTableElement>(null);
  const ladder = choice.view === 'ladder';
  const spare = room.height - (HEAD_REM + (ladder ? 0 : MIDDLE_REM)) * room.rem;
  const fit = Math.floor(spare / (ROW_REM * room.rem));
  const count = room.height === 0 ? ROWS_UNMEASURED * 2 : ladder ? Math.max(3, fit) : Math.max(1, Math.floor(fit / 2)) * 2;
  const half = count / 2;

  const { pointing, on: pointed } = usePointed();
  const frozen = useRef<{ step: bigint; asks: bigint[]; bids: bigint[] } | null>(null);
  if (!pointing || frozen.current?.step !== step) frozen.current = null;
  if (pointing && !ladder && frozen.current === null && asks.length + bids.length > 0)
    frozen.current = { step, asks: asks.map((level) => level.price), bids: bids.map((level) => level.price) };
  const moved = frozen.current !== null && (frozen.current.asks[0] !== asks[0]?.price || frozen.current.bids[0] !== bids[0]?.price);

  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const axis = useRef<{ step: bigint; centre: bigint; looked: boolean } | null>(null);
  const middle = middleOf(bestBid, bestAsk, last, step);
  if (middle !== null && axis.current?.step !== step) axis.current = { step, centre: middle, looked: false };
  const apart = axis.current && middle !== null ? Number((middle - axis.current.centre) / step) : 0;
  const far = Math.abs(apart) > Math.max(1, Math.floor(count * COMFORT));
  if (far && middle !== null && choice.follow && !pointing && axis.current && !axis.current.looked)
    axis.current = { step, centre: middle, looked: false };
  const off = ladder && axis.current !== null && middle !== null && axis.current.centre !== middle;
  const away = off && Math.abs(apart) > Math.floor(count / 2) - 1;
  const recentre = () => {
    if (middle === null) return;
    axis.current = { step, centre: middle, looked: false };
    redraw();
  };
  const look = (rows: number) => {
    if (!axis.current || rows === 0) return;
    const centre = axis.current.centre + step * BigInt(rows);
    if (centre <= 0n) return;
    axis.current = { step, centre, looked: true };
    redraw();
  };

  const smallestAt = (price: string | null) => smallestSize(price, market.lotSize, market.minOrderNotional ?? null);
  const [ownSize, setSize] = useState<string | null>(null);
  const size = ownSize ?? smallestAt(rawBids[0]?.price ?? (market.mark.known ? market.mark.value : null));
  const spot = market.kind === 'spot';
  const verbs = { buy: t(spot ? 'Buy' : 'Long'), sell: t(spot ? 'Sell' : 'Short') };
  const action = (side: 'buy' | 'sell', price: string) =>
    t(side === 'buy' ? (spot ? 'Buy limit' : 'Long limit') : spot ? 'Sell limit' : 'Short limit', { price });
  const state = useBookState(book, market);
  const [said, setSaid] = useState<{ words: string; at: string } | null>(null);
  const sizeAt = ({ side, price }: PricePick) => (side === 'buy' ? size : (ownSize ?? smallestAt(price)));
  const pick = (picked: PricePick) => {
    const fill = { price: picked.price, size: sizeAt(picked), review: false };
    const taken = layers.toTicket(picked.side, fill);
    if (taken !== true || (market.orderTypes.length > 0 && !market.orderTypes.includes('limit'))) return setSaid(null);
    const said = {
      symbol: deskName(symbol),
      side: verbs[picked.side],
      size: fill.size,
      base: deskName(market.baseAsset),
      price: displayAmount(picked.price),
    };
    setSaid({
      at: `${picked.side}:${picked.price}`,
      words: state.stopped ? t('On the ticket old', { ...said, age: state.stopped }) : t('On the ticket', said),
    });
  };
  const { aim, on: picks } = usePricePicks(pick);
  if (said && aim && said.at !== `${aim.side}:${aim.price}`) setSaid(null);
  const aimed = aim
    ? t(crosses(aim.side === 'buy' ? 'bid' : 'ask', parseAmount(aim.price), best) ? 'Aim takes' : 'Aim waits', {
        side: verbs[aim.side],
        size: sizeAt(aim),
        base: deskName(market.baseAsset),
        price: displayAmount(aim.price),
      })
    : null;

  const orders = saidBy(account.openOrders).data?.value ?? null;
  const marks = useMemo(
    () => (choice.mine && !hideBalances && orders ? ownMarks(orders, symbol, step) : null),
    [choice.mine, hideBalances, orders, symbol, step],
  );
  const [position = null] = useAtMarks(choice.mine && layers.position ? [layers.position] : []);
  const entry = position && !hideBalances ? parseAmount(position.entryPrice) : null;
  const held = position ? t(position.side === 'long' ? 'Long' : 'Short') : '';
  const mineAt = (side: DepthSide, price: bigint) => {
    const mark = marks?.get(ownKey(side, price));
    if (!mark) return null;
    const shown = words(choice.unit === 'quote' ? (mark.size * price) / parseAmount('1') : mark.size);
    const told = t(mark.waiting ? 'Mine waiting words' : 'Mine words', { count: mark.orders, size: shown, unit });
    return { shown: mark.waiting ? `◇${shown}` : shown, told };
  };
  const labelOf = (side: 'buy' | 'sell', price: bigint, level: DepthLevel | null, own: string | null, entered: boolean) => {
    const doing = action(side, exactPrice(price));
    const holds = level
      ? t(level.atLeast ? 'Level holds at least' : 'Level holds', { action: doing, amount: words(level.amount), unit })
      : t('Level empty', { action: doing });
    return [holds, own, entered ? t('Entry here', { side: held }) : null].filter(Boolean).join('. ');
  };
  const atLeast = (level: DepthLevel, amount: bigint) => `${words(amount)}${level.atLeast ? '+' : ''}`;

  let scale = 0n;
  let body: React.ReactNode;
  const visible = new Set<string>();
  if (ladder) {
    const rows = axis.current ? axisRows(axis.current.centre, step, count, { asks, bids }) : [];
    for (const row of rows) for (const level of [row.bid, row.ask]) if (level && level.amount > scale) scale = level.amount;
    scale = steadyScale(scale);
    const lastAt = last === null ? null : levelOf(last, step, 'bid');
    const entryAt = entry === null ? null : levelOf(entry, step, 'bid');
    const tabAt = Math.floor(count / 2);
    body = (
      <tbody>
        {rows.map((row, i) => {
          if (row.price <= 0n) return <EmptyRow key={i} />;
          const price = formatAmount(row.price);
          const entered = row.price === entryAt;
          const buy = mineAt('bid', row.price);
          const sell = mineAt('ask', row.price);
          for (const side of ['bid', 'ask'] as const) visible.add(ownKey(side, row.price));
          return (
            <LadderRow
              key={i}
              price={price}
              priceWords={priceWords(row.price)}
              side={row.ask ? 'ask' : row.bid ? 'bid' : 'gap'}
              best={row.price === asks[0]?.price ? 'ask' : row.price === bids[0]?.price ? 'bid' : null}
              last={row.price === lastAt ? t('Last') : null}
              entry={entered ? t('Entry') : null}
              entryLane={position ? (position.side === 'long' ? 'buy' : 'sell') : null}
              tabbable={i === tabAt}
              buySize={row.bid ? atLeast(row.bid, row.bid.amount) : null}
              buyShare={choice.bars && row.bid ? shareOf(row.bid.amount, scale) : '0'}
              buyMine={buy?.shown ?? null}
              buyLabel={labelOf('buy', row.price, row.bid, buy?.told ?? null, entered)}
              buyVerb={verbs.buy}
              sellSize={row.ask ? atLeast(row.ask, row.ask.amount) : null}
              sellShare={choice.bars && row.ask ? shareOf(row.ask.amount, scale) : '0'}
              sellMine={sell?.shown ?? null}
              sellLabel={labelOf('sell', row.price, row.ask, sell?.told ?? null, entered)}
              sellVerb={verbs.sell}
            />
          );
        })}
      </tbody>
    );
  } else {
    const shownAsks = (frozen.current?.asks ?? asks.map((level) => level.price)).slice(0, half);
    const shownBids = (frozen.current?.bids ?? bids.map((level) => level.price)).slice(0, half);
    const levelsAt = (levels: readonly DepthLevel[], prices: readonly bigint[], side: DepthSide) =>
      prices.map((price) => {
        const level = levels.find((one) => one.price === price) ?? null;
        const through =
          level?.total ?? levels.filter((one) => (side === 'ask' ? one.price < price : one.price > price)).at(-1)?.total ?? 0n;
        return { price, level, amount: level?.amount ?? 0n, through };
      });
    const sides = { ask: levelsAt(asks, shownAsks, 'ask'), bid: levelsAt(bids, shownBids, 'bid') };
    const measured = (row: { amount: bigint; through: bigint }) => (choice.total ? row.through : row.amount);
    for (const row of [...sides.ask, ...sides.bid]) if (measured(row) > scale) scale = measured(row);
    scale = steadyScale(scale);
    const entrySide: DepthSide | null =
      entry === null ? null : bestAsk !== null && entry >= bestAsk ? 'ask' : bestBid !== null && entry <= bestBid ? 'bid' : null;
    const draw = (side: DepthSide) =>
      sides[side].map((row, i) => {
        const own = mineAt(side, row.price);
        const entered = entry !== null && side === entrySide && levelOf(entry, step, side) === row.price;
        const verb = side === 'ask' ? 'buy' : 'sell';
        visible.add(ownKey(side, row.price));
        return (
          <BookRow
            key={side + i}
            side={side}
            price={formatAmount(row.price)}
            priceWords={priceWords(row.price)}
            size={row.level ? atLeast(row.level, row.amount) : '0'}
            exact={formatAmount(row.level ? row.amount : 0n)}
            total={choice.total ? (row.level ? atLeast(row.level, row.through) : words(row.through)) : null}
            share={choice.bars ? shareOf(measured(row), scale) : '0'}
            mine={own?.shown ?? null}
            showMine={choice.mine}
            entry={entered ? t('Entry') : null}
            best={i === 0}
            label={labelOf(verb, row.price, row.level, own?.told ?? null, entered)}
            verb={verbs[verb]}
          />
        );
      });
    const blanks = (side: DepthSide) => {
      const missing = Math.max(0, half - sides[side].length);
      const none = read !== null && sides[side].length === 0;
      return Array.from({ length: missing }, (_, i) => (
        <EmptyRow key={`${side}-empty-${i}`} words={none && i === 0 ? t(side === 'ask' ? 'No asks' : 'No bids') : undefined} />
      ));
    };
    body = (
      <>
        <tbody data-half="ask">{[...draw('ask'), ...blanks('ask')].reverse()}</tbody>
        <tbody data-half="middle">
          <tr>
            <td colSpan={4}>{middleLine()}</td>
          </tr>
        </tbody>
        <tbody data-half="bid">{[...draw('bid'), ...blanks('bid')]}</tbody>
      </>
    );
  }

  function middleLine() {
    const side = layers.ticketSide ?? 'buy';
    return (
      <span className="dp-middle" data-testid="perps-book-middle">
        <span className="dp-last">
          <span className="dp-name">{t('Last')}</span>
          {lastPrice === null ? (
            <span data-testid="perps-book-last">{prints || tape.failure ? t('No last') : UNKNOWN}</span>
          ) : (
            <Button
              tone="bare"
              className="dp-pick"
              type="button"
              data-testid="perps-book-last"
              aria-label={action(side, displayAmount(lastPrice))}
              data-pick={side}
              data-at={lastPrice}
            >
              {displayAmount(lastPrice)}
            </Button>
          )}
        </span>
        <span className="dp-spread">
          <span className="dp-name">{t('Spread')}</span>
          <span data-testid="perps-book-spread">
            {spread === null || bestBid === null
              ? t(read && (bestBid !== null || bestAsk !== null) ? 'One side only' : 'Not known')
              : t('Spread value', {
                  spread: displayAmount(formatAmount(spread)),
                  bps: displayAmount(formatAmount((((spread * 100_000n + bestBid / 2n) / bestBid) * parseAmount('1')) / 10n), 1),
                })}
          </span>
        </span>
      </span>
    );
  }

  const outside = marks ? [...marks].filter(([key]) => !visible.has(key)).reduce((sum, [, mark]) => sum + mark.orders, 0) : 0;
  const mineCount = marks ? [...marks.values()].reduce((sum, mark) => sum + mark.orders, 0) : 0;
  const stepWords = (n: number) => displayAmount(formatAmount(base * BigInt(n)));
  const groups: MenuItemSpec[] = [
    { key: 'auto', label: t(ladder ? 'Group auto' : 'Group fine'), chosen: choice.group === null, onSelect: () => regroup(null) },
    ...choices.map((n) => ({
      key: String(n),
      label: t('Group by', { step: stepWords(n) }),
      chosen: choice.group !== null && many === n,
      testId: `perps-book-group-${n}`,
      onSelect: () => regroup(n),
    })),
  ];
  function regroup(group: number | null) {
    if (group === null) fitted.current = null;
    change({ group });
  }
  const toggle = (key: 'mine' | 'total' | 'bars' | 'follow', label: string): MenuItemSpec => ({
    key,
    label,
    checked: choice[key],
    testId: `perps-book-show-${key}`,
    onSelect: (on) => change({ [key]: on ?? !choice[key] }),
  });
  const shows: MenuItemSpec[] = [
    { key: 'book', label: t('View book'), chosen: !ladder, testId: 'perps-book-view-book', onSelect: () => change({ view: 'book' }) },
    {
      key: 'ladder',
      label: t('View ladder'),
      chosen: ladder,
      testId: 'perps-book-view-ladder',
      onSelect: () => change({ view: 'ladder' }),
    },
    ...(['base', 'quote'] as const).map((one) => ({
      key: one,
      label: t('Unit of', { unit: one === 'quote' ? market.quoteAsset : deskName(market.baseAsset) }),
      chosen: choice.unit === one,
      testId: `perps-book-unit-${one}`,
      onSelect: () => change({ unit: one }),
    })),
    toggle('mine', t('Show mine')),
    ...(ladder ? [toggle('follow', t('Follow'))] : [toggle('total', t('Show total'))]),
    toggle('bars', t('Show bars')),
  ];
  const pnl = position?.unrealisedPnl ?? null;
  const pnlTurn = pnl === null || hideBalances || !/[1-9]/.test(pnl) ? 'flat' : pnl.startsWith('-') ? 'down' : 'up';
  const caption = t(ladder ? 'Ladder caption' : 'Book caption', {
    symbol: deskName(symbol),
    quote: market.quoteAsset,
    scale: words(scale),
    unit,
  });

  return (
    <aside
      className="dp"
      id={id}
      aria-label={t('Book and trades')}
      data-testid="perps-book-alone"
      data-only="book"
      data-stopped={state.stopped ? '' : undefined}
    >
      <div className="dp-bar">
        <Menu
          size="sm"
          tone="quiet"
          align="start"
          label={stepWords(many)}
          triggerLabel={t('Group menu', { step: stepWords(many) })}
          items={groups}
          testId="perps-book-group"
        />
        <span className="dp-state" data-testid="perps-book-as-of" data-state={state.kind}>
          {state.words}
        </span>
        {ladder ? (
          <Button
            tone={away ? 'secondary' : 'quiet'}
            size="sm"
            data-testid="perps-book-centre"
            data-away={away ? (apart > 0 ? 'above' : 'below') : undefined}
            disabled={!off}
            aria-label={
              away && middle !== null ? t(apart > 0 ? 'Centre above' : 'Centre below', { price: priceWords(middle) }) : t('Centre')
            }
            onClick={recentre}
          >
            {away ? <span aria-hidden="true">{DIRECTION_GLYPH[apart > 0 ? 'up' : 'down']}</span> : null}
            <LocateFixed aria-hidden="true" size={14} />
          </Button>
        ) : null}
        <Menu
          size="sm"
          tone="quiet"
          label={<SlidersHorizontal aria-hidden="true" size={14} />}
          triggerLabel={t('Show menu')}
          items={shows}
          testId="perps-book-show"
        />
      </div>
      {choice.mine && layers.owner && (position || market.kind !== 'spot') ? (
        <p className="dp-own" data-testid="perps-book-orders">
          <span data-testid="perps-book-position">
            {position
              ? t('Position', {
                  side: held,
                  size: hideBalances ? HIDDEN_MASK : position.size,
                  price: hideBalances ? HIDDEN_MASK : priceAtTick(position.entryPrice, market.tickSize),
                })
              : t(layers.positionUnread ? 'Position unread' : 'No position')}
          </span>
          {layers.lastKnown ? (
            <span data-testid="perps-book-last-known">{t('Last known')}</span>
          ) : pnl === null ? null : (
            <span className="lt-signed" data-direction={pnlTurn} aria-label={t('Open pnl name')} data-testid="perps-book-open-pnl">
              {hideBalances ? HIDDEN_MASK : signedMoney(pnl)}
            </span>
          )}
        </p>
      ) : null}
      <ReadProblem failure={book.failure} venueName={venueName} retry={book.reload} />
      {ladder ? <div {...picks}>{middleLine()}</div> : null}
      <div
        className="dp-view"
        ref={viewport}
        {...pointed}
        onWheel={ladder ? (e) => look(-Math.sign(e.deltaY) * Math.max(1, Math.min(5, Math.round(Math.abs(e.deltaY) / 40)))) : undefined}
      >
        {book.data === null && !book.failure ? (
          <p className="lt-note" role="status">
            {t('Reading the venue')}
          </p>
        ) : null}
        <table
          ref={table}
          className="dp-table"
          data-view={choice.view}
          data-mine={choice.mine || undefined}
          data-total={choice.total || undefined}
          {...picks}
          onKeyDown={(e) => {
            const edge = stepFocus(e);
            if (edge && ladder) look(edge === 'top' ? 1 : -1);
            else if (ladder && e.key === 'Home') {
              e.preventDefault();
              recentre();
            }
          }}
        >
          <caption className="lit-sr">{caption}</caption>
          <thead>
            {ladder ? (
              <tr>
                <th scope="col">{t('Bids col', { unit })}</th>
                <th scope="col">{t('Price col')}</th>
                <th scope="col">{t('Asks col', { unit })}</th>
              </tr>
            ) : (
              <tr>
                <th scope="col">{t('Price col')}</th>
                {choice.mine ? (
                  <th scope="col" className="dp-mine">
                    {t('Mine col')}
                  </th>
                ) : null}
                <th scope="col">{t('Size col', { unit })}</th>
                {choice.total ? <th scope="col">{t('Total col')}</th> : null}
              </tr>
            )}
          </thead>
          {body}
        </table>
      </div>
      <div className="dp-foot">
        <p className="dp-said" data-testid="perps-book-said" data-kind={said ? 'said' : aimed ? 'aim' : 'rest'}>
          <span role="status">{said?.words}</span>
          {said ? null : (
            <span aria-hidden={aimed ? true : undefined}>
              {aimed ??
                [
                  frozen.current ? t(moved ? 'Held moved' : 'Held') : null,
                  marks && mineCount > 0 ? t('Orders here', { count: mineCount }) : null,
                  outside > 0 ? t('Orders outside', { count: outside }) : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
            </span>
          )}
        </p>
        <DepthKeys market={market} size={size} setSize={setSize} words={verbs} toTicket={(side) => layers.toTicket(side, { size })}>
          {layers.flatten ? <LadderFlatten market={market} layers={layers} flatten={layers.flatten} /> : null}
        </DepthKeys>
      </div>
    </aside>
  );
}
