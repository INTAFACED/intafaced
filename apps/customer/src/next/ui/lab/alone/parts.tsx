/** The pieces of an idea that trades by itself, shared by the desktop and the phone: the offer, the form, how it does, and what stops it. */
import { centsOf, nearest, noBetter } from '../../../base/cents.ts';
import { Fragment, useEffect, useMemo, useRef, useState, type JSX, type ReactNode } from 'react';
import { abs, div, isZero, max, min, mul, round, sign } from '../../../base/dec.ts';
import { useLive } from '../../../base/use-live.ts';
import { NOT_YET } from '../../../base/known.ts';
import { ARRIVES, holdingOf, isBooked, madeCents } from '../../../base/also-said.ts';
import { opensAt } from '../../../base/reviews.ts';
import type { Dec, Plug } from '../../../plug.ts';
import type { AloneResult, AloneRun } from '../../../plug/alone.ts';
import type { LabResult, LabTest } from '../../../plug/lab.ts';
import { day, Face, hour, long, many, when } from '../../columns/kit.tsx';
import { known } from '../../columns/trail.ts';
import { Amount, land, Lit, whyOf } from '../parts.tsx';
import type { Lab } from '../state.ts';
import { countOf, dollars, exact, pct, toneOf, uncheckedWords, unseenWords } from '../words.ts';
import type { Alone } from './state.ts';
import { Replay, Track } from './track.tsx';
import {
  againWith,
  againWords,
  besideWords,
  bigWords,
  closedOf,
  closedWon,
  dayOver,
  didOf,
  endedBecause,
  everyOf,
  FIELDS,
  firstLook,
  forcedWords,
  haveWords,
  headOf,
  isDone,
  isPicked,
  keptOf,
  kindsOf,
  knowOf,
  lossOf,
  madeOf,
  madeWith,
  mayStop,
  meanOf,
  namedOf,
  noLane,
  onlyLeaving,
  onlyLeftUnread,
  openWords,
  paceOf,
  paySays,
  stillPays,
  picksFor,
  roomWords,
  sentence,
  SIGNS,
  signWords,
  STEP_MS,
  testedOf,
  testedWon,
  type Field,
  typedAs,
  unexplainedWords,
  whyNot,
} from './words.ts';

/** Where a press leaves no words behind, what came of it is the headline. */
function useLanding(busy: string | null): void {
  const was = useRef(busy);
  useEffect(() => {
    if (was.current !== null && busy === null) land(document.querySelector<HTMLElement>('.lab-answer h2[tabindex="-1"]'));
    was.current = busy;
  }, [busy]);
}
const Said = ({ alone, at }: { alone: Alone; at: string }): JSX.Element | null =>
  alone.said?.at === at ? (
    <p ref={land} tabIndex={-1} className={alone.said.good ? 'alone-said' : 'alone-said warn'} role={alone.said.good ? 'status' : 'alert'}>
      {alone.said.words}
    </p>
  ) : null;

// ---------------------------------------------------------------- from a finished test

/** The step after an answer. Where it can't be taken, the reason stands there and no button. */
export function Offer({ alone, lab, test, result }: { alone: Alone; lab: Lab; test: LabTest; result: LabResult }): JSX.Element | null {
  const may = known(alone.may),
    run = alone.of(test.id),
    no = whyNot(test, result),
    know = knowOf(result, known(lab.rows) ?? []),
    begun = alone.begun(test.id);
  if (!alone.here) return null;
  if (run && run.state === 'running')
    return (
      <div className="alone-offer">
        <button type="button" className="press" onClick={() => alone.look({ is: 'run', id: run.id })}>
          See how it does
        </button>
        <span>
          <b>Automated trading active</b>
          {run.began ? ` since ${when(run.began)}` : ''}
          {run.inAll !== null ? (
            <>
              , and {sign(run.inAll) < 0 ? 'lost' : 'made'}{' '}
              <b className={madeOf(run.inAll, null, false).tone}>{exact(abs(noBetter(run.inAll)), false)}</b>
            </>
          ) : null}
          .{run.permission?.over ? ' Its permission to trade has ended.' : ''}
        </span>
      </div>
    );
  if (alone.inAssistant?.(test.id))
    return (
      <div className="alone-offer">
        <span>You chose the limits and end time in Your AI. If you can’t continue there, you can take it back here.</span>
        <button type="button" className="press quiet" disabled={alone.busy !== null} onClick={() => alone.takeBack(test.id)}>
          Take it back
        </button>
      </div>
    );
  if (no) return <p className="alone-offer no">{no}</p>;
  if (alone.may.is === 'loading') return null;
  if (!may) return <p className="alone-offer no">Whether it can trade by itself can’t be read right now.</p>;
  if (!may.start && !begun) return <p className="alone-offer no">Ideas can’t trade by themselves here yet.</p>;
  return (
    <div className="alone-offer">
      <button type="button" className={know?.heavy && !begun ? 'press quiet' : 'press'} onClick={() => alone.open(test.id)}>
        {begun ? 'Go on where you stopped' : know?.heavy ? 'Let it trade anyway' : 'Let it trade by itself'}
      </button>
      <span>
        {begun
          ? 'You began this and it isn’t trading yet.'
          : know?.heavy
            ? sign(result.net) <= 0
              ? 'It lost money in its test. You would have to say yes to that first.'
              : 'It failed its final check. You would have to say yes to that first.'
            : lab.idea?.kept.state === 'closed' && test.kind === 'try'
              ? 'You say how much it gets and when it must stop. The final check isn’t used yet: it would tell you more first.'
              : lab.idea?.kept.state === 'spoiled' && test.kind === 'try'
                ? 'You say how much it gets and when it must stop. Its final check is lost, so nobody knows how it does on days you hadn’t seen.'
                : 'You say how much it gets and when it must stop.'}
      </span>
    </div>
  );
}

