/**
 * What the desk shows whoever has no account yet, where their own trades would stand: one real trade of a recorded hour, and the ten minutes
 * after it that nobody has shown them. Every size, price and time here is read from the loaded session.
 */
import { memo, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { firstLook, offeredOf } from '../../../base/first-look';
import { recordedDone, recordedOn, recordedSession, takeOver } from '../../../base/recorded';
import { holds, whenOf } from '../../../base/recorded-words';
import { abs, cmp, div, sub, toPixel } from '../../../base/dec';
import { clockTime, dayHeading } from '../../../base/shared';
import type { Live } from '../../../plug';
import type { Book, CopyNow } from '../../../plug/copy';
import type { ReplayPosition, ReplayScenarioPublic } from '../../../plug/replay';
import { spaced } from '../../glass/apart';
import { cash, farOff, Icon, price, tone, useFeed, useMarket, usePlug, useShell, val } from '../core';
import './take-over.css';

const NONE: Live<ReplayScenarioPublic> = { read: () => NOT_HERE, watch: () => () => {} };
const NOT_HERE = { is: 'unknown', why: '' } as const;
const NO_BOOKS: Live<readonly Book[]> = { read: () => NOT_HERE, watch: () => () => {} },
  NO_COPY: Live<CopyNow> = { read: () => NOT_HERE, watch: () => () => {} };
const MINUTE = 60_000;

/** They look around without an account of their own, at the desk as it is now. */
export function useVisits(): boolean {
  const p = usePlug(),
    who = val(useFeed(p.who));
  return p.mode !== 'watching' && p.replayAt === undefined && who?.as === 'visitor';
}
/** Nobody is signed in here, and the desk has a better word for that than "Sign in to see it." */
export function useGuest(): boolean {
  return useVisits() && recordedOn();
}

/** The hour before, minute by minute, and the room of the ten that are still hidden. */
const Hour = memo(function Hour({ of: s, position: p }: { of: ReplayScenarioPublic; position: ReplayPosition }) {
  const host = useRef<HTMLDivElement>(null),
    [{ w, h }, measure] = useState({ w: 0, h: 0 }),
    m = useMarket(p.symbol);
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const read = (): void =>
      measure((was) => (was.w === el.clientWidth && was.h === el.clientHeight ? was : { w: el.clientWidth, h: el.clientHeight }));
    read();
    const eye = new ResizeObserver(read);
    eye.observe(el);
    return () => eye.disconnect();
  }, []);
  const rows = useMemo(() => {
    const all = s.leadCandles.find((c) => c.symbol === p.symbol)?.candles ?? [];
    return all
      .filter((c) => c.openMs < s.startMs)
      .map((c) => ({ t: c.openMs, o: toPixel(c.openPrice), h: toPixel(c.highPrice), l: toPixel(c.lowPrice), c: toPixel(c.closePrice) }));
  }, [s, p.symbol]);
  const draw = w > 150 && h > 56 && rows.length > 1;
  const hidden = Math.round((s.endMs - s.startMs) / MINUTE),
    liq = p.liquidationPrice,
    levels = [toPixel(p.entryPrice), ...(liq ? [toPixel(liq)] : [])],
    top = Math.max(...rows.map((c) => c.h), ...levels),
    low = Math.min(...rows.map((c) => c.l), ...levels),
    gutter = 76,
    foot = 17,
    slot = (w - gutter) / (rows.length + hidden),
    body = Math.max(1, Math.floor(slot * 0.68)),
    air = 7,
    y = (v: number): number => air + ((top - v) / (top - low || 1)) * (h - foot - air * 2),
    x = (i: number): number => i * slot + slot / 2,
    now = rows.length * slot,
    // In a narrow box the hidden ten minutes are no wider than one hour's name: then their end isn't said, their beginning is.
    ends = w - gutter - now >= 56,
    quarter = spaced(
      rows.flatMap((c, i) => (c.t % (15 * MINUTE) === 0 && i > 2 ? [{ x: x(i), t: c.t }] : [])),
      [now],
      42,
    ),
    mark = toPixel(p.markPrice),
    said = [
      { at: y(levels[0]!), words: 'Entry', value: price(p.entryPrice, m), kind: '' },
      ...(liq ? [{ at: y(levels[1]!), words: 'Liq.', value: price(liq, m), kind: 'liq' }] : []),
      { at: y(mark), words: '', value: price(p.markPrice, m), kind: 'now' },
    ].sort((a, b) => a.at - b.at);
  // Two prices that lie on each other are read as neither.
  for (let i = 1; i < said.length; i++) said[i]!.at = Math.max(said[i]!.at, said[i - 1]!.at + 13);
  return (
    <div className="hourBefore" ref={host} aria-hidden>
      {draw && (
        <svg width={w} height={h}>
          <rect className="hiddenRoom" x={now} y={0} width={w - gutter - now} height={h - foot} />
          <line className="edge" x1={Math.round(now) + 0.5} x2={Math.round(now) + 0.5} y1={0} y2={h - foot} />
          <line className="level" x1={0} x2={w - gutter} y1={y(levels[0]!)} y2={y(levels[0]!)} />
          {liq && <line className="level liq" x1={0} x2={w - gutter} y1={y(levels[1]!)} y2={y(levels[1]!)} />}
          <line className="level now" x1={now} x2={w - gutter} y1={y(mark)} y2={y(mark)} />
          {rows.map((c, i) => {
            const up = c.c >= c.o;
            return (
              <g key={c.t} className={up ? 'rise' : 'fall'}>
                <rect x={Math.round(x(i)) - 0.5} y={y(c.h)} width={1} height={Math.max(1, y(c.l) - y(c.h))} />
                <rect
                  x={Math.round(x(i)) - body / 2}
                  y={y(Math.max(c.o, c.c))}
                  width={body}
                  height={Math.max(1, Math.abs(y(c.o) - y(c.c)))}
                />
              </g>
            );
          })}
          {quarter.map((q) => (
            <text key={q.t} x={q.x} y={h - 4} textAnchor="middle">
              {clockTime(q.t, 'device', { bare: true })}
            </text>
          ))}
          <text className="edgeTime" x={now} y={h - 4} textAnchor="middle">
            {clockTime(s.startMs, 'device', { bare: true })}
          </text>
          {ends && (
            <text x={w - gutter} y={h - 4} textAnchor="end">
              {clockTime(s.endMs, 'device', { bare: true })}
            </text>
          )}
          {said.map((one) => (
            <text key={one.words} className={one.kind} x={w - 4} y={one.at + 3.5} textAnchor="end">
              {one.words && <tspan className="name">{one.words} </tspan>}
              {one.value}
            </text>
          ))}
        </svg>
      )}
    </div>
  );
});

