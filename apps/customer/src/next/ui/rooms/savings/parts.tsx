/** What the Savings room is made of, the same on a laptop and on the phone: what there is, the switch, what moved, and a bad day to try out. */
import { useState, useSyncExternalStore, type FormEvent, type JSX } from 'react';
import { cmp, isDec, round } from '../../../base/dec.ts';
import { useLive } from '../../../base/use-live.ts';
import type { Refused } from '../../../plug.ts';
import type { SavingsNow, SavingsPart, TryOut } from '../../../plug/rooms/savings.ts';
import { cash, when } from '../../columns/kit.tsx';
import { brief, canUse, Sum, useOne } from '../family.tsx';
import { earned, firstMove, lossSays, moveNow, moveSays, paidBy, rateSays, reach } from './words.ts';
import './savings.css';

export function useSavings(engine: SavingsPart) {
  const user = useSyncExternalStore(engine.owner.watch, engine.owner.read, engine.owner.read),
    wallet = useSyncExternalStore(engine.wallet.watch, engine.wallet.read, engine.wallet.read),
    answer = useLive(engine.now),
    one = useOne();
  return {
    user,
    wallet,
    now: 'value' in answer ? answer.value : null,
    /** Since when nothing new has come. */
    old: answer.is === 'old' ? answer.at : null,
    unread: answer.is === 'unknown' ? answer.why : null,
    ...one,
    /** A press that says why when it didn't go. */
    press: (name: string, work: () => Promise<Refused | null>): Promise<boolean> =>
      one.run(name, async () => {
        const no = await work();
        if (no) throw new Error(no.words);
      }),
  };
}
export type Savings = ReturnType<typeof useSavings>;

/** Nobody's yet: what it does, and who pays for it. */
export function Tells({ children }: { children?: JSX.Element }): JSX.Element {
  return (
    <div className="sv-tells">
      <h2>Money that waits can earn</h2>
      <p>Say how much stays ready in your wallet. The rest earns interest until you need it, and comes back by itself when you pay.</p>
      <p className="rk-note">
        Interest comes from people who borrow these dollars. What they pay changes, and if somebody never pays back, everybody in the pool
        loses a part.
      </p>
      {children}
    </div>
  );
}
export function There({ is, now, old }: { is: Savings; now: SavingsNow; old: number | null }): JSX.Element {
  const { savings: s, plan } = now,
    says = reach(now),
    loss = lossSays(now),
    next = now.next;
  return (
    <div className="sv-there">
      <h2>In savings</h2>
      <Sum>{s ? cash(round(s.worth, 2, 'half-up')) : '–'}</Sum>
      <p className={says.warn ? 'rk-warn' : 'rk-note'}>{says.line}</p>
      <dl>
        <div>
          <dt>Earned so far</dt>
          <dd>{s?.earned ? earned(s.earned) : '–'}</dd>
        </div>
        <div>
          <dt>Ready in your wallet</dt>
          <dd>{canUse(now.free)}</dd>
        </div>
        {plan ? (
          <div>
            <dt>Stays there</dt>
            <dd>{brief(plan.keep)}</dd>
          </div>
        ) : null}
      </dl>
      {s && s.earned === null ? (
        <p className="rk-note">Somebody moved this savings balance by hand, so we can’t say what of it was earned.</p>
      ) : null}
      {loss ? <p className="rk-warn">{loss}</p> : null}
      {now.walletOff ? (
        <p className="rk-warn">
          Payments from your wallet are turned off, so nothing goes in. What is inside still comes back when you need it.
        </p>
      ) : null}
      {next && !now.walletOff ? (
        <p className="rk-note">
          {cash(next.amount)} more goes in at about {when(Date.parse(next.from))}, unless you need it before.
        </p>
      ) : null}
      {old === null ? null : <p className="rk-warn">No new answer since {when(old)}. We keep asking.</p>}
      <p className="rk-note">
        {rateSays(now)} {paidBy(now)}
      </p>
      {is.bad ? (
        <p className="rk-warn" role="alert">
          {is.bad}
        </p>
      ) : null}
    </div>
  );
}
/** One sum and one press. The same form changes the level later. */
export function Level({ is, engine, now }: { is: Savings; engine: SavingsPart; now: SavingsNow }): JSX.Element {
  const on = now.state === 'on' || now.state === 'starting',
    first = now.plan?.keep ?? now.offers.keep ?? '',
    [typed, type] = useState<string | null>(null),
    keep = (typed ?? first).replace(/^\$/, '').replaceAll(',', '').trim(),
    fits = isDec(keep) && !keep.startsWith('-') && (keep.split('.')[1]?.length ?? 0) <= 2,
    changed = !on || (fits && now.plan !== null && cmp(keep, now.plan.keep) !== 0),
    busy = is.busy !== null,
    go = (e: FormEvent): void => {
      e.preventDefault();
      if (!fits || !changed || busy) return;
      void is.press('on', () => engine.on({ keep, most: now.offers.most })).then((done) => done && type(null));
    };
  return (
    <form className="sv-level" onSubmit={go}>
      <label>
        <span>Stays ready in your wallet</span>
        <span className="rk-field">
          <span>$</span>
          <input inputMode="decimal" autoComplete="off" value={typed ?? first} onChange={(e) => type(e.currentTarget.value)} />
        </span>
      </label>
      <p className="rk-note">
        {!fits
          ? 'Say how much in dollars, for example 200.'
          : on && !changed
            ? 'Change it whenever you like.'
            : (firstMove(now, keep) ?? 'We can’t see your wallet right now.')}
      </p>
      {on ? null : <p className="rk-note">At most {brief(now.offers.most)} goes in. We pay the network’s fees.</p>}
      <div className="sv-do">
        {changed ? (
          <button type="submit" className="press" disabled={!fits || busy || now.asOf === null}>
            {is.busy === 'on' ? 'Switching…' : now.state === 'must_sign' ? 'Switch it on again' : on ? 'Change it' : 'Switch on'}
          </button>
        ) : null}
        {on || now.state === 'must_sign' ? (
          <button type="button" className="press quiet" disabled={busy} onClick={() => void is.press('off', () => engine.off())}>
            {is.busy === 'off' ? 'Switching off…' : 'Switch off, and bring all of it back'}
          </button>
        ) : null}
      </div>
    </form>
  );
}
const STATE: Readonly<Partial<Record<SavingsNow['state'], string>>> = {
  starting: 'Your yes is on its way to the network. The first money goes in right after it.',
  stopping: 'It’s off. Nothing goes in any more, and what is in it comes back by itself.',
  must_sign: 'Nothing goes in any more until you say yes again. What is in it stays yours, and goes on earning.',
};
export const State = ({ now }: { now: SavingsNow }): JSX.Element | null =>
  STATE[now.state] ? (
    <p className="sv-state" role="status">
      {STATE[now.state]}
    </p>
  ) : null;

