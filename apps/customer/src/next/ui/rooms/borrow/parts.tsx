/** What the Borrow room is made of, the same on a laptop and on the phone: what is owed and when it would be sold, a loan, and the way back. */
import { noBetter, noLess } from '../../../base/cents.ts';
import { useState, useSyncExternalStore, type FormEvent, type JSX } from 'react';
import { cmp, isDec, min, sign } from '../../../base/dec.ts';
import { useLive } from '../../../base/use-live.ts';
import type { Dec, Refused } from '../../../plug.ts';
import type { BorrowNow, BorrowPart } from '../../../plug/rooms/borrow.ts';
import { cash, when } from '../../columns/kit.tsx';
import { brief, Chips, Sum, useOne } from '../family.tsx';
import { backStops, costSays, many, rateSays, sellsSays, share, stops, takes, takesSays, theirs, wouldSell } from './words.ts';
import '../savings/savings.css';
import './borrow.css';

export function useBorrow(engine: BorrowPart) {
  const user = useSyncExternalStore(engine.owner.watch, engine.owner.read, engine.owner.read),
    open = useSyncExternalStore(engine.open.watch, engine.open.read, engine.open.read),
    answer = useLive(engine.now),
    one = useOne(),
    // Here and not in the form: on the phone the form moves to another place as soon as something is owed.
    [done, tell] = useState<string | null>(null);
  return {
    user,
    open,
    now: 'value' in answer ? answer.value : null,
    old: answer.is === 'old' ? answer.at : null,
    unread: answer.is === 'unknown' ? answer.why : null,
    ...one,
    done,
    press(name: string, work: () => Promise<Refused | null>, says: string): Promise<boolean> {
      tell(null);
      return one.run(name, async () => {
        const no = await work();
        if (no) throw new Error(no.words);
        tell(says);
      });
    },
  };
}
export type Borrow = ReturnType<typeof useBorrow>;

const typedDollars = (typed: string): Dec | null => {
  const plain = typed.replace(/^\$/, '').replaceAll(',', '').trim();
  return isDec(plain) && !plain.startsWith('-') && (plain.split('.')[1]?.length ?? 0) <= 2 ? plain : null;
};

/** Nothing is owed yet: what it does, and what it costs. `isSaid`: the loan below says itself when the exchange would sell. */
export function Tells({ children, isSaid = false }: { children?: JSX.Element; isSaid?: boolean }): JSX.Element {
  return (
    <div className="sv-tells">
      <h2>Dollars on the coins you keep</h2>
      <p>Borrow dollars on your BTC or HYPE and spend them, without selling any. Your coins stay yours and go on rising and falling.</p>
      <p className="rk-note">
        You pay interest until you pay back, whenever you like.
        {isSaid
          ? null
          : ' If the coins fall very far, the exchange sells some of those behind your loan, or all if it must, below their price.'}
      </p>
      {children}
    </div>
  );
}
export function There({ now, old }: { now: BorrowNow; old: number | null }): JSX.Element {
  const sells = sellsSays(now),
    behind = now.coins.filter((one) => sign(one.behind) > 0);
  return (
    <div className="sv-there">
      <h2>You owe</h2>
      <Sum>{cash(noLess(now.owed))}</Sum>
      <dl>
        <div>
          <dt>Stands behind it</dt>
          <dd>{behind.map((one) => many(one.behind, one.coin)).join(' and ') || '–'}</dd>
        </div>
        <div>
          <dt>Interest so far</dt>
          <dd>{costSays(now)}</dd>
        </div>
      </dl>
      {sells ? <p className="bo-sells">{sells}</p> : null}
      {/* Unknown, it is what stops a new loan, and stands there. */}
      {now.yearly === null ? null : <p className="rk-note">{rateSays(now)}</p>}
      {old === null ? null : <p className="rk-warn">No new answer since {when(old)}. We keep asking.</p>}
    </div>
  );
}
/** What the last press came to. */
export const Bad = ({ is }: { is: Borrow }): JSX.Element | null =>
  is.bad ? (
    <p className="rk-warn" role="alert">
      {is.bad}
    </p>
  ) : is.open && is.busy === null ? (
    <p className="rk-warn" role="status">
      The exchange hasn’t said yet whether your last press worked ({brief(is.open.amount)}). Press again and we look first. Nothing is done
      twice.
    </p>
  ) : is.done ? (
    <p className="sv-state" role="status">
      {is.done}
    </p>
  ) : null;

