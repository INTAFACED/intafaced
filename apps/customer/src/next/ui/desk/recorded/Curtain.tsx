/**
 * The curtain in front of the ten minutes nobody has shown yet. Its edge is now. The question stands on it, with four choices and none of them
 * advised. Then the minutes come out from under its edge while the whole desk goes with them, and what the choice came to stands in the same place.
 */
import { useEffect, useEffectEvent, useState } from 'react';
import { coverOf } from '../../../base/cover';
import { isZero, sub } from '../../../base/dec';
import { figure } from '../../../base/recorded-words';
import { clockTime } from '../../../base/shared';
import { stopNoun } from '../../../base/stop-words';
import type { Dec, Market, Side } from '../../../plug';
import type { ReplayDecision } from '../../../plug/replay';
import { coinOf, pastOf, sideIn, usd, verdictOf } from '../../replay/format';
import { displayedChange, tradedInThem } from '../../replay/receipt';
import { cash, day, price, tone, units, useFeed, useMarket, usePlug, useShell, val } from '../core';
import { Decide } from './Decide';
import { useKeysHere } from './keys';
import { endedOf } from './moments';
import { useRecorded, type RecordedDesk, type Run } from './now';
import { firstTrade, isBare, lacks } from './theirs';
import { Own, OwnNext, TakeAlong } from './Own';
import { Race } from './Race';
import { firstStop, roomOf } from './steps';

const nameOf = (d: ReplayDecision, many: boolean, side: Side | undefined): string =>
  !d
    ? 'You did nothing'
    : d.kind === 'close' || d.kind === 'close_all'
      ? many
        ? `Closing ${d.kind === 'close' ? coinOf(d.symbol) : 'everything'}`
        : 'You closed'
      : d.kind === 'flip'
        ? 'You reversed'
        : d.kind === 'protect' && d.stopPrice
          ? `Your ${stopNoun(side)} at ${figure(d.stopPrice)}`
          : 'Your decision';
