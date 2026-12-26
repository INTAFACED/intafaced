/**
 * On the desk of an account that was only read, in the place where the recorded hour asked: whether it is safe, a stop to try on it, and then the ten
 * minutes that cost it most. The stop stands on this desk alone, and every figure of the desk goes with it.
 */
import { useContext, useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { coverOf } from '../../../base/cover';
import { abs, add, cmp, isDec, mul, sub } from '../../../base/dec';
import { pageNow } from '../../../base/first-look';
import { didBefore, FIRST, recordedDone, takeOver, type Came } from '../../../base/recorded';
import { stopFor, stopNoun, withA } from '../../../base/stop-words';
import { against, DEFAULT_MOVE, moveOf } from '../../../base/trade-risk';
import type { Dec, Live, Market, Plug, Position } from '../../../plug';
import type { Tried } from '../../../plug/copy';
import type { ReplayHeld } from '../../../plug/replay';
import { still } from '../../../base/known';
import { clockTime } from '../../../base/shared';
import { cash, price, tone, units, useFeed, usePlug, useShell, val } from '../core';
import { coinOf, dateTime, pastOf, usd } from '../../replay/format';
import { heldRows, lostInThem, theTrades } from '../../replay/receipt';
import { Choice, StopPick } from './Decide';
import { useKeysHere } from './keys';
import { OwnNext, TakeAlong } from './Own';
import { firstStop, liveRoom, roundUp } from './steps';
import { goesFirst, goFirst, HoursContext } from './now';
import { firstTrade, isBare, lacks, useTheirs, type Theirs } from './theirs';
import { Fall } from './Race';
import { Worth } from './Worth';

export const NOTHING_TRIED: Live<Tried | null> = still<Tried | null>({ is: 'known', value: null, at: 0 });

/** The ten minutes of this account, once they were found. Where it has none, what comes after them. Nobody stands before a wall here. */
function Costliest({
  theirs,
  first,
  drawn,
}: {
  theirs: Theirs;
  /** It is the next step, and not only the one after. */ first: boolean;
  /** There is room for its line. */ drawn: boolean;
}) {
  const { began, held, phase, again, why, turn, turns, fault } = theirs,
    lost = lostInThem(held),
    look = first ? 'primary' : 'minor';
  if (began === null && !again && !fault) return <NoneFound look={look} />;
  return (
    <div className="ownTrades">
      <h3 role="status">
        {lost && held ? (
          <>
            {theTrades(held, 'Its')} lost <span className="neg">{cash(lost)}</span> in ten minutes
          </>
        ) : began ? (
          `Its worst ten minutes: ${dateTime(began)}`
        ) : again ? (
          'Its worst ten minutes weren’t found.'
        ) : (
          'Looking for its worst ten minutes…'
        )}
      </h3>
      <p role={fault ? 'alert' : undefined} className={fault ? 'warn' : undefined}>
        {fault ||
          (began ? (
            <>
              {lost && `${dateTime(began)}. `}This desk goes back to that moment.
              <span className="aside"> What would you have done?</span>
            </>
          ) : again ? (
            why || 'Hyperliquid didn’t answer in time.'
          ) : (
            phase || 'This can take a minute. The desk is yours meanwhile.'
          ))}
      </p>
      {drawn && lost && held && <Fall of={held} />}
      {began ? (
        <button type="button" className={look} disabled={turns} onClick={() => turn()}>
          {turns ? 'Opening…' : 'Replay these ten minutes'}
        </button>
      ) : again ? (
        <button type="button" className={look} onClick={again}>
          Look again
        </button>
      ) : null}
    </div>
  );
}
/** After the ten minutes nobody is asked into them again. What comes then is their own trades, and where these are theirs, to take them along. */
function Then({ missed, look }: { missed: Came | null; look?: 'primary' | 'minor' }) {
  const p = usePlug(),
    hours = useContext(HoursContext);
  return (
    <>
      {missed && <Missed of={missed} />}
      {p.borrowed?.address === null && p.look ? (
        <OwnNext live={p} opens={false} look={look} ahead={(from) => void hours?.ahead?.(from)} />
      ) : (
        <TakeAlong look="minor" />
      )}
    </>
  );
}
/** They decided and went before the end. What it came to waits for them here. */
function Missed({ of: { decision, difference, many, side } }: { of: Came }) {
  const { who, did, sum, good } = pastOf(decision, difference, many, side);
  return (
    <h3 className="missed" role="status">
      {who} {did} {sum !== null && <span className={good ? 'pos' : 'neg'}>{usd(sum)}</span>} in those ten minutes.
    </h3>
  );
}
/** So long after the panel has opened the ten minutes may still take its head. Later somebody is reading what stands there. */
const LATE_MS = 1_500;
/** Of an account that the app lent: whose stop is missing is nobody's worry here, but what ten minutes did to it can be seen. So that comes first. */
function useLeads(p: Plug, theirs: Theirs, tried: Tried | null): boolean {
  const found = !!theirs.began,
    [leads, lead] = useState(found),
    opened = useRef(Date.now());
  useEffect(() => {
    if (found && Date.now() - opened.current < LATE_MS) lead(true);
  }, [found]);
  return leads && found && !theirs.stops && !theirs.been && !theirs.lived && !tried && !!p.borrowed && p.borrowed.address === null;
}
/** The trade before it was an example. Whose this is, nobody has to guess. */
const REAL = 'A real account · ';
function Lead({ theirs: { began, held, turn, turns, fault } }: { theirs: Theirs }) {
  const lost = lostInThem(held),
    at = clockTime(began!, 'device', { bare: true }),
    when = held ? `${dateTime(began!)} to ${clockTime(held.endMs, 'device', { bare: true })}` : '',
    [did] = useState(didBefore);
  // They have decided about the recorded trade a moment ago. Here it says what the same would have come to, and nobody asks them again.
  if (did && lost && held?.closing) {
    const same = pastOf(did === 'nothing' ? null : { kind: 'close_all' }, held.closing, true),
      // The two sums of the headline, so that whoever takes one from the other finds it.
      cost = sub(lost, held.closing);
    if (same.sum !== null)
      return (
        <>
          <small className="kicker">{REAL + when}</small>
          <h2 role="status">
            You {did === 'nothing' ? 'did nothing' : 'closed'}. Here that {same.did}{' '}
            <span className={same.good ? 'pos' : 'neg'}>{usd(same.sum)}</span>.
          </h2>
          <p role={fault ? 'alert' : undefined} className={fault ? 'warn' : undefined}>
            {fault ||
              `${theTrades(held, 'Its')} lost ${cash(lost)} in ten minutes.${
                cmp(cost, '0') > 0 ? ` Closing ${held.trades === 1 ? 'it' : 'them'} cost ${cash(cost)}.` : ''
              }`}
          </p>
          <button type="button" className="primary lead" disabled={turns} onClick={() => turn(did)}>
            {turns ? 'Opening…' : 'Watch these ten minutes'}
          </button>
          <Stood held={held} made />
          <Fall of={held} whole />
        </>
      );
  }
  return (
    <>
      <small className="kicker">{lost && held ? REAL + when : 'Look back first'}</small>
      <h2 role="status">
        {lost && held ? (
          <>
            {theTrades(held, 'Its')} lost <span className="neg">{cash(lost)}</span> in ten minutes.
          </>
        ) : (
          `Its worst ten minutes: ${dateTime(began!)}.`
        )}
      </h2>
      <p role={fault ? 'alert' : undefined} className={fault ? 'warn' : undefined}>
        {fault || `This desk goes back to ${at}. What would you have done?`}
      </p>
      <button type="button" className="primary lead" disabled={turns} onClick={() => turn()}>
        {turns ? 'Opening…' : 'Replay these ten minutes'}
      </button>
      {held && <Stood held={held} />}
      {lost && held && <Fall of={held} whole />}
    </>
  );
}
/** What it held when they began, in the place where the two accounts stand once they are over. */
function Stood({ held, made = false }: { held: ReplayHeld; /** They have decided, so it says which of them it was. */ made?: boolean }) {
  return (
    <dl className="two stood">
      <div className="heads">
        <dt>At {clockTime(held.startMs, 'device', { bare: true })}</dt>
        <dd>Size</dd>
        <dd>{made ? `By ${clockTime(held.endMs, 'device', { bare: true })}` : 'Value'}</dd>
      </div>
      {heldRows(held, made, 5).map(({ key, of, name, size, sum }) => (
        <div key={key}>
          <dt>{of ? `${coinOf(name)} ${of.side}` : name}</dt>
          <dd>{size && units(size)}</dd>
          <dd className={made ? tone(sum) : undefined}>{cash(sum, made)}</dd>
        </div>
      ))}
    </dl>
  );
}
/** What is asked about today: at the head of the panel, or under the ten minutes. */
function Today({
  under,
  asks,
  children,
  more,
  head,
  least,
}: {
  under: boolean;
  asks: string;
  children: ReactNode;
  more: ReactNode;
  head?: RefObject<HTMLDivElement | null>;
  /** So high at least, while somebody presses on what stands under it. */ least?: number | undefined;
}) {
  return under ? (
    <div className="today">
      <h3>{children}</h3>
      {more}
    </div>
  ) : (
    <div ref={head} className="overPicks" style={least ? { minHeight: least } : undefined}>
      <small className="kicker">{asks}</small>
      <h2 role="status">{children}</h2>
      {more}
    </div>
  );
}
/** It has no such minutes, or nobody can show them: another account that the app lends, and else the recorded trade for whoever hasn't lived it. */
function NoneFound({ look }: { look: 'primary' | 'minor' }) {
  const another = usePlug().borrowed?.another,
    hours = useContext(HoursContext);
  const [reads, wait] = useState(false),
    [fault, tell] = useState('');
  if (!another && (recordedDone() || !hours)) return <TakeAlong look={look} />;
  return (
    <div className="ownTrades">
      <h3>No costly ten minutes to show here.</h3>
      <p role={fault ? 'alert' : undefined} className={fault ? 'warn' : undefined}>
        {fault || (another ? 'Another public account may have some.' : `A recorded trade has some: 2.5 BTC, and no ${stopNoun('long')}.`)}
      </p>
      <button
        type="button"
        className={look}
        disabled={reads}
        onClick={() => {
          if (!another) return takeOver(FIRST);
          wait(true);
          tell('');
          void another(pageNow())
            .then((it) => {
              if ('words' in it) return tell(it.words);
              goFirst(true);
              it.show();
            })
            .catch(() => tell('No other account could be read right now.'))
            .finally(() => wait(false));
        }}
      >
        {reads ? 'Reading another account…' : another ? 'Look at another account' : 'Take over this trade'}
      </button>
    </div>
  );
}
/** A lent one is somebody else's. The question is what whoever looks at it would do, and never what that person did. */
const askedOf = (p: Plug): string =>
  p.borrowed && p.borrowed.address === null ? 'If this were yours, would you be safe?' : 'Is this account safe?';
/** The trade in front isn’t safe: what a fall costs it, and what a stop for all of it would change. */
function Bare({
  r,
  m,
  tried,
  theirs,
  more,
  under,
}: {
  r: Position;
  m: Market;
  tried: Tried | null;
  theirs: Theirs;
  more: number;
  /** The ten minutes stand above it. */ under: boolean;
}) {
  const p = usePlug(),
    [typing, type] = useState(false),
    [typed, write] = useState<string | null>(null),
    long = r.side === 'long',
    guard = stopNoun(r.side),
    room = liveRoom(r),
    finest = m.priceStep(r.mark),
    // It is theirs once they press. Until then it only stands there, and the price may go on.
    [first] = useState(() => firstStop(r, finest, room)),
    [wasSaid] = useState(() => lacks(r, m.base)),
    here = tried?.market === r.market ? tried.stop : null,
    weighed = theirs.weighs?.market === r.market ? theirs.weighs.stop : null,
    stop = typed ?? here ?? weighed ?? first ?? '',
    // Behind the price of now, and before the one that ends the trade.
    wrongAt = (at: string): string | null =>
      !isDec(at) || cmp(at, '0') <= 0
        ? 'Name a price.'
        : (long ? cmp(at, r.mark) >= 0 : cmp(at, r.mark) <= 0)
          ? `It has to stand ${long ? 'below' : 'above'} ${price(r.mark, m)}.`
          : r.liquidation !== null && (long ? cmp(at, r.liquidation) <= 0 : cmp(at, r.liquidation) >= 0)
            ? 'The exchange would close it before that.'
            : null,
    valid = isDec(stop) && cmp(stop, '0') > 0,
    wrong = wrongAt(stop),
    step = roundUp(mul(room, '0.05', 'ceil'), finest),
    // Both by the same sums as everywhere on this desk: the account as it was read, and the same one with this stop in it.
    { asRead, withIt } = useMemo(() => {
      const of = p.borrowed?.tried?.whatIf;
      return { asRead: of?.(null) ?? p.whatIf, withIt: of && !wrong ? of({ market: r.market, stop }) : null };
    }, [p, r.market, stop, wrong]),
    fall = against(r, DEFAULT_MOVE),
    { change: before, joins } = moveOf(asRead, r, fall),
    after = withIt && moveOf(withIt, r, fall).change,
    there = (sums: Plug['whatIf'] | null, at: Dec): Dec | null => (sums && sums({ [r.market]: at }).change) ?? null;
  // The answer is shorter than what stood there. The buttons stay under the hand that presses them again.
  const head = useRef<HTMLDivElement>(null),
    [least, hold] = useState<number>(),
    tries = (next: string | null): void => {
      if (here === null) hold(head.current?.offsetHeight);
      p.borrowed?.tried?.set(next === null ? null : { market: r.market, stop: next });
    };
  const set = (next: string): void => {
    if (here !== null) p.borrowed?.tried?.set({ market: r.market, stop: next });
    else theirs.weigh({ market: r.market, stop: next });
  };
  const named = (next: string): void => {
    if (isDec(next) && cmp(next, '0') > 0) set(next);
    write(next);
  };
  // Whoever moves its price has begun to try it. Two of three did just that, and nothing answered them (27 Dec 2026).
  const nudge = (by: 1 | -1): void => {
    if (!valid) return;
    const next = by > 0 ? add(stop, step) : sub(stop, step);
    write(null);
    if (wrongAt(next)) set(next);
    else tries(next);
  };
  // The chart shows where it would stand, from the first look on.
  const weigh = theirs.weigh;
  useEffect(() => {
    if (first && weighed === null && here === null) weigh({ market: r.market, stop: first });
  }, [first, weighed, here, weigh, r.market]);
  const take = (): void => {
    if (wrong) return;
    tries(here === null ? stop : null);
  };
  const shown = valid && !typing ? price(stop, m) : stop,
    move = `5% ${long ? 'fall' : 'rise'}`,
    less = before !== null && after !== null && cmp(after, before) > 0;
  return (
    <>
      <Today
        under={under}
        head={head}
        least={least}
        asks={here === null ? askedOf(p) : 'Only tried here. Nothing was sent.'}
        more={
          here === null && (
            <p>
              {before === null ? '' : `If ${m.base} ${long ? 'falls' : 'rises'} 5%, it loses ${cash(abs(before))}.`}
              {before !== null && joins ? ` ${joins} waiting ${joins === 1 ? 'order fills' : 'orders fill'} on the way.` : ''}
              {more > 0 ? ` ${more} more ${more === 1 ? 'trade isn’t covered' : 'trades aren’t covered'} either.` : ''}
              <span className="aside"> Trying one sends nothing.</span>
            </p>
          )
        }
      >
        {here === null
          ? `${under ? 'And now?' : 'No.'} ${wasSaid}.`
          : less
            ? `A ${move} now costs ${cash(abs(after))}, not ${cash(abs(before))}.`
            : before === null
              ? `The ${guard} stands at ${price(here, m)}.`
              : `A ${move} still costs ${cash(abs(before))}. The ${guard} stands farther away.`}
      </Today>
      <div className="picks">
        <Choice
          name={here === null ? `Try ${withA(guard)}` : `Take the ${guard} off`}
          busy={false}
          off={!!wrong}
          chosen={here !== null}
          take={take}
          does={wrong ?? `${long ? 'Sells' : 'Buys back'} all of it at`}
          wrong={!!wrong}
          figures={shown.length}
          sum={
            wrong ? null : (
              <>
                <i className="neg">{cash(there(withIt, stop), true)}</i>
                {here === null && <span className="fromNow"> from now</span>}
              </>
            )
          }
        >
          <StopPick
            word={guard}
            value={shown}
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
      {theirs.lived ? (
        <Then missed={theirs.lived.missed} look={here === null ? 'minor' : 'primary'} />
      ) : (
        !under && <Costliest theirs={theirs} first={here !== null && !theirs.been} drawn={here === null} />
      )}
      <Worth
        r={r}
        m={m}
        room={room}
        ways={[
          { name: 'As it is', on: here === null, at: (x) => there(asRead, x.price) },
          { name: `With ${withA(guard)}`, on: here !== null, at: (x) => there(withIt, x.price) },
        ]}
        says={`From now, before fees. A jump past ${withA(guard)} fills worse.`}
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
    bare = list?.filter(isBare) ?? [],
    asks = !!r && (tried?.market === r.market || isBare(r)),
    here = useKeysHere(list ? m.id : ''),
    under = useLeads(p, theirs, tried);
  const { go } = useShell(),
    at = p.borrowed?.at;
  const move = useEffectEvent((): void => {
    if (!goesFirst()) return;
    goFirst(false);
    const first = firstTrade(p)?.market;
    if (first && first !== m.id) go('desk', first);
  });
  useEffect(() => move(), [at]);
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
    leads = under && list.length > 0,
    // One sentence and one press. A stop on what is open now comes once they have seen what a missing one has cost.
    alone = leads && !!theirs.held,
    all = list.reduce((sum, x) => add(sum, moveOf(p.whatIf, x, against(x, DEFAULT_MOVE)).change ?? '0'), '0');
  return (
    <section ref={here} className="curtain" data-at="safe" tabIndex={-1} aria-label={askedOf(p)} onPointerDown={(e) => e.stopPropagation()}>
      <div className="curtainIn">
        {leads && <Lead theirs={theirs} />}
        {alone ? null : r && asks ? (
          <Bare
            key={r.market}
            under={leads}
            r={r}
            m={m}
            tried={tried}
            theirs={theirs}
            more={bare.filter((x) => x.market !== r.market).length}
          />
        ) : (
          <>
            <Today
              under={leads}
              asks={askedOf(p)}
              more={
                <p>
                  {!list.length
                    ? 'So nothing can be lost at this moment. Its past says more.'
                    : `If each price moves 5% against it, it loses ${cash(abs(all))}.`}
                </p>
              }
            >
              {!list.length
                ? 'Nothing is open here now.'
                : unread
                  ? 'Its orders couldn’t be read.'
                  : bare.length
                    ? `${leads ? 'And now?' : 'No.'} ${bare.length} of ${list.length} trades aren’t covered by ${withA(stopFor(bare.map((x) => x.side)))}.`
                    : `Every trade here has ${withA(stopFor(list.map((x) => x.side)))}.`}
            </Today>
            {bare.length > 0 && <NextBare r={bare[0]!} />}
            {theirs.lived ? <Then missed={theirs.lived.missed} /> : !leads && <Costliest theirs={theirs} first={!bare.length} drawn />}
          </>
        )}
        <div className="curtainFoot">
          <span />
          <button type="button" className="leave" onClick={() => theirs.show(false)}>
            Not now <kbd>Esc</kbd>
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
