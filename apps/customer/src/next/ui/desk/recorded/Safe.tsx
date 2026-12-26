/**
 * On the desk of an account that was only read, in the place where the recorded hour asked: whether it is safe, a stop to try on it, and then the ten
 * minutes that cost it most. The stop stands on this desk alone, and every figure of the desk goes with it.
 */
import { useEffect, useEffectEvent, useState } from 'react';
import { moved } from '../../../base/at-price';
import { coverOf } from '../../../base/cover';
import { abs, add, cmp, isDec, mul, sub } from '../../../base/dec';
import { against, DEFAULT_MOVE, moveOf } from '../../../base/trade-risk';
import type { Dec, Live, Market, Position } from '../../../plug';
import type { Tried } from '../../../plug/copy';
import { still } from '../../../base/known';
import { cash, price, useFeed, usePlug, useShell, val } from '../core';
import { dateTime } from '../../replay/format';
import { Choice, StopPick } from './Decide';
import { firstStop, liveRoom, roundUp } from './steps';
import { useTheirs, type Theirs } from './theirs';
import { Worth } from './Worth';

export const NOTHING_TRIED: Live<Tried | null> = still<Tried | null>({ is: 'known', value: null, at: 0 });
const falls = (r: Position): string => (r.side === 'long' ? 'falls' : 'rises');

/** The ten minutes of this account, once they were found. */
function Costliest({ theirs, first }: { theirs: Theirs; /** It is the next step, and not only the one after. */ first: boolean }) {
  const { began, turn, turns, fault } = theirs;
  if (began === null && !fault) return null;
  return (
    <div className="ownTrades">
      <h3>{began ? `Its worst ten minutes: ${dateTime(began)}` : 'Looking for its worst ten minutes…'}</h3>
      <p role={fault ? 'alert' : undefined} className={fault ? 'warn' : undefined}>
        {fault || 'This desk goes back to that moment. What would you have done?'}
      </p>
      {began ? (
        <button type="button" className={first ? 'primary' : 'minor'} disabled={turns} onClick={turn}>
          {turns ? 'Opening…' : 'Take over that moment'}
        </button>
      ) : null}
    </div>
  );
}
/** The trade in front has no stop: what a fall costs it, and what one would change. */
function Bare({ r, m, tried, theirs, more }: { r: Position; m: Market; tried: Tried | null; theirs: Theirs; more: number }) {
  const p = usePlug(),
    [typing, type] = useState(false),
    [typed, write] = useState<string | null>(null),
    long = r.side === 'long',
    room = liveRoom(r),
    finest = m.priceStep(r.mark),
    // It is theirs once they press. Until then it only stands there, and the price may go on.
    [first] = useState(() => firstStop(r, finest, room)),
    here = tried?.market === r.market ? tried.stop : null,
    weighed = theirs.weighs?.market === r.market ? theirs.weighs.stop : null,
    stop = typed ?? here ?? weighed ?? first ?? '',
    valid = isDec(stop) && cmp(stop, '0') > 0,
    // Behind the price of now, and before the one that ends the trade.
    wrong = !valid
      ? 'Name a price.'
      : (long ? cmp(stop, r.mark) >= 0 : cmp(stop, r.mark) <= 0)
        ? `It has to stand ${long ? 'below' : 'above'} ${price(r.mark, m)}.`
        : r.liquidation !== null && (long ? cmp(stop, r.liquidation) <= 0 : cmp(stop, r.liquidation) >= 0)
          ? 'The exchange would close it before that.'
          : null,
    step = roundUp(mul(room, '0.05', 'ceil'), finest),
    bare = moved(r.side, r.size, r.mark, long ? mul(r.mark, '0.95', 'half-up') : mul(r.mark, '1.05', 'half-up')),
    asIs = moveOf(p.whatIf, r, against(r, DEFAULT_MOVE)),
    now = asIs.change;
  const set = (next: string): void => {
    if (here !== null) p.borrowed?.tried?.set({ market: r.market, stop: next });
    else theirs.weigh({ market: r.market, stop: next });
  };
  const named = (next: string): void => {
    if (isDec(next) && cmp(next, '0') > 0) set(next);
    write(next);
  };
  const nudge = (by: 1 | -1): void => {
    if (!valid) return;
    write(null);
    set(by > 0 ? add(stop, step) : sub(stop, step));
  };
  // The chart shows where it would stand, from the first look on.
  const weigh = theirs.weigh;
  useEffect(() => {
    if (first && weighed === null && here === null) weigh({ market: r.market, stop: first });
  }, [first, weighed, here, weigh, r.market]);
  const take = (): void => {
    if (wrong) return;
    p.borrowed?.tried?.set(here === null ? { market: r.market, stop } : null);
  };
  const atStop = valid ? moved(r.side, r.size, r.mark, stop) : null,
    gone = here !== null && now !== null,
    less = gone && cmp(now, bare) > 0;
  return (
    <>
      <small className="kicker">{here === null ? 'Is this account safe?' : 'Only tried here. Nothing was sent.'}</small>
      <h2 role="status">
        {here === null
          ? `No. Its ${m.base} ${r.side} has no stop.`
          : less
            ? `A 5% ${long ? 'fall' : 'rise'} now costs ${cash(abs(now))}, not ${cash(abs(bare))}.`
            : `A 5% ${long ? 'fall' : 'rise'} still costs ${cash(abs(bare))}. The stop stands farther away.`}
      </h2>
      {here === null && (
        <p>
          If {m.base} {falls(r)} 5%, it loses {cash(abs(now ?? bare))}.
          {more > 0 ? ` ${more} more ${more === 1 ? 'trade has' : 'trades have'} none either.` : ''}
        </p>
      )}
      <div className="picks">
        <Choice
          name={here === null ? 'Set a stop' : 'Stop'}
          busy={false}
          off={!!wrong}
          chosen={here !== null}
          take={take}
          does={
            wrong ??
            (here === null
              ? `${long ? 'Sells' : 'Buys back'} all of it there`
              : `${long ? 'Sells' : 'Buys back'} all of it there. Press to take it off`)
          }
          sum={atStop === null || wrong ? null : <i className="neg">{cash(atStop, true)}</i>}
        >
          <StopPick
            value={typing ? stop : valid ? price(stop, m) : stop}
            fits={valid}
            nudge={nudge}
            type={named}
            typing={(on) => {
              type(on);
              if (!on) write(null);
            }}
            enter={take}
          />
        </Choice>
      </div>
      <Costliest theirs={theirs} first={here !== null} />
      <Worth
        r={r}
        m={m}
        room={room}
        ways={[
          { name: 'No stop', on: here === null, at: (x) => sub(x.profit, r.profit) },
          {
            name: 'With it',
            on: here !== null,
            at: (x) =>
              atStop === null || wrong
                ? null
                : (long ? cmp(x.price, stop) <= 0 : cmp(x.price, stop) >= 0)
                  ? atStop
                  : sub(x.profit, r.profit),
          },
        ]}
        says="From now, before fees."
      />
    </>
  );
}