const said = (...all: readonly (string | null | undefined)[]): string => all.filter(Boolean).join(' ');

/** Nothing is filled in for them. What their amounts come to stands beside them while they type. */
export function Start({
  alone,
  lab,
  test,
  result,
  phone = false,
}: {
  alone: Alone;
  lab: Lab;
  test: LabTest;
  result: LabResult;
  /** A thumb types slowly, so every amount has a few to press. */
  phone?: boolean;
}): JSX.Element | null {
  const {
      form,
      know,
      begun,
      room,
      waits,
      wrong,
      means,
      goes,
      far,
      wants,
      ready,
      missing,
      set,
      candle,
      bigger,
      knows,
      beside,
      more,
      another,
      go,
      at,
    } = alone.form(test, knowOf(result, known(lab.rows) ?? []), result.start),
    busy = alone.busy === at,
    typed = form?.typed,
    // Begun here before, or in another tab or on another device since this form was opened.
    first = beside.find((one) => one.state === 'running') ?? beside[0],
    left = test.asRun?.open ?? [],
    tested = test.asRun?.each ? `Its test used ${dollars(test.asRun.each)} of ${dollars(result.start)}.` : '',
    one = means ? lossOf(means.each, test) : null,
    unchecked = uncheckedWords(result),
    // The page draws again with every price, and this only changes with what they type.
    [each, inDay, inAll] = [means?.each, means?.limits.day, means?.limits.total],
    again = useMemo(
      () =>
        each && inDay && inAll && result.list.some((t) => t.percent !== null)
          ? againWith(result.list, { each, day: inDay, total: inAll })
          : null,
      [result.list, each, inDay, inAll],
    ),
    now = busy ? SIGNS.indexOf(alone.step ?? 'open_account') : -1,
    hints: Readonly<Record<Field, string>> = {
      money: haveWords(room),
      each: tested || (left.includes('size') ? 'You never said this, so the test used a size of its own.' : ''),
      day: said(typed && roomWords(typed.day, typed.each, test), 'Once that much is lost it stops for good, not only for that day.'),
      total: said(typed && roomWords(typed.total, typed.each, test), 'Once that much is lost it stops for good too.'),
    };
  if (!form || !typed || !test.asRun) return null;
  return (
    <form
      ref={land}
      tabIndex={-1}
      className="alone-start"
      aria-label="Let it trade by itself"
      onSubmit={(e) => {
        e.preventDefault();
        go();
      }}
    >
      <section>
        {first ? (
          <div className="alone-asks">
            <span role="status">
              <b>
                {first.state === 'running'
                  ? `This idea already trades by itself${first.began ? ` since ${when(first.began)}` : ''}.`
                  : 'You began this already, and it waits for your wallet.'}
              </b>{' '}
              Another one trades beside it, with money of its own.
            </span>
            <span className="picks">
              <button type="button" disabled={busy} onClick={() => alone.look({ is: 'run', id: first.id })}>
                See {first.state === 'running' ? 'how it does' : 'it'}
              </button>
              <button type="button" aria-pressed={more} disabled={busy} onClick={another}>
                I want another one
              </button>
            </span>
          </div>
        ) : null}
        {know ? (
          <div className={know.heavy ? 'alone-asks heavy' : 'alone-asks'}>
            <h3>What its test found</h3>
            <span>{know.says ? <Lit of={know.says} /> : 'Whether this was more than luck isn’t known.'}</span>
            {unchecked ? <span>{unchecked}</span> : null}
            <span className="picks">
              <button type="button" aria-pressed={form.knows} disabled={busy} onClick={knows}>
                {know.yes}
              </button>
            </span>
          </div>
        ) : null}
        <h3>How much may it use?</h3>
        <div className="alone-fields">
          {FIELDS.map(([what, name]) => (
            <div key={what}>
              <fieldset disabled={busy || begun}>
                <Amount
                  name={name}
                  about={`alone-about-${what}`}
                  value={typed[what]}
                  unit="$"
                  wrong={wrong[what] !== undefined}
                  set={(v) => set(what, v)}
                />
              </fieldset>
              <small id={`alone-about-${what}`} className={wrong[what] ? 'warn' : ''} role={wrong[what] ? 'alert' : undefined}>
                {wrong[what] ?? hints[what]}
              </small>
              {phone && !begun ? (
                <span className="picks" role="group" aria-label={name}>
                  {picksFor(what, form, test, room, { money: result.start, each: test.asRun?.each ?? null }).map((one) => (
                    <button
                      key={one.name}
                      type="button"
                      aria-pressed={isPicked(typed[what], one.value)}
                      disabled={busy}
                      onClick={() => set(what, typedAs(one.value))}
                    >
                      {one.name}
                    </button>
                  ))}
                </span>
              ) : null}
            </div>
          ))}
          {left.includes('candle') ? (
            <div className="alone-asks">
              <span>
                You never said how often it looks at the price. In its test it looked <b>every {everyOf(test.step)}</b>.
              </span>
              <span className="picks">
                <button type="button" aria-pressed={form.candle} disabled={busy || begun} onClick={candle}>
                  Every {everyOf(test.step)} is right
                </button>
                <button
                  type="button"
                  disabled={busy || begun || test.words === null}
                  onClick={() => lab.fresh(test.words ?? '', test.idea)}
                >
                  Test another
                </button>
              </span>
            </div>
          ) : null}
          {far && means ? (
            <div className="alone-asks">
              <span>
                <Lit of={bigWords(means, { money: result.start, each: test.asRun.each })} />
              </span>
              <span className="picks">
                <button type="button" aria-pressed={wants} disabled={busy} onClick={bigger}>
                  I want them that large
                </button>
              </span>
            </div>
          ) : null}
        </div>
      </section>
      <section>
        <h3>What that means</h3>
        {waits ? (
          <p className="alone-waits">
            <b>You reached your own limit for today.</b> You can start it now, but it opens nothing before{' '}
            <b>{opensAt(waits, Date.now())}</b>, when the day of your limits begins anew.
          </p>
        ) : null}
        {means && one ? (
          <ul className="alone-means">
            <li>
              <Lit of={`It trades only ${test.coin}, with ${exact(means.each, false)} at a time and one trade at a time.`} />
            </li>
            {test.asRun.target ? (
              <li>
                <Lit of={`It takes its profit at ${test.asRun.target}%, as in its test, once a candle closes there.`} />
              </li>
            ) : null}
            <li>
              <Lit
                of={`A trade that ends at its stop, ${pct(means.stop, 1, false).replace('.0%', '%')} away, loses about ${exact(one, false)} with fees.`}
              />
            </li>
            <li>
              <Lit
                of={`After losing ${exact(means.limits.day, false)} in a day or ${exact(means.limits.total, false)} in all it closes what it holds and never trades again.`}
              />
            </li>
            <li>
              <Lit
                of={`A limit is no guarantee: if the price jumps past a stop it can lose more than that, but never more than the ${exact(means.money, false)} it got.`}
              />
            </li>
          </ul>
        ) : (
          <p className="alone-empty">
            Once the four amounts are there, this says what they come to, and what they would have done to its own test.
          </p>
        )}
        {means && again ? (
          <>
            <h3>Its test, with your amounts</h3>
            <p className="alone-again">
              <Lit of={againWords(again)} />
            </p>
            <Replay again={again} ask={means} />
          </>
        ) : null}
      </section>
      <section>
        <h3>What your wallet may be asked for</h3>
        <ol className="alone-signs" aria-label="What your wallet may be asked for">
          {SIGNS.map((step, i) => (
            <li
              key={step}
              className={busy && i < now ? 'done' : busy && i === now ? 'on' : ''}
              aria-current={busy && i === now ? 'step' : undefined}
            >
              {signWords(step, means ? exact(means.money, false) : null, goes)}
            </li>
          ))}
        </ol>
      </section>
      <footer>
        <button type="submit" className="press" disabled={!ready || alone.busy !== null} aria-busy={busy}>
          {busy ? (alone.step ? 'Waiting for your wallet' : 'Starting it') : begun ? 'Go on' : first ? 'Start another one' : 'Let it trade'}
        </button>
        {begun ? (
          <button type="button" className="press quiet" disabled={alone.busy !== null} onClick={() => alone.stop(form.id, true)}>
            Take it back
          </button>
        ) : (
          <button type="button" className="press quiet" disabled={busy} onClick={() => alone.look(null)}>
            Not now
          </button>
        )}
        <p>
          {begun
            ? 'What you signed already is done and is asked for only once. The amounts can’t change any more.'
            : (missing ?? 'Nothing trades before the last signature.')}
        </p>
        <Said alone={alone} at={at} />
        <Said alone={alone} at={`stop:${form.id}`} />
      </footer>
    </form>
  );
}

