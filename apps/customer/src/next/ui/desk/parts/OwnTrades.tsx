/**
 * Somebody's own trades on the desk, read from the public address they gave: the last finished one, from the first fill to what was left, and what is
 * still open. Nothing here can be sent. One button leads back to the play money as they left it.
 */
import { useEffect, useEffectEvent, useMemo, useSyncExternalStore } from 'react';
import { BACK_TO_PLAY } from '../../../base/play-words';
import { still } from '../../../base/known';
import { endedOf, fillLines, lastTradeOf, type Ended, type FillLine, type LastTrade } from '../../../base/last-trade';
import { madeInCents } from '../../../base/total';
import { tradesHere } from '../../../base/outside';
import { clockTime } from '../../../base/shared';
import type { Fill, Live, Market } from '../../../plug';
import type { Before } from '../../../plug/copy';
import { base, Buffered, cash, day, doneAt, Icon, Pair, price, time, tone, units, useFeed, usePlug, useShell, val } from '../core';
import { useLook } from '../look-up';
import { Head } from '../look';
import { LastWeek } from './Snapshot';
import './own-trades.css';

const NOT_READ: Live<Before> = still<Before>({ is: 'loading' });
/** The desk shows the trades of an address that somebody without an account gave, over the play money of this browser. */
export function useOwnView(): boolean {
  const p = usePlug(),
    who = val(useFeed(p.who));
  return p.mode === 'watching' && !!p.borrowed?.address && tradesHere(who);
}
/** The finished trade they pressed in the list. Another account has other ones, so each list begins without. */
let chosen: string | null = null;
const watchers = new Set<() => void>();
const choose = (id: string | null): void => {
  chosen = id;
  for (const tell of watchers) tell();
};
const useChosen = () =>
  useSyncExternalStore(
    (tell) => {
      watchers.add(tell);
      return () => void watchers.delete(tell);
    },
    () => chosen,
  );
/** `market` absent: the newest of all. Undefined: nobody knows yet. */
export function useLastTrade(market?: string): LastTrade | null | undefined {
  const p = usePlug(),
    own = useOwnView(),
    before = useFeed((own && p.borrowed?.before) || NOT_READ),
    markets = val(useFeed(p.markets)),
    id = useChosen();
  return useMemo(() => {
    if (!own || !markets || before.is === 'loading') return undefined;
    return lastTradeOf(val(before), (one) => markets.some((m) => m.id === one), market, market === undefined ? null : id);
  }, [own, before, markets, market, id]);
}
/** Their last trade, when its beginning isn't there yet, or isn't there at all. `market` absent: of all of them. */
export function useEnded(market?: string): Ended | null {
  const p = usePlug(),
    own = useOwnView(),
    before = val(useFeed((own && p.borrowed?.before) || NOT_READ)),
    held = val(useFeed(p.positions)),
    markets = val(useFeed(p.markets)),
    id = useChosen(),
    open = held?.map((one) => one.market).join(' ');
  return useMemo(() => {
    if (!own || !markets || open === undefined || (market !== undefined && id !== null)) return null;
    return endedOf(before, {
      market,
      future: (one) => markets.some((m) => m.id === one && m.kind === 'perp'),
      open: (one) => open.split(' ').includes(one),
    });
  }, [own, before, markets, market, id, open]);
}
/** Where their last trade was, there the desk goes, once and only while nobody has pressed anything. */
export function ToLastTrade() {
  const last = useLastTrade(),
    ended = useEnded(),
    { go } = useShell(),
    at = ended?.market ?? last?.market;
  const arrive = useEffectEvent((market: string) => go('desk', market));
  useEffect(() => {
    if (!at) return;
    if (!pressed) arrive(at);
  }, [at]);
  useEffect(() => {
    pressed = false;
    choose(null);
    const press = () => void (pressed = true);
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('keydown', press, true);
    return () => {
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('keydown', press, true);
    };
  }, []);
  return null;
}
let pressed = false;

