import { memo, useMemo, useRef, useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { Button, Menu, type MenuItemSpec } from '@intafaced/ui/lit';
import { clockTime } from '../../../../shared/time';
import { usePreferences } from '../../../../shared/preferences';
import type { VenueMarket } from '../../venue-api';
import { liveTape } from '../../venue/live-reads';
import { VENUE_POLL_MS } from '../../venue/poll';
import { useVenueRead } from '../../venue/shared-read';
import { ReadProblem, useVenueApi } from '../../venue/VenueKit';
import { useUnverified } from '../../venue/public-reads';
import type { ChartLayers } from '../futures/desk-parts';
import { smallestSize } from '../futures/value-size';
import { TAPE_FLOORS, TAPE_LARGE, readTapeChoice, type TapeChoice } from './depth-choice';
import { depthCopy } from './depth-copy';
import { fitsLine } from './depth-fit';
import { stepFocus, usePointed, usePricePicks, useRoom, type PricePick } from './depth-hooks';
import { DIRECTION_GLYPH, displayAmount, formatAmount, fractionDigits, parseAmount, useBookState } from './depth-reads';
import { HEAD_REM } from './DepthRows';
import { placesFor, sizeWords } from './depth-rows';
import { largeFrom, takenBy, tradeOf, tradesFrom, type TapeTrade } from './depth-tape-rows';
import '../perps/depth.css';

const TRADES = 200;

interface TapeRowProps {
  id: string;
  price: string;
  priceWords: string;
  size: string;
  exact: string;
  time: string;
  side: TapeTrade['side'];
  large: boolean;
  pick: 'buy' | 'sell';
  label: string;
  told: string;
  first: boolean;
}
const TapeRow = memo(function TapeRow(row: TapeRowProps) {
  return (
    <tr data-testid="perps-tape-row" data-trade-id={row.id} data-side={row.side ?? 'unknown'} data-large={row.large || undefined}>
      <td>
        <Button
          tone="bare"
          className="dp-pick"
          type="button"
          tabIndex={row.first ? 0 : -1}
          aria-label={row.label}
          data-pick={row.pick}
          data-at={row.price}
        >
          <span className="dp-turn" aria-hidden="true">
            {row.side === null ? '·' : DIRECTION_GLYPH[row.side === 'buy' ? 'up' : 'down']}
          </span>
          {row.priceWords}
        </Button>
      </td>
      <td data-testid="perps-tape-amount" data-size={row.exact}>
        {row.size}
      </td>
      <td>
        {row.time}
        <span className="lit-sr"> {row.told}</span>
      </td>
    </tr>
  );
});

export interface DepthTapeProps {
  id: string;
  market: VenueMarket;
  venueName: string;
  layers: ChartLayers;
  kept: unknown;
  keep: (next: TapeChoice) => void;
  inChart?: boolean;
}
export const DepthTape = (props: DepthTapeProps) => <TapeOf key={props.market.symbol} {...props} />;

function TapeOf({ id, market, venueName, layers, kept, keep, inChart = false }: DepthTapeProps) {
  const { t } = depthCopy.useCopy();
  const { timeZone } = usePreferences();
  const venue = useVenueApi();
  const unverified = useUnverified();
  const symbol = market.symbol;
  const choice = readTapeChoice(kept);
  const change = (next: Partial<TapeChoice>) => keep({ ...choice, ...next });
  const tape = useVenueRead(
    (signal) => venue.trades(symbol, TRADES, signal),
    `venue-tape-${TRADES}:${symbol}`,
    VENUE_POLL_MS,
    liveTape(symbol, TRADES),
  );
  const state = useBookState(tape, market);
  const read = tape.data?.value ?? null;
  const trades = useMemo(() => read?.map(tradeOf) ?? null, [read]);
  const { pointing, on: pointed } = usePointed();
  const frozen = useRef<readonly TapeTrade[] | null>(null);
  if (!pointing) frozen.current = null;
  else if (frozen.current === null && trades !== null) frozen.current = trades;
  const shownFrom = frozen.current ?? trades ?? [];
  const listed = tradesFrom(shownFrom, choice.from);
  const seen = new Set(frozen.current?.map((trade) => trade.id));
  const newer = frozen.current && trades ? tradesFrom(trades, choice.from).filter((trade) => !seen.has(trade.id)).length : 0;
  const large = largeFrom(trades ?? [], choice.large);
  const pricePlaces = Math.min(
    fractionDigits(market.tickSize) ?? 0,
    Math.max(0, ...shownFrom.map((trade) => fractionDigits(trade.price) ?? 0)),
  );
  const places = useRef<{ unit: string; at: number } | null>(null);
  if (places.current?.unit !== choice.unit && trades && trades.length > 0)
    places.current = {
      unit: choice.unit,
      at: placesFor(
        trades.map((trade) => (choice.unit === 'quote' ? trade.value : trade.amount)),
        choice.unit === 'quote' ? 2 : (fractionDigits(market.lotSize) ?? 0),
      ),
    };
  const words = (amount: bigint) => sizeWords(amount, places.current?.at ?? 0);
  const unit = choice.unit === 'quote' ? market.quoteAsset : market.baseAsset;
  const quote = market.quoteAsset;
  const short = (value: string) => sizeWords(parseAmount(value), 0);

  const spot = market.kind === 'spot';
  const side = layers.ticketSide ?? 'buy';
  const verb = t(side === 'buy' ? (spot ? 'Buy' : 'Long') : spot ? 'Sell' : 'Short');
  const viewport = useRef<HTMLDivElement>(null);
  const room = useRoom(viewport, HEAD_REM);
  const [said, setSaid] = useState<string | null>(null);
  const pick = (picked: PricePick) => {
    const size = smallestSize(picked.price, market.lotSize, market.minOrderNotional ?? null);
    const fill = { price: picked.price, size, review: false };
    const taken = layers.toTicket(picked.side, fill);
    if (taken !== true || (market.orderTypes.length > 0 && !market.orderTypes.includes('limit'))) return setSaid(null);
    setSaid(t('On the ticket', { symbol, side: verb, size, base: market.baseAsset, price: displayAmount(picked.price) }));
  };
  const { aim, on: picks } = usePricePicks(pick);
  const bought = takenBy(listed, 'buy', choice.unit);
  const sold = takenBy(listed, 'sell', choice.unit);

  const floors: MenuItemSpec[] = [
    {
      key: 'all',
      label: t('All trades'),
      chosen: choice.from === null,
      testId: 'perps-tape-from-all',
      onSelect: () => change({ from: null }),
    },
    ...TAPE_FLOORS.map((floor) => ({
      key: floor,
      label: t('From value', { value: short(floor), quote }),
      chosen: choice.from === floor,
      testId: `perps-tape-from-${floor}`,
      onSelect: () => change({ from: floor }),
    })),
  ];
  const shows: MenuItemSpec[] = [
    {
      key: 'auto',
      label: t('Large auto'),
      chosen: choice.large === null,
      testId: 'perps-tape-large-auto',
      onSelect: () => change({ large: null }),
    },
    ...TAPE_LARGE.map((from) => ({
      key: from,
      label: t('Large from', { value: short(from), quote }),
      chosen: choice.large === from,
      testId: `perps-tape-large-${from}`,
      onSelect: () => change({ large: from }),
    })),
    ...(['base', 'quote'] as const).map((one) => ({
      key: one,
      label: t('Unit of', { unit: one === 'quote' ? quote : market.baseAsset }),
      chosen: choice.unit === one,
      testId: `perps-tape-unit-${one}`,
      onSelect: () => change({ unit: one }),
    })),
  ];
  const floorWords = choice.from === null ? t('All trades') : t('From value', { value: short(choice.from), quote });
  const lastTrade = trades?.[0] ?? null;

  const Root = inChart ? 'div' : 'aside';

  return (
    <Root
      className="dp"
      id={id}
      aria-label={inChart ? undefined : t('Tape name', { symbol })}
      data-testid={inChart ? undefined : 'perps-tape-alone'}
      data-only={inChart ? undefined : 'tape'}
      data-stopped={state.stopped ? '' : undefined}
    >
      <div className="dp-bar">
        <Menu
          size="sm"
          tone="quiet"
          align="start"
          label={floorWords}
          triggerLabel={t('Floor menu', { floor: floorWords })}
          items={floors}
          active={choice.from !== null}
          testId="perps-tape-floor"
        />
        <span className="dp-state" data-testid="perps-tape-state" data-state={state.kind}>
          {newer > 0 ? t('Newer trades', { count: newer }) : state.words}
        </span>
        <Menu
          size="sm"
          tone="quiet"
          label={<SlidersHorizontal aria-hidden="true" size={14} />}
          triggerLabel={t('Tape menu')}
          items={shows}
          testId="perps-tape-show"
        />
      </div>
      <p className="dp-middle" data-testid="perps-tape-summary">
        <span className="dp-last">
          <span className="dp-name">{t('Last')}</span>
          <strong data-testid="perps-tape-last">
            {lastTrade ? displayAmount(lastTrade.price, pricePlaces) : t(tape.failure ? 'Last unread' : trades ? 'No trades' : 'Not known')}
          </strong>
        </span>
        {listed.length > 0 ? (
          <span
            className="dp-taken"
            aria-label={t('Bought and sold name', { bought: words(bought), sold: words(sold), unit, count: listed.length })}
            role="img"
          >
            <span data-side="buy">
              {DIRECTION_GLYPH.up}
              <span className="dp-name">{t('Bought')}</span>
              {words(bought)}
            </span>
            <span data-side="sell">
              {DIRECTION_GLYPH.down}
              <span className="dp-name">{t('Sold')}</span>
              {words(sold)}
            </span>
          </span>
        ) : null}
      </p>
      <ReadProblem failure={unverified ? null : tape.failure} venueName={venueName} retry={tape.reload} />
      <div className="dp-view" data-scrolls="" ref={viewport} {...pointed}>
        {trades === null && (unverified || !tape.failure) ? (
          <p className="lt-note" role="status">
            {unverified && tape.failure ? tape.failure.message : t('Reading the venue')}
          </p>
        ) : null}
        {trades?.length === 0 ? <p className="lt-note">{t('No print')}</p> : null}
        {trades && trades.length > 0 && listed.length === 0 && choice.from !== null ? (
          <p className="lt-note" data-testid="perps-tape-none">
            {t('None that big', { value: short(choice.from), quote, count: String(trades.length) })}
          </p>
        ) : null}
        <table className="dp-table" data-view="tape" {...picks} onKeyDown={(e) => void stepFocus(e)}>
          <caption className="lit-sr">{t('Tape caption', { symbol, quote })}</caption>
          <thead>
            <tr>
              <th scope="col">{t('Price col')}</th>
              <th scope="col">{t('Size col', { unit })}</th>
              <th scope="col">{t('Time col')}</th>
            </tr>
          </thead>
          <tbody>
            {listed.map((trade, i) => {
              const big = large !== null && trade.value >= large;
              const taker = t(trade.side === 'buy' ? 'Taker bought' : trade.side === 'sell' ? 'Taker sold' : 'Side not published');
              return (
                <TapeRow
                  key={trade.id}
                  id={trade.id}
                  price={trade.price}
                  priceWords={displayAmount(trade.price, pricePlaces)}
                  size={words(choice.unit === 'quote' ? trade.value : trade.amount)}
                  exact={formatAmount(choice.unit === 'quote' ? trade.value : trade.amount)}
                  time={clockTime(trade.at, timeZone, { seconds: true })}
                  side={trade.side}
                  large={big}
                  pick={side}
                  label={t(side === 'buy' ? (spot ? 'Buy limit' : 'Long limit') : spot ? 'Sell limit' : 'Short limit', {
                    price: displayAmount(trade.price),
                  })}
                  told={big ? `${taker}. ${t('Large')}` : taker}
                  first={i === 0}
                />
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="dp-said" data-testid="perps-tape-said" data-kind={said ? 'said' : aim ? 'aim' : 'rest'}>
        <span role="status" className="lit-sr">
          {said}
        </span>
        <span aria-hidden="true">
          {said
            ? fitsLine(room.width, room.rem, said)
              ? said
              : t('On the ticket short')
            : aim
              ? t('Aim', { side: verb, price: displayAmount(aim.price) })
              : t('Trades shown', { count: listed.length })}
        </span>
      </div>
    </Root>
  );
}