/** Their own trades are one press away too: where Home reads a public address, or borrows an account. */
function useOwnTrades(): () => void {
  const p = usePlug(),
    { go } = useShell();
  return () => (p.copy ? firstLook(p.copy, () => go('home')) : go('home'));
}

/** They have seen the recorded trade. Without an address or an account of their own the next thing worth seeing here is somebody's real one. */
function Lent({ own, children }: { own: () => void; children: ReactNode }) {
  const { copy } = usePlug(),
    book = offeredOf(val(useFeed(copy?.books ?? NO_BOOKS))),
    now = val(useFeed(copy?.now ?? NO_COPY)),
    reads = now?.at === 'reading';
  return (
    <div className="guestLine">
      <span role="status" className={now?.at === 'failed' ? 'warn' : undefined}>
        {now?.at === 'failed' ? now.words : reads ? 'Reading the account…' : 'Your trades stand here once you sign in.'}
      </span>
      <div className="guestActs">
        {copy && book && (
          <button type="button" className="primary" disabled={reads} onClick={() => void copy.read({ book: book.id })}>
            Look at a real account
          </button>
        )}
        <button type="button" className="minor" onClick={own}>
          Use my own trades
        </button>
        {children}
      </div>
    </div>
  );
}

/** Stands in the empty Positions box of a desk nobody is signed in to. */
export function TakeOver() {
  const p = usePlug(),
    own = useOwnTrades(),
    session = useFeed(p.replay ? recordedSession(p.replay) : NONE),
    s = val(session),
    first = s?.positions.find((x) => x.symbol === s.primaryMarket) ?? s?.positions[0],
    m = useMarket(first?.symbol ?? ''),
    [done, know] = useState(recordedDone),
    [late, wait] = useState(false);
  // The desk is kept while somebody is at Home with what came of it: back here it is no longer put in front of them.
  useLayoutEffect(() => know(recordedDone()), []);
  useEffect(() => {
    const timer = setTimeout(() => wait(true), 1_200);
    return () => clearTimeout(timer);
  }, []);
  const open = (): void => {
    if (!s) return;
    takeOver(s.id);
  };
  if (!s || !first || done)
    return session.is === 'loading' && !late ? null : (
      <Lent own={own}>
        {s && first && (
          <button type="button" className="minor" onClick={open}>
            {dayHeading(s.startMs, 'device')} again
          </button>
        )}
      </Lent>
    );
  const liq = first.liquidationPrice,
    room = liq && cmp(first.markPrice, '0') > 0 ? div(abs(sub(first.markPrice, liq)), first.markPrice, 'half-up') : null;
  return (
    <div className="takeOver">
      <div className="takeOverWords">
        <small>{whenOf(s)} · Recorded prices</small>
        <h3>{holds(s)}</h3>
        <p>The next ten minutes are hidden.</p>
        <dl>
          <div>
            <dt>Entry</dt>
            <dd>{price(first.entryPrice, m)}</dd>
          </div>
          <div>
            <dt>Price</dt>
            <dd>{price(first.markPrice, m)}</dd>
          </div>
          <div>
            <dt>Open P&amp;L</dt>
            <dd className={tone(s.openProfit)}>{cash(s.openProfit, true)}</dd>
          </div>
          {liq && (
            <div>
              <dt>Liquidation</dt>
              <dd>
                {price(liq, m)} <small>{farOff(room)}</small>
              </dd>
            </div>
          )}
        </dl>
        <div className="guestActs">
          <button type="button" className="primary" onClick={open}>
            Take over this trade
          </button>
          <button type="button" className="minor" onClick={own}>
            Use my own trades
          </button>
        </div>
      </div>
      <Hour of={s} position={first} />
    </div>
  );
}

/** What a panel about their own account says to somebody who has none here: the door, never "Sign in to see it." with nothing to press. */
export function GuestDoor({ says }: { says: string }) {
  const { go } = useShell();
  return (
    <>
      <p className="muted">{says}</p>
      <button type="button" className="primary" onClick={() => go('door')}>
        Sign in
      </button>
      <div className="moneyLines">
        <button type="button" className="spread" onClick={() => go('door', undefined, 'new')}>
          Create an account
          <Icon name="arrow" size={13} />
        </button>
      </div>
    </>
  );
}

/** Stands in the empty account box. */
export function GuestAccount() {
  const { go } = useShell();
  return (
    <div className="guestAccount">
      <span>No account open</span>
      <small>Prices, charts and books here are live.</small>
      <i className="grow" />
      <button type="button" className="spread" onClick={() => go('door')}>
        Sign in
        <Icon name="arrow" size={13} />
      </button>
      <button type="button" className="spread" onClick={() => go('door', undefined, 'new')}>
        Create an account
        <Icon name="arrow" size={13} />
      </button>
    </div>
  );
}