export function Moves({ now }: { now: SavingsNow }): JSX.Element {
  if (!now.moves.length) return <p className="rk-note sv-none">Each time money goes in or comes back, it stands here with its time.</p>;
  return (
    <ol className="sv-moves">
      {now.moves.map((one) => (
        <li key={one.id} className={one.state === 'not_done' ? 'no' : undefined}>
          <span>
            {moveSays(one)}
            <small>{moveNow(one)}</small>
          </span>
          {one.transaction?.url ? (
            <a href={one.transaction.url} target="_blank" rel="noreferrer">
              {cash(one.amount)}
            </a>
          ) : (
            <b>{cash(one.amount)}</b>
          )}
        </li>
      ))}
    </ol>
  );
}
/** Only where the borrower is a program of ours. */
export function BadDay({ is, engine, now }: { is: Savings; engine: SavingsPart; now: SavingsNow }): JSX.Element | null {
  if (now.practiceDay === null) return null;
  const all: readonly (readonly [TryOut, string, string])[] = [
    ['month', 'A month goes by', 'A whole month of interest arrives at once.'],
    now.practiceDay === 'dry'
      ? ['calm', 'Borrowers pay back', 'The pool has cash again.']
      : ['dry', 'Everything is lent out', 'The pool has no cash, so nothing can come back.'],
    ['loss', 'Somebody never pays back', 'A twentieth of what is lent is lost for good.'],
  ];
  return (
    <div className="sv-try">
      {all.map(([what, name, does]) => (
        <button key={what} type="button" disabled={is.busy !== null} onClick={() => void is.press(what, () => engine.attempt(what))}>
          <b>{name}</b>
          <small>{is.busy === what ? 'One moment…' : does}</small>
        </button>
      ))}
    </div>
  );
}