function Dollars({ label, value, type }: { label: string; value: string; type(next: string): void }): JSX.Element {
  return (
    <label>
      <span>{label}</span>
      <span className="rk-field">
        <span>$</span>
        <input inputMode="decimal" autoComplete="off" value={value} onChange={(e) => type(e.currentTarget.value)} />
      </span>
    </label>
  );
}
/** One sum, one coin, one press. */
export function Lend({ is, engine, now }: { is: Borrow; engine: BorrowPart; now: BorrowNow }): JSX.Element {
  const mine = theirs(now),
    [picked, pick] = useState<string | null>(null),
    [typed, type] = useState(''),
    coin = mine.find((one) => one.coin === picked) ?? mine[0];
  if (!coin)
    return (
      <p className="rk-note">
        You need {now.coins.map((one) => one.coin).join(' or ')} of your own in your trading account for this. Buy some there first, and it
        shows up here.
      </p>
    );
  const amount = typedDollars(typed),
    no = amount === null ? null : stops(now, coin, amount),
    needs = amount === null ? null : takes(now, coin, amount),
    ready = amount !== null && no === null && needs !== null,
    // Before anything is typed the first loan already says it, of the least there is: how far that is doesn't change with the amount.
    sells = ready
      ? wouldSell(now, coin, amount)
      : typed === '' && sign(now.owed) === 0 && !stops(now, coin, now.least)
        ? wouldSell(now, coin, now.least)
        : null,
    busy = is.busy !== null,
    go = (e: FormEvent): void => {
      e.preventDefault();
      if (!ready || busy) return;
      void is
        .press(
          'borrow',
          () => engine.borrow({ amount, coin: coin.coin, behind: needs, changes: now.changes }),
          `${brief(amount)} is in your trading account. To pay with it, bring it to your wallet or to Spending from Money first. What the exchange takes for that stands there before you agree.`,
        )
        .then((ok) => ok && type(''));
    };
  return (
    <form className="sv-level" onSubmit={go}>
      {mine.length > 1 ? (
        <Chips label="On which coin" of={mine.map((one) => [one.coin, one.coin] as const)} on={coin.coin} set={(next) => pick(next)} />
      ) : null}
      <Dollars label={`Borrow on your ${coin.coin}`} value={typed} type={type} />
      <p className={no ? 'rk-warn' : 'rk-note'}>
        {typed !== '' && amount === null
          ? 'Say how much in dollars, for example 200.'
          : (no ??
            (amount === null
              ? coin.room === null || cmp(coin.room, now.least) < 0
                ? stops(now, coin, now.least)
                : sign(now.owed) > 0
                  ? `Up to ${cash(noBetter(coin.room))} more.`
                  : `Up to ${cash(noBetter(coin.room))}. That is ${share(now.most)} of what your ${coin.coin} is worth.`
              : takesSays(now, coin, amount)))}
      </p>
      {sells ? <p className="bo-sells">{sells}</p> : null}
      {sign(now.owed) > 0 || now.yearly === null ? null : <p className="rk-note">{rateSays(now)}</p>}
      <div className="sv-do">
        <button type="submit" className="press" disabled={!ready || busy}>
          {is.busy === 'borrow' ? 'Borrowing…' : ready ? `Borrow ${brief(amount)}` : 'Borrow'}
        </button>
      </div>
    </form>
  );
}
export function Back({ is, engine, now }: { is: Borrow; engine: BorrowPart; now: BorrowNow }): JSX.Element {
  const [typed, type] = useState(''),
    amount = typedDollars(typed),
    no = amount === null ? null : backStops(now, amount),
    allNo = backStops(now, now.owed),
    busy = is.busy !== null,
    go = (e: FormEvent): void => {
      e.preventDefault();
      if (amount === null || no !== null || busy) return;
      void is
        .press('repay', () => engine.repay({ amount, changes: now.changes }), `${brief(min(amount, now.owed))} is paid back.`)
        .then((ok) => ok && type(''));
    };
  return (
    <form className="sv-level bo-back" onSubmit={go}>
      <Dollars label="Pay back" value={typed} type={type} />
      <p className={no ? 'rk-warn' : 'rk-note'}>
        {typed !== '' && amount === null
          ? 'Say how much in dollars, for example 200.'
          : (no ?? allNo ?? 'It comes from the dollars in your trading account, and your coins come free with it.')}
      </p>
      <div className="sv-do">
        <button type="submit" className="press" disabled={amount === null || no !== null || busy}>
          {is.busy === 'repay' ? 'Paying back…' : amount !== null && no === null ? `Pay back ${brief(min(amount, now.owed))}` : 'Pay back'}
        </button>
        <button
          type="button"
          className="press quiet"
          disabled={busy || allNo !== null}
          onClick={() =>
            void is.press(
              'all',
              () => engine.repay({ amount: 'all', changes: now.changes }),
              'All of it is paid back, and your coins are free again.',
            )
          }
        >
          {is.busy === 'all' ? 'Paying back…' : 'Pay all of it back'}
        </button>
      </div>
    </form>
  );
}
