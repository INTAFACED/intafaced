/**
 * Somebody's own trades on the desk, read from the public address they gave: the last finished one, from the first fill to what was left, and what is
 * still open. Nothing here can be sent. One button leads back to the play money as they left it.
 */
import { useEffect, useEffectEvent, useMemo } from 'react';
import { BACK_TO_PLAY } from '../../../base/play-words';
import { still } from '../../../base/known';
import { fillLines, lastTradeOf, type FillLine, type LastTrade } from '../../../base/last-trade';
import { madeInCents } from '../../../base/total';
import { tradesHere } from '../../../base/outside';
import { clockTime } from '../../../base/shared';
import type { Live, Market } from '../../../plug';
import type { Before } from '../../../plug/copy';
import { cash, day, Icon, Pair, price, time, tone, units, useFeed, usePlug, useShell, val } from '../core';
import { useLook } from '../look-up';
import { Head } from '../look';
import './own-trades.css';

const NOT_READ: Live<Before> = still<Before>({ is: 'loading' });
/** The desk shows the trades of an address that somebody without an account gave, over the play money of this browser. */
export function useOwnView(): boolean {
  const p = usePlug(),
    who = val(useFeed(p.who));
  return p.mode === 'watching' && !!p.borrowed?.address && tradesHere(who);
}
/** `market` absent: the newest of all. Undefined: nobody knows yet. */
export function useLastTrade(market?: string): LastTrade | null | undefined {
  const p = usePlug(),
    own = useOwnView(),
    before = useFeed((own && p.borrowed?.before) || NOT_READ),
    markets = val(useFeed(p.markets));
  return useMemo(() => {
    if (!own || !markets || before.is === 'loading') return undefined;
    return lastTradeOf(val(before), (id) => markets.some((m) => m.id === id), market);
  }, [own, before, markets, market]);
}
/** Where their last trade was, there the desk goes, once and only while nobody has pressed anything. */
export function ToLastTrade() {
  const last = useLastTrade(),
    { go } = useShell(),
    at = last?.market;
  const arrive = useEffectEvent((market: string) => go('desk', market));
  useEffect(() => {
    if (!at) return;
    if (!pressed) arrive(at);
  }, [at]);
  useEffect(() => {
    pressed = false;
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
      <Pair name="Funding">{of.funding === null ? 'Not known' : cash(of.funding, true)}</Pair>
    </>
  );
}
/** More than so many lines and the middle ones go: how it began and how it ended is what they look for. */
const LINES = 7,
  FIRST = 2;
export function Fills({ of, m }: { of: LastTrade; m: Market | undefined }) {
  const lines = useMemo(() => fillLines(of.fills), [of.fills]),
    long = lines.length > LINES,
    days = day(of.openedAt) !== day(of.closedAt),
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
          {of.count} {of.count === 1 ? 'fill' : 'fills'}
        </b>
        <small>Price</small>
      </div>
      {of.fills.length < of.count && <small>The list holds the last {of.fills.length} of them.</small>}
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
      <Head name="Last closed trade" />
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
        <Fills of={of} m={m} />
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
        <small className="viewOnly">View only · Read {time(read)}</small>
        <BackToPlay />
      </div>
    </section>
  );
}