/** What it has made since the decision. Of the sums that stand there, so that whoever subtracts them finds the same. */
const madeOf = (one: Run['mine'], at: number): Dec => displayedChange(one.frames[at]!.equity, one.startEquity);
/** The two accounts beside each other, at the moment the desk stands at. The question counted from the entry; from here on it counts from the decision. */
function Two({
  run,
  time,
  many,
  side,
  really,
}: {
  run: Run;
  /** What the desk's own clock says. */ time: number;
  many: boolean;
  /** The side of the trade it was decided about. */ side: Side | undefined;
  /** What the trader came to who did something else in them. Null: just that, or nobody knows. */ really: Dec | null;
}) {
  const apart = sub(madeOf(run.mine, run.at), madeOf(run.other, run.at));
  const row = (one: Run['mine'], name: string, kind: 'mine' | 'other') => {
    const f = one.frames[run.at]!,
      made = madeOf(one, run.at);
    return (
      <div className={kind}>
        <dt>{name}</dt>
        <dd>{usd(f.equity)}</dd>
        <dd className={tone(made)}>{cash(made, true)}</dd>
      </div>
    );
  };
  return (
    <dl className="two">
      <div className="heads">
        <dt>At {clockTime(time, 'device', { bare: true })}</dt>
        <dd>Account</dd>
        <dd>Since {clockTime(run.mine.frames[0]!.atMs, 'device', { bare: true })}</dd>
      </div>
      {row(run.mine, nameOf(run.decision, many, side), 'mine')}
      {row(run.other, run.decision ? 'Doing nothing' : many ? 'Closing everything' : 'Closing', 'other')}
      {/* The sum above, and the two it comes from. While the minutes run it would look like the end. */}
      {run.over && (
        <div className="apart">
          <dt>Difference</dt>
          <dd />
          <dd className={tone(apart)}>{cash(apart, true)}</dd>
        </div>
      )}
      {/* Whoever has decided asks this next. It is worked out from public trades, so it is about that much. */}
      {run.over && really && (
        <div className="really">
          <dt>What its trader did came to about</dt>
          <dd />
          <dd className={tone(really)}>{cash(really, true)}</dd>
        </div>
      )}
    </dl>
  );
}
/** What the exchange has done with it so far. */
function sofar(run: Run, list: readonly Market[] | undefined): string {
  const it = run.mine.frames
    .slice(0, run.at + 1)
    .flatMap((f) => f.events)
    .filter((e) => (e.what === 'fill' || e.what === 'stop' || e.what === 'liquidation') && e.price !== null && e.size !== null)
    .at(-1);
  if (!it) return 'Ten minutes in ten seconds';
  const did = it.side === 'sell' ? 'sold' : 'bought',
    what = `${units(it.size)} ${coinOf(it.symbol)} at ${price(
      it.price,
      list?.find((x) => x.id === it.symbol),
    )}`;
  return it.what === 'fill'
    ? `You ${did} ${what}`
    : `${it.what === 'stop' ? `Your ${stopNoun(it.side === 'buy' ? 'short' : 'long')}` : 'The exchange'} ${did} ${what}`;
}
function Runs({ now, run }: { now: RecordedDesk; run: Run }) {
  const list = val(useFeed(usePlug().markets));
  const key = useEffectEvent((e: KeyboardEvent): void => {
    if (e.key !== ' ' || e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable=true], dialog')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    now.skip();
  });
  useEffect(() => {
    const listen = (e: KeyboardEvent): void => key(e);
    window.addEventListener('keydown', listen, true);
    return () => window.removeEventListener('keydown', listen, true);
  }, []);
  return (
    <>
      <div className="runTime">
        <time>{clockTime(now.time, 'device', { bare: true })}</time>
        <small>runs to {clockTime(now.scenario.endMs, 'device', { bare: true })}</small>
      </div>
      <p>{sofar(run, list)}</p>
      <button type="button" className="toEnd" onClick={now.skip}>
        To the end <kbd>Space</kbd>
      </button>
    </>
  );
}
/** The words of the end. They come where the clock stood. */
function Verdict({
  run,
  theirs,
  many,
  side,
}: {
  run: Run;
  /** The hour of a real account. */ theirs: boolean;
  many: boolean;
  side: Side | undefined;
}) {
  const d = run.decision,
    { who, did, sum, good } = theirs ? pastOf(d, run.result.differenceCents, many, side) : verdictOf(d, run.result.differenceCents, side),
    lost = endedOf(run.mine),
    without = run.decision ? endedOf(run.other) : null;
  return (
    <div className="verdict">
      <h2 role="status">
        {who} {did}
        {sum !== null && (
          <>
            {' '}
            <span className={good ? 'pos' : 'neg'}>{usd(sum)}</span>
          </>
        )}
      </h2>
      <p>
        {lost
          ? `At ${clockTime(lost.atMs, 'device', { bare: true })} the exchange closed ${many ? `the ${coinOf(lost.symbol)} trade` : 'the whole position'}.`
          : without
            ? `Without it the exchange would have closed ${many ? `the ${coinOf(without.symbol)} trade` : 'the position'} at ${clockTime(without.atMs, 'device', { bare: true })}.`
            : theirs
              ? // Both sums of the difference, because one of them is what brought them here.
                `${who} came to ${cash(madeOf(run.mine, run.at), true)}, ${d ? 'doing nothing' : many ? 'closing everything' : 'closing'} to ${cash(madeOf(run.other, run.at), true)}.`
              : 'The position was never liquidated.'}
      </p>
    </div>
  );
}
/** Right under the sum, where the eye is: what comes next. After the example it is an account of their own, and after a lent one too. */
function Next({ now }: { now: RecordedDesk }) {
  // The desk of an account that is only looked at reads no other one by `copy`. The form stays what it is until the next desk has come.
  const [live] = useState(now.live),
    { go } = useShell(),
    visits = val(useFeed(live.who))?.as === 'visitor',
    lent = live.borrowed && live.borrowed.address === null,
    // The past has cost it that much, and the same is open today. Whoever has set a stop there already isn't sent back for one.
    [bare] = useState(() => {
      const r = lent && live.borrowed?.tried && !val(live.borrowed.tried.read()) ? firstTrade(live) : undefined;
      if (!r || !isBare(r)) return null;
      const it = lacks(r, coinOf(r.market)),
        none = coverOf(r).is === 'none',
        when = day(now.scenario.endMs) === day(Date.now()) ? 'Now' : 'Today';
      return { asks: `${when} ${it.charAt(0).toLowerCase()}${it.slice(1)}.`, says: none ? 'Try one' : 'Try another' };
    }),
    { today } = now;
  if (visits && live.copy) return <Own copy={live.copy} opens={now.opens} ahead={now.ahead} />;
  if (visits && lent) return <OwnNext live={live} opens={now.opens} ahead={now.ahead} today={bare && today && { ...bare, take: today }} />;
  if (visits && live.borrowed) return <TakeAlong />;
  const back = (look: string) => (
    <button type="button" className={look} onClick={now.back}>
      {live.borrowed ? 'Back to this account' : 'Back to my desk'}
    </button>
  );
  if (live.borrowed || !live.replay?.ownAccount) return <div className="ownTrades">{back('primary')}</div>;
  return (
    <div className="ownTrades">
      <h3>Now with your own trades</h3>
      <p>The ten minutes that cost you most, in the last three days.</p>
      <div className="ownField">
        <button type="button" className="primary" onClick={() => go('replay')}>
          Find my ten minutes
        </button>
        {back('minor')}
      </div>
    </div>
  );
}
/** The way out stands above the desk. Not here as well: whoever presses "To the end" a moment late would be out before they saw what it came to. */
function Ways({ now }: { now: RecordedDesk }) {
  return (
    <div className="curtainFoot">
      <button type="button" className="leave" onClick={now.again}>
        Another decision
      </button>
      <button type="button" className="leave" onClick={now.dollars}>
        Every dollar
      </button>
    </div>
  );
}