// ---------------------------------------------------------------- one that trades

export function RunHead({ run, result }: { run: AloneRun; result: AloneResult | null }): JSX.Element {
  const on = result ? ` on ${dollars(result.money)}` : '',
    isOver = run.state === 'over',
    made = run.inAll && madeCents(run, run.inAll),
    // Nobody can count what it made, and still its money is there.
    lies = run.made === null && run.worth !== null ? `Strategy balance ${exact(noBetter(run.worth), false)}. ` : '',
    may = run.permission,
    // While it still closes something, no number of it is the last one.
    done = isDone(run),
    head = madeOf(made ?? '0', result && closedOf(result).length, done),
    last = run.signals[0],
    recorded = run.signals.find((s) => s.quote)?.quote,
    first = run.began && !last ? firstLook(run.began, run.candleMs) : null,
    began = run.began ? ` since ${when(run.began)}` : '',
    // Their own limit holds for every idea of theirs, so the one it ended also says when another may trade.
    until = dayOver(null, [run], Date.now());
  return (
    <div className="lab-answer">
      <h2 ref={land} tabIndex={-1}>
        {run.state === 'waiting' ? (
          'It waits for your wallet.'
        ) : isOver && run.began === null ? (
          'It never traded.'
        ) : made === null ? (
          'PnL unavailable.'
        ) : isZero(made) ? (
          done ? (
            `It made nothing${on}.`
          ) : (
            `It has made nothing yet${on}.`
          )
        ) : (
          <>
            {head.begins}{' '}
            <b className={head.tone}>
              {sign(made) < 0 ? 'lost' : 'made'} {exact(abs(made), false)}
            </b>
            {on}.
          </>
        )}
      </h2>
      {isOver ? (
        <p>
          <b>It is over</b>
          {run.ended ? ` since ${when(run.ended)}` : ''}. {endedBecause(run)}{' '}
          {until ? `No idea of yours opens anything before ${opensAt(until, Date.now())}. ` : ''}
          {run.leaving ? (
            <b className="warn">
              An order left before it ended and has no answer yet, so it may still open something.
              {run.closing ? ' Whatever that opens is closed at once.' : ''}
            </b>
          ) : run.closing && run.holds?.length ? (
            'What it held is still being closed.'
          ) : (
            <>
              <Holds run={run} />
              {run.needsThem ? <b className="warn">It can’t close that any more. Only your own wallet can.</b> : null}
            </>
          )}{' '}
          <Left run={run} />
          {lies}
        </p>
      ) : run.state === 'waiting' ? (
        <p>Trading starts only after your final signature.</p>
      ) : may?.over ? (
        <p>
          <b className="warn">Its permission to trade ended {when(may.until)}.</b> It opens and closes nothing until you let it go on, and
          only a stop at the exchange still works. <Holds run={run} /> {lies}
        </p>
      ) : (
        <p>
          Automated trading active{began}. Checks {run.coin} every {stepWords(run.candleMs)}
          {last ? `. Last check at ${when(last.at)}` : first && first > Date.now() ? `. First check at ${when(first)}` : ''}.{' '}
          <Holds run={run} /> {lies}
          {may?.renews ? <b>The exchange lets it trade only until {when(may.until)}.</b> : null}
        </p>
      )}
      {recorded ? (
        <details>
          <summary>Last opening price check</summary>
          <p>
            Signal received {when(recorded.signal)}. Price read {recorded.seen - recorded.signal} ms later.
            {recorded.stale ? ' The quote was too old.' : ''} Source time {when(recorded.source)}.
          </p>
          <p>
            Best bid {recorded.bid ? recorded.bid.size + ' at $' + recorded.bid.price : 'unavailable'}. Best offer{' '}
            {recorded.ask ? recorded.ask.size + ' at $' + recorded.ask.price : 'unavailable'}. This is what the server saw. It doesn’t prove
            a fill.
          </p>
        </details>
      ) : null}
    </div>
  );
}
/** What they had signed for it before they took it back. */
function Left({ run: { left } }: { run: AloneRun }): JSX.Element | null {
  if (!left) return null;
  if (left.arrives)
    return (
      <b className="warn">
        {ARRIVES[left.arrives]}{' '}
        {left.arrives === 'money' ? 'If it does, you can bring it back here.' : 'If it does, you can take it back here.'} It trades
        nothing.{' '}
      </b>
    );
  if (left.permission === null) return <>Whether the exchange still lists its permission can’t be read right now. </>;
  return left.permission ? <>The exchange still lists the permission you gave it. Nothing here uses it. </> : null;
}
const stepWords = (ms: number): string => {
  const step = (Object.keys(STEP_MS) as (keyof typeof STEP_MS)[]).find((one) => STEP_MS[one] === ms);
  return step ? everyOf(step) : long(ms);
};
/** Backtest comparison, from the first day. */
export function Against({
  result,
  test,
  each,
  isOver,
  phone = false,
}: {
  result: AloneResult | null;
  test: LabResult | null;
  /** What one trade of it is worth, in dollars. */
  each: Dec;
  isOver: boolean;
  phone?: boolean;
}): JSX.Element {
  if (!result || !test) return <p className="words">{!result ? 'Trading history unavailable.' : 'Backtest unavailable.'}</p>;
  const [run, its] = [closedOf(result), testedOf(test)],
    says = besideWords(run, its, isOver),
    none = noLane(its);
  return (
    <div className="alone-against">
      <p role="status">
        <b className={says.tone}>{says.words}</b>
      </p>
      {none ? <p className="words dim">{none}</p> : null}
      {run.length || (its.length && !none && !isOver) ? (
        <>
          <Track run={madeWith(result)} test={its} each={each} phone={phone} />
          <p className="lab-key" aria-hidden>
            <span className="k-idea">
              <b>Activity</b>
            </span>
            {its.length && !none ? (
              <>
                <span className="k-hold">The pace of its test</span>
                <span className="k-lane">Where 9 of 10 runs end, judged by the {countOf(its.length, 'trade')} of its test</span>
              </>
            ) : null}
          </p>
        </>
      ) : null}
    </div>
  );
}
export function Compared(all: { run: AloneRun; result: AloneResult; test: LabTest; of: LabResult }): JSX.Element {
  const [open, unseen] = [openWords(all.result, all.of), unseenWords(all.of)];
  return (
    <>
      <Both {...all} />
      {open ? <p className="words dim">{open}</p> : null}
      {unseen ? <p className="words">{unseen}</p> : null}
    </>
  );
}
function Both({ run, result, test, of }: { run: AloneRun; result: AloneResult; test: LabTest; of: LabResult }): JSX.Element {
  const [mine, its] = [closedOf(result), testedOf(of)],
    each = (all: readonly Dec[]): ReactNode => {
      const mean = meanOf(all);
      return mean === null ? '–' : <span className={toneOf(mean)}>{pct(mean, 2)}</span>;
    },
    worst = (all: readonly Dec[]): ReactNode =>
      all.length
        ? pct(
            all.reduce((a, b) => min(a, b)),
            2,
          )
        : '–',
    best = (all: readonly Dec[]): ReactNode =>
      all.length
        ? pct(
            all.reduce((a, b) => max(a, b)),
            2,
          )
        : '–',
    ms = Math.max(0, (run.ended ?? result.until) - (result.from ?? result.until)),
    row = (name: string, a: ReactNode, b: ReactNode): JSX.Element => (
      <tr key={name}>
        <th scope="row">{name}</th>
        <td>{a}</td>
        <td>{b}</td>
      </tr>
    );
  return (
    <table className="lab-versus">
      <thead>
        <tr>
          <th>
            <span className="unseen">What is compared</span>
          </th>
          <th scope="col">Now</th>
          <th scope="col">Its test</th>
        </tr>
      </thead>
      <tbody>
        {row('A trade, on average', each(mine), each(its))}
        {row('Made money', closedWon(result), testedWon(of))}
        {row('Best trade', best(mine), best(its))}
        {row('Worst trade', worst(mine), worst(its))}
        {row(`Trades in ${ms < 60_000 ? 'this time' : long(ms)}`, result.trades.length, paceOf(test, of.trades, ms))}
      </tbody>
    </table>
  );
}
/** What it holds, as a sentence in the line that says how it stands. One without a stop stands out, because nothing protects it. */
function Holds({ run }: { run: AloneRun }): JSX.Element {
  if (run.holds === null) return <b className="warn">What it holds can’t be read right now, so something may be open.</b>;
  if (!run.holds.length) return <>{run.state === 'over' ? 'It holds nothing any more.' : 'It holds nothing right now.'}</>;
  return (
    <>
      {run.holds.map((one) => (
        <span key={`${one.coin}${one.side}`}>
          It {one.side === 'long' ? 'holds' : 'has sold short'}{' '}
          <b>
            {many(one.size)} {one.coin}
          </b>
          {one.stop ? (
            <>
              , and its stop at <b>${many(one.stop.at)}</b> loses about <b>{exact(abs(one.stop.loss), false)}</b> from here.
            </>
          ) : (
            <b className="warn">, and no stop protects it.</b>
          )}{' '}
        </span>
      ))}
    </>
  );
}
/** What is used of each limit, drawn and said. */
export function Limits({ run }: { run: AloneRun }): JSX.Element {
  const lost = (of: Dec | undefined): Dec | null => (of === undefined ? null : sign(of) < 0 ? abs(madeCents(run, of)) : '0'),
    line = (name: string, of: Dec | null, most: Dec): JSX.Element => {
      const part =
        of === null || isZero(most) ? 0 : Math.min(100, Number(round(mul(div(of, most, 'half-up'), '100', 'half-up'), 1, 'half-up')));
      return (
        <li key={name}>
          <span>{name}</span>
          <span className="n">
            {of === null ? 'Not known' : exact(of, false)} <small>of {exact(most, false)}</small>
          </span>
          <i aria-hidden>
            <s style={{ width: `${part}%` }} />
          </i>
        </li>
      );
    };
  return (
    <>
      <ul className="alone-limits">
        {line('Lost today', lost(run.made?.today), run.limits.day)}
        {line('Lost in all', lost(run.inAll ?? undefined), run.limits.total)}
      </ul>
      <p className="words dim">
        {run.state === 'over'
          ? 'It had'
          : run.permission?.over
            ? 'Its permission is over, so at these it closes nothing until you let it go on. It has'
            : 'At either one it closes what it holds and stops for good. It has'}{' '}
        {exact(run.each, false)} for each trade, and one trade at a time.
      </p>
      {run.ends !== null && run.state !== 'over' ? (
        <p className="words dim">
          Scheduled stop on {day(run.ends)} at {hour(run.ends)}.
        </p>
      ) : run.permission && !run.permission.renews ? (
        <p className="words dim">
          The exchange lets it trade until {when(run.permission.until)}. Two weeks before that you can let it go on, with one signature.
        </p>
      ) : null}
    </>
  );
}
const SHOWN = 40;
/** `money`: what it started with. Null: not known. */
export function Did({ run, money }: { run: AloneRun; money: Dec | null }): JSX.Element {
  const all = didOf(run, money);
  if (!all.length) return <p className="words">Nothing yet. It looks for the first time when a candle ends.</p>;
  return (
    <ul className="alone-did">
      {all.slice(0, SHOWN).map((one, i) => (
        <li key={`${one.at}${i}`} className={one.tone}>
          <span className="n">{when(one.at)}</span>
          <span>
            <Lit of={one.words} />
          </span>
        </li>
      ))}
    </ul>
  );
}
export function LeftOut({ result }: { result: AloneResult | null }): JSX.Element {
  if (!result) return <p className="words">This can’t be read right now.</p>;
  if (!result.skipped.length)
    return <p className="words">{result.trades.length ? 'Nothing. It took every trade its rule asked for.' : 'Nothing.'}</p>;
  return (
    <ul className="alone-did">
      {result.skipped.map((one) => (
        <li key={one.why}>
          <span className="n">{one.times}×</span>
          <span>{sentence(one.why)}</span>
        </li>
      ))}
    </ul>
  );
}
export function RunTrades({ result, run }: { result: AloneResult | null; run: AloneRun | null | undefined }): JSX.Element {
  if (!result?.trades.length)
    return (
      <p className="words">{!result ? 'This can’t be read right now.' : run?.state === 'over' ? 'It made no trade.' : 'No trade yet.'}</p>
    );
  const rows = [...result.trades].reverse(),
    cents = centsOf(
      rows.map(({ net }) => net ?? '0'),
      run && isBooked(run) ? nearest : noBetter,
    );
  return (
    <table className="lab-trades">
      <thead>
        <tr>
          <th scope="col">In</th>
          <th scope="col">Held</th>
          <th scope="col">Made</th>
          <th scope="col">After fees</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((one, i) => (
          <Fragment key={one.n}>
            <tr>
              <td>
                {when(one.inAt)} {one.side === 'short' ? 'short' : ''}
              </td>
              <td>{long(Math.max(0, (one.outAt ?? result.until) - one.inAt))}</td>
              <td>{one.outAt === null ? 'still open' : one.percent === null ? '' : pct(one.percent, 2)}</td>
              <td className={toneOf(cents[i]!)}>{one.net ? exact(cents[i]!) : ''}</td>
            </tr>
            {one.settled ? (
              <tr className="forced">
                <td colSpan={4}>{forcedWords(one.settled)}</td>
              </tr>
            ) : null}
          </Fragment>
        ))}
      </tbody>
    </table>
  );
}
/** What its trades don't explain is said, and never left out of the sum. */
export function Unexplained({ result }: { result: AloneResult | null }): JSX.Element | null {
  const words = result && unexplainedWords(result);
  return words ? (
    <p className="words" role="note">
      {words}
    </p>
  ) : null;
}
/** One press ends it. Where it holds something there are two of them, and each says what becomes of that. */
export function StopIt({
  alone,
  run,
  lab,
}: {
  alone: Alone;
  run: AloneRun;
  /** Left out where its own page has the way to go on. */ lab?: Pick<Lab, 'open'> | undefined;
}): JSX.Element | null {
  const busy = alone.busy === `stop:${run.id}`,
    holds = run.holds === null || run.holds.length > 0,
    back = `back:${run.id}`,
    on = `on:${run.id}`;
  useLanding(alone.busy);
  if (run.state === 'over') {
    if (run.closing) return null;
    if (run.needsThem)
      return (
        <button
          type="button"
          className="press"
          disabled={alone.busy !== null}
          aria-busy={alone.busy === back}
          onClick={() => alone.bringBack(run.id, true)}
        >
          {alone.busy === back ? 'Waiting for your wallet' : 'Close its trade and bring its money back'}
        </button>
      );
    const stands = run.worth && noBetter(run.worth),
      // Its trade was kept, it can still get one, or nobody can say. It stands in an account of its own, so this is where it can be closed.
      closes = holds || run.leaving,
      // Without a figure the button names none. The exchange knows what lies there, and also says when that is nothing.
      brings = !run.leaving && !run.holds?.length && (stands ? sign(stands) > 0 : run.unread),
      // The exchange is asked once more, and says also when that permission is gone already.
      ends = !brings && !closes && run.left?.arrives == null && !!run.left && run.left.permission !== false;
    return (
      <>
        {closes ? (
          <button type="button" className="press" disabled={alone.busy !== null} aria-busy={busy} onClick={() => alone.stop(run.id, true)}>
            {busy ? 'Closing it' : run.holds?.length ? 'Close its trade' : 'Close whatever it holds'}
          </button>
        ) : null}
        {brings || ends ? (
          <button
            type="button"
            className={closes ? 'press quiet' : 'press'}
            disabled={alone.busy !== null}
            aria-busy={alone.busy === back}
            onClick={() => alone.bringBack(run.id)}
          >
            {alone.busy === back
              ? 'Waiting for your wallet'
              : ends
                ? 'Take its permission back'
                : `Bring its ${stands ? exact(stands, false) : 'money'} back`}
          </button>
        ) : null}
      </>
    );
  }
  const { test } = run,
    goesOn = run.state === 'waiting' && test !== null && alone.begun(test),
    renews = run.permission?.renews === true,
    // It can close nothing any more, so a press that only stops it would leave its trade open.
    byWallet = run.permission?.over === true && holds;
  return (
    <>
      {run.permission && renews ? (
        <button
          type="button"
          className="press"
          disabled={alone.busy !== null}
          aria-busy={alone.busy === on}
          onClick={() => alone.renew(run.id, run.permission!.over)}
        >
          {alone.busy === on ? 'Waiting for your wallet' : 'Let it go on'}
        </button>
      ) : null}
      {goesOn && !lab ? null : goesOn && alone.inAssistant?.(test) ? (
        <span>You chose the limits and end time in Your AI. If you can’t continue there, you can take it back here.</span>
      ) : goesOn && lab ? (
        <button
          type="button"
          className="press"
          disabled={alone.busy !== null}
          onClick={() => {
            lab.open(test);
            alone.open(test);
          }}
        >
          Go on
        </button>
      ) : null}
      <button
        type="button"
        className={goesOn || renews ? 'press quiet' : 'press'}
        disabled={alone.busy !== null}
        aria-busy={busy || alone.busy === back}
        onClick={() => (byWallet ? alone.stopWithWallet(run.id) : alone.stop(run.id, true))}
      >
        {busy
          ? 'Stopping it'
          : alone.busy === back
            ? 'Waiting for your wallet'
            : byWallet
              ? 'Stop it and close with your wallet'
              : holds
                ? 'Stop it and close'
                : run.state === 'waiting'
                  ? 'Take it back'
                  : 'Stop it'}
      </button>
      {holds && !busy ? (
        <button type="button" className="press quiet" disabled={alone.busy !== null} onClick={() => alone.stop(run.id, false)}>
          Stop it, keep the trade
        </button>
      ) : null}
    </>
  );
}
export const RunSaid = ({ alone, run }: { alone: Alone; run: AloneRun }): JSX.Element => (
  <>
    {/* "It goes on" is over once it has to be asked again. */}
    {alone.said?.good && run.permission?.renews ? null : <Said alone={alone} at={`on:${run.id}`} />}
    <Said alone={alone} at={`stop:${run.id}`} />
    <Said alone={alone} at={`back:${run.id}`} />
  </>
);

