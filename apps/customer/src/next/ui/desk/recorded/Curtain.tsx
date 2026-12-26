/**
 * The curtain in front of the ten minutes nobody has shown yet. Its edge is now. The question stands on it, with four choices and none of them
 * advised. Then the minutes come out from under its edge while the whole desk goes with them, and what the choice came to stands in the same place.
 */
import { useEffect, useEffectEvent, useState } from 'react';
import { isZero, sub } from '../../../base/dec';
import { figure } from '../../../base/recorded-words';
import { clockTime } from '../../../base/shared';
import type { Dec, Market } from '../../../plug';
import type { ReplayDecision } from '../../../plug/replay';
import { usd, verdictOf } from '../../replay/format';
import { cash, price, tone, units, useFeed, useMarket, usePlug, val } from '../core';
import { Decide } from './Decide';
import { endedOf } from './moments';
import { useRecorded, type RecordedDesk, type Run } from './now';
import { Own } from './Own';
import { Race } from './Race';
import { firstStop } from './steps';

const nameOf = (d: ReplayDecision): string =>
  !d
    ? 'You did nothing'
    : d.kind === 'close' || d.kind === 'close_all'
      ? 'You closed'
      : d.kind === 'flip'
        ? 'You reversed'
        : d.kind === 'protect' && d.stopPrice
          ? `Your stop at ${figure(d.stopPrice)}`
          : 'Your decision';
/** The two accounts beside each other, at the moment the desk stands at. The question counted from the entry; from here on it counts from the decision. */
function Two({ run, time }: { run: Run; /** What the desk's own clock says. */ time: number }) {
  const row = (one: Run['mine'], name: string, kind: 'mine' | 'other') => {
    const f = one.frames[run.at]!,
      made: Dec = sub(f.equity, one.startEquity);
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
      {row(run.mine, nameOf(run.decision), 'mine')}
      {row(run.other, run.decision ? 'Doing nothing' : 'Closing', 'other')}
    </dl>
  );
}
/** What the exchange has done with it so far. */
function sofar(run: Run, m: Market): string {
  const it = run.mine.frames
    .slice(0, run.at + 1)
    .flatMap((f) => f.events)
    .filter((e) => (e.what === 'fill' || e.what === 'stop' || e.what === 'liquidation') && e.price !== null && e.size !== null)
    .at(-1);
  if (!it) return 'Ten minutes in ten seconds';
  const did = it.side === 'sell' ? 'sold' : 'bought',
    what = `${units(it.size)} ${m.base} at ${price(it.price, m)}`;
  return it.what === 'fill' ? `You ${did} ${what}` : `${it.what === 'stop' ? 'Your stop' : 'The exchange'} ${did} ${what}`;
}
function Runs({ now, run, m }: { now: RecordedDesk; run: Run; m: Market }) {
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
      <time className="runTime">{clockTime(now.time, 'device', { bare: true })}</time>
      <p>{sofar(run, m)}</p>
      <div className="curtainFoot">
        <span />
        <button type="button" className="leave" onClick={now.skip}>
          To the end <kbd>Space</kbd>
        </button>
      </div>
    </>
  );
}
/** The words of the end. They come where the clock stood. */
function Verdict({ run }: { run: Run }) {
  const { who, did, sum, good } = verdictOf(run.decision, run.result.difference),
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
          ? `At ${clockTime(lost.atMs, 'device', { bare: true })} the exchange closed the whole position.`
          : without
            ? `Without it the exchange would have closed the position at ${clockTime(without.atMs, 'device', { bare: true })}.`
            : 'The position was never liquidated.'}
      </p>
    </div>
  );
}
/** Under the two accounts, which stay where they are: their own trades come next. */
function Next({ now }: { now: RecordedDesk }) {
  // The desk of an account that is only looked at reads no other one. The form stays what it is until that desk has come.
  const [copy] = useState(now.live.copy),
    visits = val(useFeed(now.live.who))?.as === 'visitor';
  return (
    <>
      {visits && copy ? (
        <Own copy={copy} opens={now.opens} />
      ) : (
        <div className="ownTrades">
          <button type="button" className="primary" onClick={now.back}>
            Back to my desk
          </button>
        </div>
      )}
      <div className="curtainFoot">
        <button type="button" className="leave" onClick={now.again}>
          Another decision
        </button>
        <button type="button" className="leave" onClick={now.dollars}>
          Every dollar
        </button>
        <i className="grow" />
        <button type="button" className="leave" onClick={now.back}>
          Back to live <kbd>Esc</kbd>
        </button>
      </div>
    </>
  );
}

export function Curtain() {
  const now = useRecorded(),
    list = val(useFeed(usePlug().positions)),
    main = now?.scenario.primaryMarket ?? '',
    r = list?.find((x) => x.market === main),
    m = useMarket(main);
  const ask = now?.askStop,
    none = now?.stop === null && !now.run;
  useEffect(() => {
    if (!r || !m || !ask || !none) return;
    const at = firstStop(r, m.priceStep(r.mark));
    if (at) ask(at);
  }, [r, m, ask, none]);
  if (!now || !m) return null;
  const { run } = now,
    at = !run ? 'asks' : run.over ? 'over' : 'runs';
  if (!run && (!r || isZero(r.size))) return null;
  return (
    <section
      className="curtain"
      data-at={at}
      tabIndex={-1}
      aria-label={at === 'asks' ? 'The next ten minutes are hidden' : at === 'runs' ? 'The ten minutes' : 'What it came to'}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="curtainIn" key={run ? 'runs' : 'asks'}>
        {run ? (
          <>
            {run.over ? <Verdict run={run} /> : <Runs now={now} run={run} m={m} />}
            <Two run={run} time={now.time} />
            <Race of={now.scenario} mine={run.mine} other={run.other} at={run.at} />
            {run.over && <Next now={now} />}
          </>
        ) : (
          <Decide now={now} r={r!} m={m} />
        )}
      </div>
    </section>
  );
}