/** The one way back. */
export function BackToPlay({ quiet = false }: { quiet?: boolean }) {
  const { look, busy } = useLook();
  return (
    <button type="button" className={quiet ? 'minor' : 'backToPlay'} disabled={busy} onClick={() => void look(null)}>
      {BACK_TO_PLAY}
      <Icon name="arrow" size={13} />
    </button>
  );
}
/** What a trade came to, the way it adds up. */
export function Sums({ of }: { of: LastTrade }) {
  return (
    <>
      <Pair name="Trading profit">
        <span className={tone(of.made)}>{cash(of.made, true)}</span>
      </Pair>
      <Pair name="Fees">{cash(of.fees, true)}</Pair>
      <Pair name="Funding">{of.funding !== null ? cash(of.funding, true) : of.reading ? 'Being read' : 'Not known'}</Pair>
    </>
  );
}
/** More than so many lines and the middle ones go: how it began and how it ended is what they look for. */
const LINES = 7,
  FIRST = 2;
export function Fills({
  fills,
  count,
  m,
}: {
  fills: readonly Fill[];
  /** Null: nobody knows how many there were. */ count: number | null;
  m: Market | undefined;
}) {
  const lines = useMemo(() => fillLines(fills), [fills]),
    long = lines.length > LINES,
    days = !!fills.length && day(fills[0]!.at) !== day(fills.at(-1)!.at),
    row = ({ key, at, side, size, price: paid }: FillLine) => (
      <div key={key} className="fillLine">
        <time dateTime={new Date(at).toISOString()}>{(days ? day(at) + ' ' : '') + clockTime(at, undefined, { bare: true })}</time>
        <span className={side === 'buy' ? 'pos' : 'neg'}>
          {side === 'buy' ? 'Buy' : 'Sell'} {units(size)}
        </span>
        <span>{price(paid, m)}</span>
      </div>
    );
  return (
    <div className="levels fillList">
      <div className="spread">
        <b>
          {count === null ? 'Its last ' : null}
          {count ?? fills.length} {(count ?? fills.length) === 1 ? 'fill' : 'fills'}
        </b>
        <small>Price</small>
      </div>
      {count !== null && fills.length < count && <small>The list holds the last {fills.length} of them.</small>}
      {(long ? lines.slice(0, FIRST) : lines).map(row)}
      {long && <small>{lines.length - LINES + 1} more lines</small>}
      {long && lines.slice(FIRST - LINES + 1).map(row)}
    </div>
  );
}
/** Stands where the order panel stands, for a market in which they have finished a trade. */
export function OwnTicket({ m, of }: { m: Market; of: LastTrade }) {
  const p = usePlug(),
    read = p.borrowed!.at,
    open = val(useFeed(p.positions))?.find((one) => one.market === m.id);
  return (
    <section className="panel ticket">
      <Head name={of.newest ? 'Last closed trade' : 'Closed trade'} />
      <div className="scroll orderForm ownTrade">
        <div className="ownLeft">
          <b className={tone(of.left)}>{cash(of.left, true)}</b>
          <small>{of.funding === null ? 'After fees, before funding' : 'After fees and funding'}</small>
        </div>
        <div className="sizing">
          <Pair name={of.side === 'long' ? 'Bought' : 'Sold'}>
            {units(of.size)} {m.base}
          </Pair>
          <Pair name="Entry">{price(of.entry, m)}</Pair>
          <Pair name="Average exit">{price(of.exit, m)}</Pair>
        </div>
        <div className="levels">
          <Sums of={of} />
        </div>
        <Fills fills={of.fills} count={of.count} m={m} />
        {open && (
          <div className="levels">
            <Pair name={<b>Open position</b>}>
              {units(open.size)} {m.base} {open.side}
            </Pair>
            <Pair name="Entry">{price(open.entry, m)}</Pair>
            <Pair name="Mark">{price(open.mark, m)}</Pair>
            <Pair name="Open P&L">
              <span className={tone(madeInCents(open))}>{cash(madeInCents(open), true)}</span>
            </Pair>
            <p className="dragHint">
              <span>
                <i aria-hidden /> Drag the chart label
              </span>
              <small>See P&amp;L at another price</small>
            </p>
          </div>
        )}
        <LastWeek m={m} />
        <footer>
          <small className="viewOnly">View only · Read {time(read)}</small>
          <BackToPlay />
        </footer>
      </div>
    </section>
  );
}
/** Their last trade, as far as it is there. A result made of a part of it would be a wrong one, so there is none. */
export function EndedTicket({ m, of }: { m: Market; of: Ended }) {
  return (
    <section className="panel ticket">
      <Head name="Last closed trade" />
      <div className="scroll orderForm ownTrade">
        <div className="ownLeft" role="status">
          <b>{of.reading ? 'Being read' : 'Result not known'}</b>
          <small>
            {of.reading
              ? 'It began earlier than the fills that are here so far.'
              : 'It began earlier than the oldest fill that can be read.'}
          </small>
        </div>
        <div className="sizing">
          <Pair name="Closed">{doneAt(of.at)}</Pair>
          <Pair name="Last price">{price(of.fills.at(-1)!.price, m)}</Pair>
        </div>
        <Fills fills={of.fills} count={null} m={m} />
        <LastWeek m={m} />
        <OwnFoot />
      </div>
    </section>
  );
}
/** For an account whose finished trades nobody can tell, or a market without one: what is open there, and the way back. */
export function OwnFoot() {
  const { borrowed } = usePlug(),
    at = borrowed?.at,
    before = useFeed(borrowed?.before ?? NOT_READ);
  if (!useOwnView() || at === undefined) return null;
  return (
    <footer className="ownTrade">
      {before.is === 'loading' && (
        <small className="muted" role="status">
          Reading your last trade…
        </small>
      )}
      {before.is === 'unknown' && <small className="muted">{before.why}</small>}
      <small className="viewOnly">View only · Read {time(at)}</small>
      <BackToPlay />
    </footer>
  );
}
/** Their finished trades, the newest first. A press puts one on the chart and in the panel beside it. */
export function ClosedTrades() {
  const p = usePlug(),
    { go, market } = useShell(),
    before = useFeed(p.borrowed?.before ?? NOT_READ),
    markets = val(useFeed(p.markets)),
    stands = useLastTrade(market),
    all = val(before)?.closed ?? [],
    from = val(before)?.from,
    known = (id: string) => markets?.find((m) => m.id === id);
  return (
    <div className="study closedTrades">
      <div className="studyHead">
        <b>Closed trades</b>
        <small>After fees, before funding{from ? ` · Since ${day(from)}` : ''}</small>
        <i className="grow" />
        {val(before)?.older && <small role="status">Older ones are still being read</small>}
      </div>
      <Buffered of={before}>
        {all.length ? (
          <table>
            <thead>
              <tr>
                {['Market', 'Side', 'Size', 'Entry', 'Average exit', 'Result', 'Closed'].map((name) => (
                  <th key={name}>{name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {all.slice(0, 40).map((one) => {
                const m = known(one.market);
                return (
                  <tr key={one.id} className={stands?.id === one.id ? 'selected' : ''}>
                    <td>
                      <button
                        type="button"
                        disabled={!m || !one.trade}
                        onClick={() => {
                          choose(one.id);
                          go('desk', one.market);
                        }}
                      >
                        {base(one.market)}
                      </button>
                    </td>
                    <td className={one.side === 'long' ? 'pos' : 'neg'}>{one.side === 'long' ? '▲ Long' : '▼ Short'}</td>
                    <td>{one.trade ? units(one.trade.size) : '—'}</td>
                    <td>{one.trade ? price(one.trade.entry, m) : '—'}</td>
                    <td>{one.trade ? price(one.trade.exit, m) : '—'}</td>
                    <td className={tone(one.result)}>{cash(one.result, true)}</td>
                    <td>{doneAt(one.at)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p className="muted">No trade closed{from ? ` since ${day(from)}` : ''}</p>
        )}
      </Buffered>
    </div>
  );
}