// ---------------------------------------------------------------- all of it

export function RunLine({ alone, run }: { alone: Alone; run: AloneRun }): JSX.Element {
  const why = endedBecause(run);
  return (
    <button type="button" className="item lab-idea" onClick={() => alone.look({ is: 'run', id: run.id })}>
      <Face of={run.coin} />
      <span className="name">
        <span>{run.name}</span>
        <small>
          {/* The same as in the list of ideas: its words may name another coin. */}
          On {run.coin} ·{' '}
          {run.state === 'running'
            ? run.permission?.over
              ? 'Its permission ended. Let it go on, or stop it'
              : run.permission?.renews
                ? `May trade until ${when(run.permission.until)}`
                : run.began
                  ? `Trades by itself since ${when(run.began)}`
                  : 'Trades by itself'
            : run.state === 'waiting'
              ? 'Waits for your wallet'
              : run.closing
                ? 'Stopped, and still closing'
                : run.leaving
                  ? 'Stopped, and its last order has no answer yet'
                  : run.left?.arrives
                    ? 'Taken back, and what you signed has no answer yet'
                    : run.holds?.length
                      ? `Over, and ${run.needsThem ? 'only you can close' : 'still holds'} ${holdingOf(run.holds)}`
                      : `Over${run.ended ? ` since ${when(run.ended)}` : ''}`}
        </small>
        {why ? <small>{why}</small> : null}
      </span>
      <span className="n">
        {run.state === 'waiting' ? null : run.inAll !== null ? (
          // A line doesn't know how many trades stand behind it, so a gain has its colour only on its own page.
          <b className={madeOf(madeCents(run, run.inAll), null, false).tone}>{exact(madeCents(run, run.inAll))}</b>
        ) : run.state === 'over' && !run.unread ? (
          // Its account went to a newer one. Its own page counts it from its trades.
          <small>{run.began === null ? 'Never traded' : 'See what it made'}</small>
        ) : (
          <small>Not known</small>
        )}
      </span>
    </button>
  );
}
/** Whether there is anything to show in the small list beside the field. A list that can't be read is never taken for an empty one. */
export const hasAlone = (alone: Alone): boolean => {
  const now = known(alone.now);
  return alone.here && (alone.unread !== null || (alone.list?.length ?? 0) > 0 || (now !== null && now.acts.length > 0));
};
/** The name of that list: while nothing of it trades any more, it doesn't say that it does. */
export const listName = (alone: Alone): string =>
  alone.unread !== null || (alone.list ?? []).some((one) => one.state !== 'over' || one.closing) || (known(alone.now)?.acts.length ?? 0) > 0
    ? 'Trading by itself'
    : 'What traded by itself';
