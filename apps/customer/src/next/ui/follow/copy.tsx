/** Following somebody with practice money: the step after an answer, the yes, and the copy beside what the page would have said. */
import { useState, type JSX } from 'react';
import { ManualMark } from '../../base/manual-mark.tsx';
import { liesIn } from '../../base/also-said.ts';
import { useLive, useNow } from '../../base/use-live.ts';
import type { FollowCopy } from '../../plug/follow-copy.ts';
import { signWords, SIGNS } from '../lab/alone/words.ts';
import { apartBy, copyHead, copyNow, COPY_TITLE, doesWords, heldRow, holdsNothing, inCents, theirRow, upTo } from './copy-words.ts';
import type { Copying } from './copy-state.ts';
import { dollars, spanWords, toneOf } from './words.ts';

const HOUR_MS = 3_600_000;
/** What stands between two stars is what somebody checks. */
const Lit = ({ of }: { of: string }): JSX.Element => <>{of.split('*').map((x, i) => (i % 2 ? <b key={i}>{x}</b> : x))}</>;

/** Right under the answer. Where it can't be taken, the reason stands there with the press that takes it away. */
export function Offer({ copying: c, phone = false }: { copying: Copying; phone?: boolean }): JSX.Element | null {
  const { copy, answer, not } = c;
  if (c.isOn && copy)
    return (
      <div className="fo-offer">
        {/* On the phone both stand one under the other, so there is nothing to go back to. */}
        {phone ? null : (
          <button
            type="button"
            className="press quiet"
            aria-expanded={c.view === 'copy'}
            onClick={() => c.open(c.view === 'copy' ? null : 'copy')}
          >
            {c.view === 'copy' ? 'View history' : 'Your copy'}
          </button>
        )}
        <span>
          <b>Copying this trader.</b> Not real money.
        </span>
      </div>
    );
  if (!answer || (!c.may && !c.begun && !copy)) return null;
  const last = copy ? (
    <button
      type="button"
      className="press quiet"
      aria-expanded={c.view === 'copy'}
      onClick={() => c.open(c.view === 'copy' ? null : 'copy')}
    >
      Your last copy{copy?.left ? (copy.left === 'unread' ? '' : `, ${leftWords(copy)} left in it`) : ''}
    </button>
  ) : null;
  if (!c.may && !c.begun) return <div className="fo-offer">{last}</div>;
  if (not)
    return (
      <div className="fo-offer">
        <b>{COPY_TITLE}</b>
        <span>{not.words}</span>
        {not.tries.map((one) => (
          <button key={one.says} type="button" className="press quiet" onClick={() => c.does(one)}>
            {one.says}
          </button>
        ))}
        {last}
      </div>
    );
  return (
    <div className="fo-offer">
      {c.view === 'form' ? null : (
        <button type="button" className={c.first && !c.begun ? 'press quiet' : 'press'} onClick={() => c.open('form')}>
          {c.begun ? 'Continue setup' : COPY_TITLE}
        </button>
      )}
      <span>
        {c.begun
          ? 'Setup isn’t finished. Nothing trades until you sign in your wallet.'
          : 'Runs in a separate account of yours. Not real money. The trader has no access and isn’t told.'}
      </span>
      {last}
    </div>
  );
}

