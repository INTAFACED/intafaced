/** The figures of the page: the money of this browser with its order or its trade, or the trades of an address that is only read. Every sum is the engine's. */
import type { JSX, ReactNode } from 'react';
import { atStop, stopOf } from '../../../base/exits.ts';
import type { Ended, LastTrade } from '../../../base/last-trade.ts';
import { feesOf } from '../../../base/play-sums.ts';
import { PLAY_MONEY } from '../../../base/play-words.ts';
import { shownOpenSums } from '../../../base/dollars.ts';
import { stopCap, stopNoun } from '../../../base/stop-words.ts';
import { madeInCents, totalOf } from '../../../base/total.ts';
import type { Dec, Draft, Known, Market, Position, Preview } from '../../../plug.ts';
import type { Before } from '../../../plug/copy.ts';
import type { Asset } from '../../../plug/markets.ts';
import { cash, day, hour, many, priced, tone, useKnown, usePlug } from '../../columns/kit.tsx';
import { short } from '../../columns/outcome.ts';
import { baseOf } from '../../columns/trail.ts';
import { costs, makes } from '../cents.ts';

const Pair = ({
  name,
  children,
  main,
  className = '',
}: {
  name: ReactNode;
  children: ReactNode;
  main?: boolean;
  className?: string;
}): JSX.Element => (
  <div className={`h-pair ${className}`}>
    <dt>{name}</dt>
    <dd className={main ? 'main' : ''}>{children}</dd>
  </div>
);
const Sum = ({ of }: { of: Dec }): JSX.Element => <span className={tone(of)}>{cash(of, true)}</span>;
const named = (a: Asset): string => a.name ?? a.symbol;
const set = (x: string): x is Dec => /^\d/.test(x);