export function AloneList({ alone, most = 4, stops = true }: { alone: Alone; most?: number; stops?: boolean }): JSX.Element {
  const all = alone.list ?? [],
    on = all.filter((one) => one.state !== 'over' || one.closing),
    // Where money still lies is never cut off the end of the list.
    lies = all.filter(
      (one) => !on.includes(one) && (one.unread || !!one.holds?.length || (one.worth !== null && !isZero(noBetter(one.worth)))),
    ),
    first = [...on, ...lies],
    shown = [...first, ...all.filter((one) => !first.includes(one))].slice(0, Math.max(first.length, most)),
    now = known(alone.now),
    others = now ? kindsOf(now) : [];
  return (
    <>
      {alone.unread === null ? null : <p className="words">{alone.unread}</p>}
      {shown.map((one) => (
        <RunLine key={one.id} alone={alone} run={one} />
      ))}
      {others.length && stops ? <p className="words">Also: {others.map((one) => one.words).join(', ')}.</p> : null}
      {/* It opens the page that stops things. On that page it would be a second "Stop everything" that stops nothing. */}
      {(now?.off && alone.unread === null) || !stops || alone.view?.is === 'all' ? null : (
        <button type="button" className="item lab-words" onClick={() => alone.look({ is: 'all' })}>
          Stop everything
        </button>
      )}
    </>
  );
}