/** The yes: what the answer holds against them, what the copy does, and what the wallet is asked for. It counts for exactly this answer. */
export function Begin({ copying: c }: { copying: Copying }): JSX.Element | null {
  const { look, answer, first, busy } = c;
  if (!answer) return null;
  const now = busy?.is === 'start' ? SIGNS.indexOf(busy.step ?? 'open_account') : -1;
  return (
    <form
      className="fo-copy"
      aria-label={COPY_TITLE}
      onSubmit={(e) => {
        e.preventDefault();
        void c.start();
      }}
    >
      <section>
        <h3>
          Copy settings <ManualMark page="follow" what="copying a trader" />
        </h3>
        {first ? (
          <>
            <p className="lead">{first.says}</p>
            <span className="picks">
              <button type="button" aria-pressed={c.knows} disabled={c.waits} onClick={c.know}>
                {first.yes}
              </button>
            </span>
          </>
        ) : (
          <p className="lead">
            Copying these trades would have earned a net gain after costs ({spanWords(answer)}). Future results may differ.
          </p>
        )}
        <p>You approve only this trader, amount, limits and delay.</p>
      </section>
      <section>
        <h3>What the copy does</h3>
        <ul className="fo-lines">
          {doesWords(look.terms, answer).map((one) => (
            <li key={one}>
              <Lit of={one} />
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h3>Wallet approvals</h3>
        <ol className="fo-signs">
          {SIGNS.map((step, i) => (
            <li key={step} className={i < now ? 'done' : i === now ? 'on' : ''} aria-current={i === now ? 'step' : undefined}>
              {signWords(step, dollars(look.terms.money))}
            </li>
          ))}
        </ol>
        <footer>
          <button type="submit" className="press" disabled={!c.knows || c.waits} aria-busy={busy !== null}>
            {busy?.is === 'start' ? (busy.step ? 'Waiting for your wallet' : 'Starting…') : c.begun ? 'Continue' : 'Start copying'}
          </button>
          {c.begun ? (
            <button type="button" className="press quiet" disabled={c.waits} onClick={() => void c.takeBack()}>
              {busy?.is === 'stop' ? 'Canceling…' : 'Cancel setup'}
            </button>
          ) : (
            <button type="button" className="press quiet" disabled={busy !== null} onClick={() => c.open(null)}>
              Not now
            </button>
          )}
          <p role={c.said ? 'alert' : undefined} className={c.said ? 'said' : ''}>
            {c.said ?? (c.knows ? 'Nothing trades before the last signature.' : 'Confirm the risk above first.')}
          </p>
        </footer>
      </section>
    </form>
  );
}

/** The copy as it stands, what it holds, and the page beside it. */
export function Runs({ copying: c, copy }: { copying: Copying; copy: FollowCopy }): JSX.Element {
  const head = copyHead(copy),
    now = useNow(15_000),
    [sure, ask] = useState(false);
  return (
    <div className="fo-copy">
      <section>
        <h3>Your copy</h3>
        <h2>
          {head.begins} <b className={`n ${head.tone}`}>{head.lit}</b>
          {head.ends}
        </h2>
        <p>{copyNow(copy, now)}</p>
        {copy.state === 'running' ? (
          <footer>
            {sure ? (
              <>
                <p className="said">Stop copying permanently and close all copied positions?</p>
                <button type="button" className="press" disabled={c.waits} onClick={() => void c.stop()}>
                  {c.busy?.is === 'stop' ? 'Stopping…' : 'Close positions and stop'}
                </button>
                <button type="button" className="press quiet" disabled={c.waits} onClick={() => ask(false)}>
                  Keep it
                </button>
              </>
            ) : (
              <>
                {copy.permission?.renews ? (
                  <button type="button" className="press" disabled={c.waits} onClick={() => void c.renew()}>
                    {c.busy?.is === 'on' ? 'Waiting for your wallet' : 'Renew permission'}
                  </button>
                ) : null}
                <button type="button" className="press quiet" onClick={() => ask(true)}>
                  Stop copying
                </button>
              </>
            )}
            <Said of={c.said} />
          </footer>
        ) : (
          <Over copying={c} copy={copy} />
        )}
      </section>
      <section>
        <h3>Open positions</h3>
        {copy.holds === null ? (
          <p>Open positions can’t be read right now. Some may be open.</p>
        ) : copy.holds.length ? (
          <dl className="fo-list">
            {copy.holds.map((one) => {
              const { name, more } = heldRow(one);
              return (
                <div key={`${one.coin}${one.side}`}>
                  <dt>{name}</dt>
                  <dd className={one.stop ? 'n' : 'n down'}>{more}</dd>
                </div>
              );
            })}
          </dl>
        ) : (
          <p>{holdsNothing(copy)}</p>
        )}
        {copy.theirs.length ? (
          <>
            <h3>Trader’s recent trades</h3>
            <dl className="fo-did">
              {copy.theirs.map((one) => {
                const { name, more } = theirRow(one, Date.now());
                return (
                  <div key={one.id}>
                    <dt>{name}</dt>
                    <dd>{more}</dd>
                  </div>
                );
              })}
            </dl>
          </>
        ) : null}
      </section>
      <section>
        <h3>Actual vs. estimated</h3>
        <Beside key={copy.id} copying={c} copy={copy} />
      </section>
    </div>
  );
}
const Said = ({ of }: { of: string | null }): JSX.Element | null =>
  of ? (
    <p role="alert" className="said">
      {of}
    </p>
  ) : null;
/** What lies in its account, as an idea's button says it: what comes back, to the cent. */
const leftWords = (copy: FollowCopy): string =>
  copy.left === null || copy.left === 'unread' ? 'balance' : dollars(liesIn({ ...copy, worth: copy.left })!);
/** What is left to do with one that is over: close what it still holds, and bring its money home. */
function Over({ copying: c, copy }: { copying: Copying; copy: FollowCopy }): JSX.Element | null {
  const { left } = copy,
    holds = copy.holds === null ? left !== null : copy.holds.length > 0;
  if (copy.closing || (!holds && left === null)) return c.said ? <Said of={c.said} /> : null;
  if (copy.needsThem)
    return (
      <footer>
        <button type="button" className="press" disabled={c.waits} onClick={() => void c.bringBack(true)}>
          {c.busy?.is === 'back' ? 'Waiting for your wallet' : 'Close positions and withdraw'}
        </button>
        <Said of={c.said} />
      </footer>
    );
  return (
    <footer>
      {holds ? (
        <button type="button" className="press" disabled={c.waits} onClick={() => void c.stop()}>
          {c.busy?.is === 'stop' ? 'Closing…' : copy.holds === null ? 'Close any open positions' : 'Close positions'}
        </button>
      ) : null}
      {left !== null && !copy.holds?.length ? (
        <button type="button" className={holds ? 'press quiet' : 'press'} disabled={c.waits} onClick={() => void c.bringBack()}>
          {c.busy?.is === 'back' ? 'Waiting for your wallet' : `Withdraw ${leftWords(copy)}`}
        </button>
      ) : null}
      <Said of={c.said} />
    </footer>
  );
}
function Beside({ copying: c, copy }: { copying: Copying; copy: FollowCopy }): JSX.Element {
  const [live] = useState(() => c.copies.beside(copy.id)),
    seen = useLive(live),
    now = useNow(60_000);
  // Before that nothing is there to be laid beside anything, whatever can or can't be read.
  if (
    copy.began !== null &&
    copy.state === 'running' &&
    now - copy.began < HOUR_MS &&
    !(seen.is !== 'unknown' && seen.is !== 'loading' && seen.value.is === 'ready')
  )
    return <p>Comparison available after the first full hour.</p>;
  if (seen.is === 'unknown') return <p>{seen.why}</p>;
  if (seen.is === 'loading' || seen.value.is === 'reading') return <p>Calculating from their trades and yours.</p>;
  if (seen.value.is === 'cannot') return <p>{seen.value.why}</p>;
  const b = { ...seen.value, ...inCents(seen.value) };
  return (
    <>
      <dl className="fo-two">
        <div>
          <dt>Estimate</dt>
          <dd className="n">{dollars(b.byPage)}</dd>
        </div>
        <div>
          <dt>Your copy</dt>
          <dd className="n">{dollars(b.byCopy)}</dd>
        </div>
      </dl>
      <p>
        {upTo(b, copy.ended)} {apartBy(b.byPage, b.byCopy)}
      </p>
      <dl className="fo-list fo-why">
        {b.reasons.map((one) => (
          <div key={one.words}>
            <dt>{one.words}</dt>
            <dd className={`n ${toneOf(one.amount)}`}>{dollars(one.amount, true)}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}