export function Curtain() {
  const now = useRecorded(),
    list = val(useFeed(usePlug().positions)),
    main = now?.scenario.primaryMarket ?? '',
    r = list?.find((x) => x.market === main),
    m = useMarket(main);
  const ask = now?.askStop,
    scenario = now?.scenario,
    none = now?.stop === null && !now.run;
  useEffect(() => {
    if (!r || !m || !ask || !none || !scenario) return;
    const at = firstStop(r, m.priceStep(r.mark), roomOf(scenario, r));
    if (at) ask(at);
  }, [r, m, ask, none, scenario]);
  const here = useKeysHere(!now || !m ? '' : now.run ? (now.run.over ? 'over' : 'runs') : !r || isZero(r.size) ? '' : 'asks');
  if (!now || !m) return null;
  const { run } = now,
    at = !run ? 'asks' : run.over ? 'over' : 'runs';
  if (!run && (!r || isZero(r.size))) return null;
  const many = now.scenario.positions.length > 1,
    theirs = now.scenario.source !== 'recorded',
    side = sideIn(run?.decision ?? null, now.scenario.positions);
  return (
    <section
      ref={here}
      className="curtain"
      data-at={at}
      tabIndex={-1}
      aria-label={at === 'asks' ? 'The next ten minutes are hidden' : at === 'runs' ? 'The ten minutes' : 'What it came to'}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="curtainIn" key={run ? 'runs' : 'asks'}>
        {run ? (
          <>
            {run.over ? <Verdict run={run} theirs={theirs} many={many} side={side} /> : <Runs now={now} run={run} />}
            {/* It opens between the words and the two accounts once the minutes are over, so the next press stands right under the sum. */}
            <div className="nextRoom" inert={!run.over}>
              <div>{run.over && <Next now={now} />}</div>
            </div>
            <Two run={run} time={now.time} many={many} side={side} really={theirs ? tradedInThem(now.held) : null} />
            <Race of={now.scenario} mine={run.mine} other={run.other} at={run.at} />
            {run.over && <Ways now={now} />}
          </>
        ) : (
          <Decide now={now} r={r!} m={m} all={list!} />
        )}
      </div>
    </section>
  );
}