const short = (wallet: string): string => `${wallet.slice(0, 6)}…${wallet.slice(-4)}`;
const shortly = (name: string): string => (name.length > 24 ? `${name.slice(0, 23).trimEnd()}…` : name);
/** One press stops what we can stop. What only a wallet can end stands under it, with its own button, and nothing here says "off" before both sides do. */
export function Everything({ alone, plug }: { alone: Alone; plug: Plug }): JSX.Element {
  const now = known(alone.now),
    why = whyOf(alone.now, 'Looking at everything that can trade for you.'),
    [pressed, press] = useState(false),
    busy = alone.busy === 'all',
    walletBusy = alone.busy === 'wallet',
    wallet = plug.fromWallet;
  const isVisitor = known(useLive(plug.who ?? NOT_YET))?.as === 'visitor';
  useLanding(alone.busy);
  // What the wallet signs is made from these, and they are read only while somebody looks at them.
  useLive(wallet?.now ?? NOT_YET);
  useLive(wallet?.here ?? NOT_YET);
  useEffect(() => {
    if (now?.off) press(false);
  }, [now?.off]);
  const stopAll = (closes: boolean): void => {
      press(true);
      alone.stopAll(closes);
    },
    /** `closes`: it says that it closes too. `keeps`: the way that leaves open trades alone stands beside it. */
    stops = (closes: boolean, keeps: boolean): JSX.Element => (
      <p className="picks">
        <button type="button" className="press" disabled={alone.busy !== null} aria-busy={busy} onClick={() => stopAll(true)}>
          {busy ? 'Stopping' : closes ? 'Stop everything and close' : 'Stop everything'}
        </button>
        {keeps && !busy ? (
          <button type="button" className="press quiet" disabled={alone.busy !== null} onClick={() => stopAll(false)}>
            Stop everything, keep open trades
          </button>
        ) : null}
      </p>
    );
  // Whoever is in a hurry doesn't have to wait until everything was looked at.
  if (!now)
    return (
      <div className="lab-answer">
        <h2 role="status" ref={land} tabIndex={-1}>
          {busy ? 'Stopping everything…' : alone.now.is === 'loading' ? 'Looking…' : 'This can’t be checked right now.'}
        </h2>
        <p>{why}</p>
        {/* A visitor has nothing to stop. Anybody else keeps the button, also while nobody can say what trades. */}
        {isVisitor ? null : stops(true, true)}
        <Said alone={alone} at="all" />
      </div>
    );
  const theirs = now.acts.filter((one) => one.state === 'needs'),
    // The two lists are read one after the other, so one of them can say it a moment before the other.
    kept = keptOf(alone.list ?? []).filter(({ id }) => !now.acts.some((one) => one.id === id)),
    lines = [
      ...[...namedOf(now, alone.list ?? []), ...kept].map((one) => ({
        key: one.id,
        name: one.name,
        says: one.state,
        run: alone.list?.some((r) => r.id === one.id) ? one.id : null,
      })),
      ...kindsOf(now).map((one) => ({ key: one.kind, name: one.words, says: one.state, run: null })),
    ],
    may = mayStop(now),
    leaving = onlyLeaving(now, alone.list ?? []),
    // What couldn't be read may hold something as well.
    holds =
      now.unread.length > 0 || (alone.list?.some((one) => one.state === 'running' && (one.holds === null || one.holds.length > 0)) ?? true),
    stays = [...now.pays.map(paySays), ...now.stays.map((one) => `${one}.`)];
  return (
    <div className="alone-all">
      <div className="lab-answer">
        <h2 role="status" ref={land} tabIndex={-1}>
          {busy ? 'Stopping everything…' : headOf(now, alone.list ?? [])}
        </h2>
        <p>
          {now.off
            ? now.stays.length
              ? 'What stays trades by itself once its price comes. You end it in Money, under “From your wallet”.'
              : 'Nothing of yours trades or pays by itself.'
            : now.tradesNothing && theirs.length
              ? 'The permission to trade there is gone, so nobody can close it for you until you sign once. A stop at the exchange still works.'
              : now.tradesNothing
                ? now.pays.length
                  ? stillPays(now.pays)
                  : now.hasAssistantAccess && !now.unread.length
                    ? 'No orders are running on their own.'
                    : 'Whether a payment of yours repeats can’t be checked right now.'
                : pressed && !busy && !may && now.wallets.length
                  ? 'What we can stop is stopped. The rest is in your own wallet, and only that wallet can end it.'
                  : onlyLeftUnread(now)
                    ? 'It never traded. What still lies there, and whether the exchange still lists its permission, can’t be read right now. We keep asking.'
                    : now.unread.length
                      ? 'Something of yours may still trade where nothing could be read. We keep asking.'
                      : leaving
                        ? leaving.says
                        : may
                          ? 'One press stops all that we can stop. It ends for good and doesn’t come back by itself.'
                          : now.wallets.length
                            ? 'It is in your own wallet, so only that wallet can end it.'
                            : 'It opens nothing any more. This page says so as soon as the last of it is closed.'}
        </p>
        {now.hasAssistantAccess ? (
          <p>Stop everything also disconnects Your AI and cancels open invitations. A connection alone can’t trade.</p>
        ) : null}
        {may ? (
          stops(holds || leaving?.closes === true, holds && !leaving)
        ) : kept.some(({ id }) => alone.list?.some((one) => one.id === id && !one.needsThem && !one.left)) ? (
          <p className="picks">
            <button type="button" className="press" disabled={alone.busy !== null} aria-busy={busy} onClick={() => stopAll(true)}>
              {busy ? 'Closing' : 'Close what you kept'}
            </button>
          </p>
        ) : null}
        {/* Beside something that still trades, the first press is the one that stops that. */}
        {theirs.map((one) => (
          <p key={one.id} className="picks">
            <button
              type="button"
              className={may ? 'press quiet' : 'press'}
              disabled={alone.busy !== null}
              aria-busy={alone.busy === `back:${one.id}`}
              onClick={() => alone.bringBack(one.id, true)}
            >
              {alone.busy === `back:${one.id}`
                ? 'Waiting for your wallet'
                : `Close ${(may || theirs.length > 1) && one.name ? `“${shortly(one.name)}”` : 'it'} with your wallet and bring its money back`}
            </button>
          </p>
        ))}
        <Said alone={alone} at="all" />
        {alone.said?.at.startsWith('back:') ? <Said alone={alone} at={alone.said.at} /> : null}
      </div>
      {lines.length || now.unread.length ? (
        <ul className="alone-kinds">
          {lines.map((one) => (
            <li key={one.key}>
              {one.run ? (
                <button type="button" className="alone-open" onClick={() => alone.look({ is: 'run', id: one.run! })}>
                  {one.name}
                </button>
              ) : (
                <b>{one.name}</b>
              )}
              <span>{one.says}</span>
            </li>
          ))}
          {now.unread.map((one) => (
            <li key={one} className="unread">
              <b>{one}</b>
              <span>can’t be checked right now</span>
            </li>
          ))}
        </ul>
      ) : null}
      {now.wallets.map((one) => {
        const own = one.count - one.elsewhere;
        return (
          <section key={one.wallet} className="alone-wallet">
            <h3>Your wallet {short(one.wallet)}</h3>
            <p>
              {one.here
                ? 'It buys by itself, straight at the exchange. Only a signature of this wallet ends that.'
                : 'It buys by itself, and only a signature of that wallet ends it. Open that wallet here, then press again.'}
            </p>
            {one.here ? (
              <p className="picks">
                {own ? (
                  <button
                    type="button"
                    className="press"
                    disabled={alone.busy !== null}
                    aria-busy={walletBusy}
                    onClick={() => alone.endWallet(false)}
                  >
                    {walletBusy ? 'Waiting for your wallet' : `End ${own === 1 ? 'it' : `all ${own}`} with one signature`}
                  </button>
                ) : null}
                {one.elsewhere ? (
                  <button type="button" className="press quiet" disabled={alone.busy !== null} onClick={() => alone.endWallet(true)}>
                    {own ? 'Also end' : 'End'} {countOf(one.elsewhere, 'order')} from other apps
                  </button>
                ) : null}
              </p>
            ) : null}
            {one.elsewhere ? <p className="dim">One from another app may be a stop that protects you. Look there first.</p> : null}
          </section>
        );
      })}
      {now.off || (alone.said?.good && !now.wallets.length && !now.unread.length) ? null : <Said alone={alone} at="wallet" />}
      {stays.length ? (
        <section className="alone-stays">
          <h3>What stays</h3>
          <ul>
            {stays.map((one) => (
              <li key={one}>{one}</li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