export function Safe({ m }: { m: Market }) {
  const p = usePlug(),
    theirs = useTheirs()!,
    list = val(useFeed(p.positions)),
    tried = val(useFeed(p.borrowed?.tried ?? NOTHING_TRIED)) ?? null,
    r = list?.find((x) => x.market === m.id),
    bare = list?.filter((x) => coverOf(x).is === 'none') ?? [],
    isBare = !!r && (tried?.market === r.market || coverOf(r).is === 'none');
  const key = useEffectEvent((e: KeyboardEvent): void => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.repeat) return;
    if (document.querySelector('dialog[open], :popover-open, [role=menu], .later.over')) return;
    if (e.target instanceof HTMLElement && e.target.matches('input, textarea, select')) return e.target.blur();
    e.preventDefault();
    theirs.show(false);
  });
  useEffect(() => {
    const listen = (e: KeyboardEvent): void => key(e);
    window.addEventListener('keydown', listen);
    return () => window.removeEventListener('keydown', listen);
  }, []);
  if (!list) return null;
  const unread = list.some((x) => coverOf(x).is === 'unread'),
    all = list.reduce((sum, x) => add(sum, moveOf(p.whatIf, x, against(x, DEFAULT_MOVE)).change ?? '0'), '0');
  return (
    <section className="curtain" data-at="safe" tabIndex={-1} aria-label="Is this account safe?" onPointerDown={(e) => e.stopPropagation()}>
      <div className="curtainIn">
        {r && isBare ? (
          <Bare key={r.market} r={r} m={m} tried={tried} theirs={theirs} more={bare.filter((x) => x.market !== r.market).length} />
        ) : (
          <>
            <small className="kicker">Is this account safe?</small>
            <h2 role="status">
              {!list.length
                ? 'Nothing is open here now.'
                : unread
                  ? 'Its stops couldn’t be read.'
                  : bare.length
                    ? `No. ${bare.length} of ${list.length} trades have no stop.`
                    : 'Every trade here has a stop.'}
            </h2>
            <p>
              {!list.length
                ? 'So nothing can be lost at this moment. Its past says more.'
                : `If each price moves 5% against it, it loses ${cash(abs(all))}.`}
            </p>
            {bare.length > 0 && <NextBare r={bare[0]!} />}
            <Costliest theirs={theirs} first={!bare.length} />
          </>
        )}
        <div className="curtainFoot">
          <span />
          <button type="button" className="leave" onClick={() => theirs.show(false)}>
            Just look around <kbd>Esc</kbd>
          </button>
        </div>
      </div>
    </section>
  );
}
function NextBare({ r }: { r: Position }) {
  const { go } = useShell();
  return (
    <div className="ownTrades">
      <button type="button" className="primary" onClick={() => go('desk', r.market)}>
        Look at {r.market.replace(/^[^:]*:/, '').replace(/-PERP$/, '')}
      </button>
    </div>
  );
}
