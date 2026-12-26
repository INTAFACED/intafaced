/**
 * The curtain in front of the ten minutes nobody has shown yet. Its edge is now. The question stands on it, with four choices and none of them
 * advised. Then the minutes come out from under its edge while the whole desk goes with them, and what the choice came to stands in the same place.
 */
import { useEffect, useEffectEvent } from 'react';
import { isZero, sub } from '../../../base/dec';
import { figure } from '../../../base/recorded-words';
import { clockTime } from '../../../base/shared';
import type { Dec } from '../../../plug';
import type { ReplayDecision } from '../../../plug/replay';
import { usd, verdictOf } from '../../replay/format';
import { cash, tone, useFeed, useMarket, usePlug, val } from '../core';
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
/** The two accounts beside each other, at the moment the desk stands at. */
function Two({ run }: { run: Run }) {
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
      {row(run.mine, nameOf(run.decision), 'mine')}
      {row(run.other, run.decision ? 'Doing nothing' : 'Closing', 'other')}
    </dl>
  );
}
function Runs({ now, run }: { now: RecordedDesk; run: Run }) {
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
      <Two run={run} />
      <Race of={now.scenario} mine={run.mine} other={run.other} at={run.at} />
      <div className="curtainFoot">
        <span />
        <button type="button" className="leave" onClick={now.skip}>
          To the end <kbd>Space</kbd>
        </button>
      </div>
    </>
  );
}
function Over({ now, run }: { now: RecordedDesk; run: Run }) {
  const { who, did, sum, good } = verdictOf(run.decision, run.result.difference),
    lost = endedOf(run.mine),
    without = run.decision ? endedOf(run.other) : null,
    { copy } = now.live,
    visits = val(useFeed(now.live.who))?.as === 'visitor';
  return (
    <>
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
      <Two run={run} />
      <Race of={now.scenario} mine={run.mine} other={run.other} at={run.at} />
      {visits && copy ? (
        <Own copy={copy} />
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
      <div className="curtainIn" key={at}>
        {!run ? <Decide now={now} r={r!} m={m} /> : run.over ? <Over now={now} run={run} /> : <Runs now={now} run={run} />}
      </div>
    </section>
  );
}