/** An order before it is sent. Until the review is there the same figures come from what they asked for. */
export function OrderCard({
  a,
  m,
  p,
  draft: d,
  v,
}: {
  a: Asset;
  m: Market | null;
  p: Position | null;
  draft: Draft;
  v: Preview | undefined;
}): JSX.Element {
  const plug = usePlug(),
    account = useKnown(plug.account),
    sums = shownOpenSums(v),
    // One loss, counted from the price that stands beside it.
    ifStop = v ? ((d.do === 'open' ? stopOf(v).near : null) ?? atStop(v)) : null,
    stop = 'stop' in d && set(d.stop as string) ? (d.stop as Dec) : null,
    side = d.do === 'open' ? d.side : (p?.side ?? 'long'),
    fees = v && stop && ifStop && d.do === 'open' && v.effect === 'opens' ? feesOf(v, side, stop, ifStop) : null,
    size = v?.size ? `${many(v.size, 8)} ${a.symbol}` : '–';
  return (
    <dl className="h-card" aria-label={PLAY_MONEY}>
      <Pair name={<b>{PLAY_MONEY}</b>} main>
        {cash(account && totalOf(account))}
      </Pair>
      {d.do === 'protect' ? (
        <>
          <Pair name={`${named(a)} ${side}`}>{p ? `${many(p.size, 8)} ${a.symbol}` : '–'}</Pair>
          <Pair name="Entry">{priced(m, p?.entry)}</Pair>
          <Pair name="Open P&L">{p ? <Sum of={madeInCents(p)} /> : '–'}</Pair>
          <Pair name={`Active ${stopNoun(side)}`} className="rule">
            {p?.stop ? priced(m, p.stop.trigger) : 'None'}
          </Pair>
          <Pair name={`New ${stopNoun(side)}`} main>
            {priced(m, stop)}
          </Pair>
          <Pair name={`At new ${stopNoun(side)}, with fees`} main>
            <span className={tone(ifStop)}>{makes(ifStop)}</span>
          </Pair>
        </>
      ) : d.do === 'close' ? (
        <>
          <Pair name={`${named(a)} ${side}`}>{p ? `${many(p.size, 8)} ${a.symbol}` : size}</Pair>
          <Pair name="Closes">{size}</Pair>
          <Pair name="Entry">{priced(m, p?.entry)}</Pair>
          <Pair name={d.kind === 'limit' ? 'Limit' : 'Price about'}>{priced(m, v?.price)}</Pair>
          <Pair name="After fees" main className="rule">
            {v?.earns ? <span className={tone(v.earns.amount)}>{makes(v.earns.amount)}</span> : '–'}
          </Pair>
          <Pair name="Exit fee">{costs(v?.fee)}</Pair>
          <Pair name="Available after">{cash(sums.freeAfter)}</Pair>
        </>
      ) : (
        <>
          <Pair name={`${named(a)} ${side}`}>{size}</Pair>
          <Pair name={'kind' in d && d.kind === 'limit' ? 'Limit' : 'Price about'}>{priced(m, v?.price)}</Pair>
          <Pair name="Value">{cash(v?.value)}</Pair>
          <Pair name={`${stopCap(side)} price`} main className="rule">
            {stop ? priced(m, stop) : 'None'}
          </Pair>
          {ifStop ? (
            <Pair name={`At ${stopNoun(side)}, with fees`} main>
              <span className={tone(ifStop)}>{makes(ifStop)}</span>
            </Pair>
          ) : null}
          <Pair name={fees ? `Fees · ${side === 'long' ? 'buy' : 'sell'} + exit` : 'Fee'}>
            {fees ? `${costs(v!.fee)} + ${cash(fees.out)}` : costs(v?.fee)}
          </Pair>
          <Pair name="Available after">{cash(sums.freeAfter)}</Pair>
        </>
      )}
    </dl>
  );
}
/** The open trade of the money in this browser. */
export function PlayCard({
  a,
  m,
  p,
  stop,
  ifStop,
}: {
  a: Asset;
  m: Market | null;
  p: Position;
  stop: Dec | null;
  ifStop: Dec | null;
}): JSX.Element {
  const account = useKnown(usePlug().account);
  return (
    <dl className="h-card" aria-label={PLAY_MONEY}>
      <Pair name={<b>{PLAY_MONEY}</b>} main>
        {cash(account && totalOf(account))}
      </Pair>
      <Pair name={`${named(a)} ${p.side}`}>
        {many(p.size, 8)} {a.symbol}
      </Pair>
      <Pair name="Entry">{priced(m, p.entry)}</Pair>
      <Pair name="Open P&L">
        <Sum of={madeInCents(p)} />
      </Pair>
      <Pair name={`Active ${stopNoun(p.side)}`} main className="rule">
        {stop ? priced(m, stop) : <span className="warn">None</span>}
      </Pair>
      {ifStop ? (
        <Pair name={`At ${stopNoun(p.side)}, with fees`} main>
          <span className={tone(ifStop)}>{makes(ifStop)}</span>
        </Pair>
      ) : null}
      {p.target ? <Pair name="Target">{priced(m, p.target.trigger)}</Pair> : null}
      <Pair name="Value">{cash(p.value)}</Pair>
      <Pair name="Available">{cash(account?.free)}</Pair>
    </dl>
  );
}
/** The trades of an address they gave. It says where they were read and when. */
export function OwnCard({
  a,
  m,
  p,
  last,
  ended,
  before,
}: {
  a: Asset;
  m: Market | null;
  p: Position | null;
  last: LastTrade | null;
  ended: Ended | null;
  before: Known<Before>;
}): JSX.Element {
  const plug = usePlug(),
    { address = null, at = 0 } = plug.borrowed ?? {},
    markets = useKnown(plug.positions),
    today = (t: number): string => (new Date(t).toDateString() === new Date().toDateString() ? hour(t) : `${day(t)}, ${hour(t)}`);
  return (
    <dl className="h-card" aria-label="Your trades">
      <div className="h-pair">
        <dt>
          <b>{address ? short(address) : 'Public account'}</b>
        </dt>
        <dd>
          <small>
            Hyperliquid · Read <time dateTime={new Date(at).toISOString()}>{hour(at)}</time>
          </small>
        </dd>
      </div>
      {last ? (
        <>
          <Pair name={last.newest ? `Last trade · ${today(last.closedAt)}` : `Closed ${today(last.closedAt)}`} main>
            <Sum of={last.left} />
          </Pair>
          <Pair name={<small>Trading profit</small>}>{cash(last.made, true)}</Pair>
          <Pair name={<small>Fees</small>}>{cash(last.fees, true)}</Pair>
          <Pair name={<small>Funding</small>}>
            {last.funding !== null ? cash(last.funding, true) : last.reading ? 'Being read' : 'Not known'}
          </Pair>
        </>
      ) : ended ? (
        <Pair name={`Last trade · ${today(ended.at)}`}>{ended.reading ? 'Being read' : 'Result not known'}</Pair>
      ) : (
        <Pair name="Last trade">
          <span role="status">
            {before.is === 'loading' ? 'Being read…' : before.is === 'unknown' ? 'Can’t be read right now' : `None in ${named(a)}`}
          </span>
        </Pair>
      )}
      {p ? (
        <>
          <Pair name="Open position" className="rule">
            {many(p.size, 8)} {a.symbol} {p.side}
          </Pair>
          <Pair name="Entry">{priced(m, p.entry)}</Pair>
          <Pair name="Open P&L">
            <Sum of={madeInCents(p)} />
          </Pair>
        </>
      ) : (
        <Pair name="Open position" className="rule">
          {markets ? 'None' : '–'}
        </Pair>
      )}
    </dl>
  );
}
/** What else is open on that account. A press goes there. */
export function OwnElsewhere({ but, go }: { but: string; go(market: string): void }): JSX.Element | null {
  const plug = usePlug(),
    all = (useKnown(plug.positions) ?? []).filter((x) => x.market !== but),
    most = 12;
  if (!all.length) return null;
  return (
    <section className="h-else">
      <h3>
        Also open <small>{all.length}</small>
      </h3>
      {[...all]
        .sort((x, y) => Number(y.value) - Number(x.value))
        .slice(0, most)
        .map((x) => (
          <button key={x.market} type="button" onClick={() => go(x.market)}>
            <span>
              {baseOf(plug, x.market)}{' '}
              <small className={x.side === 'long' ? 'up' : 'down'}>{x.side === 'long' ? '▲ Long' : '▼ Short'}</small>
            </span>
            <span>{cash(x.value)}</span>
            <Sum of={madeInCents(x)} />
          </button>
        ))}
      {all.length > most ? <p>{all.length - most} smaller ones stand on Home.</p> : null}
    </section>
  );
}
