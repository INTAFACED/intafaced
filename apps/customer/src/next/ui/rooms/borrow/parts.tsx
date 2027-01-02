/** What the Borrow room is made of, the same on a laptop and on the phone: what is owed and when it would be sold, a loan, and the way back. */
import { noBetter, noLess } from '../../../base/cents.ts';
import { useState, useSyncExternalStore, type FormEvent, type JSX } from 'react';
import { dollarsIn } from '../../../base/command/numbers.ts';
import { cmp, min, sign } from '../../../base/dec.ts';
import { ManualMark } from '../../../base/manual-mark.tsx';
import { useLive } from '../../../base/use-live.ts';
import type { Dec, Refused } from '../../../plug.ts';
import type { BorrowNow, BorrowPart } from '../../../plug/rooms/borrow.ts';
import { when } from '../../columns/kit.tsx';
import { cash } from '../../columns/figure.ts';
import { unsureIn } from '../../../base/command/field-number.ts';
import { useAmount } from '../../columns/which-number.tsx';
import { Hold } from '../../glass/hold.tsx';
import { WalletAsking, WalletCancel } from '../../pay/wallet-asks.tsx';
import { brief, Chips, Sum, useOne } from '../family.tsx';
import { backStops, costSays, many, rateSays, sellsSays, share, soldSays, stops, takes, takesSays, theirs, wouldSell } from './words.ts';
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

/** Nothing is owed yet: what it does, and what it costs. `isSaid`: the loan below says itself when the exchange would sell. */
export function Tells({ children, isSaid = false }: { children?: JSX.Element; isSaid?: boolean }): JSX.Element {
  return (
    <div className="sv-tells">
      <h2>
        Borrow against your coins <ManualMark page="borrow" what="a loan on your coins" />
      </h2>
      <p>Use BTC or HYPE as collateral for a dollar loan. Its value still changes with the market.</p>
      <p className="rk-note">
        Interest accrues until you repay.
        {isSaid
          ? null
          : ' Liquidation risk: if your coins fall far enough, the exchange can sell some or all of your collateral below market price.'}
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
      <h2>Amount owed</h2>
      <Sum>{cash(noLess(now.owed))}</Sum>
      <dl>
        <div>
          <dt>Collateral</dt>
          <dd>{behind.map((one) => many(one.behind, one.coin)).join(' and ') || '–'}</dd>
        </div>
        <div>
          <dt>Interest charged</dt>
          <dd>{costSays(now)}</dd>
        </div>
      </dl>
      {sells ? <p className="bo-sells">{sells}</p> : null}
      {/* Unknown, it is what stops a new loan, and stands there. */}
      {now.yearly === null ? null : <p className="rk-note">{rateSays(now)}</p>}
      {old === null ? null : <p className="rk-warn">Last updated {when(old)}. We’ll keep checking.</p>}
    </div>
  );
}
/** The newest sale of a week, also once nothing is owed any more. */
export function Sold({ engine }: { engine: BorrowPart }): JSX.Element | null {
  const sold = useLive(engine.sold);
  return 'value' in sold && sold.value ? <p className="rk-note">{soldSays(sold.value, when(sold.value.at))}</p> : null;
}
/** What the last press came to. */
export const Bad = ({ is }: { is: Borrow }): JSX.Element => (
  <>
    <WalletAsking />
    <Came is={is} />
  </>
);
const Came = ({ is }: { is: Borrow }): JSX.Element | null =>
  is.bad ? (
    <p className="rk-warn" role="alert">
      {is.bad}
    </p>
  ) : is.open && is.busy === null ? (
    <p className="rk-warn" role="status">
      Last request unconfirmed ({brief(is.open.amount)}). Press again and we check it first. It is never sent twice.
    </p>
  ) : is.done ? (
    <p className="sv-state" role="status">
      {is.done}
    </p>
  ) : null;

function Dollars({ label, value, type }: { label: string; value: string; type(next: string): void }): JSX.Element {
  const { field, which } = useAmount(value, type);
  return (
    <>
      <label>
        <span>{label}</span>
        <span className="rk-field">
          <span>$</span>
          <input {...field} />
        </span>
      </label>
      {which}
    </>
  );
}
/** One sum, one coin, one hold: it makes a debt, so it asks for what a payment asks for. */
export function Lend({ is, engine, now }: { is: Borrow; engine: BorrowPart; now: BorrowNow }): JSX.Element {
  const mine = theirs(now),
    [picked, pick] = useState<string | null>(null),
    [typed, type] = useState(''),
    // A new button for the next one: this one stays lit after it went.
    [turn, next] = useState(0),
    coin = mine.find((one) => one.coin === picked) ?? mine[0];
  if (!coin)
    return (
      <p className="rk-note">
        You need {now.coins.map((one) => one.coin).join(' or ')} in Trading to borrow. Buy some there first, and it shows up here.
      </p>
    );
  const amount = dollarsIn(typed),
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
    go = (): void => {
      if (!ready || busy) return;
      void is
        .press(
          'borrow',
          () => engine.borrow({ amount, coin: coin.coin, behind: needs, changes: now.changes }),
          `${brief(amount)} added to Trading. To spend it, transfer it to your wallet in Money. You see the fee before you confirm.`,
        )
        .then((ok) => {
          if (!ok) return;
          type('');
          next((n) => n + 1);
        });
    };
  return (
    // Enter in the field does nothing: only the hold borrows.
    <form className="sv-level" onSubmit={(e) => e.preventDefault()}>
      {mine.length > 1 ? (
        <Chips label="Collateral" of={mine.map((one) => [one.coin, one.coin] as const)} on={coin.coin} set={(next) => pick(next)} />
      ) : null}
      <Dollars label={`Borrow against ${coin.coin}`} value={typed} type={type} />
      <p className={no ? 'rk-warn' : 'rk-note'}>
        {typed !== '' && amount === null && !unsureIn(typed)
          ? 'Enter an amount in dollars, for example 200.'
          : (no ??
            (amount === null
              ? coin.room === null || cmp(coin.room, now.least) < 0
                ? stops(now, coin, now.least)
                : sign(now.owed) > 0
                  ? `Available to borrow: ${cash(noBetter(coin.room))} more.`
                  : `Available to borrow: ${cash(noBetter(coin.room))}, ${share(now.most)} of your ${coin.coin}’s value.`
              : takesSays(now, coin, amount)))}
      </p>
      {sells ? <p className="bo-sells">{sells}</p> : null}
      {sign(now.owed) > 0 || now.yearly === null ? null : <p className="rk-note">{rateSays(now)}</p>}
      <div className="sv-do">
        {/* `thumb`: whoever opens the room types first, so it doesn't take the focus on a laptop either. */}
        <Hold key={turn} thumb off={!ready || busy} go={go}>
          {is.busy === 'borrow' ? 'Borrowing…' : ready ? `Hold to borrow ${brief(amount)}` : 'Hold to borrow'}
        </Hold>
        {is.busy === 'borrow' ? <WalletCancel /> : null}
      </div>
    </form>
  );
}
export function Back({ is, engine, now }: { is: Borrow; engine: BorrowPart; now: BorrowNow }): JSX.Element {
  const [typed, type] = useState(''),
    amount = dollarsIn(typed),
    no = amount === null ? null : backStops(now, amount),
    allNo = backStops(now, now.owed),
    busy = is.busy !== null,
    go = (e: FormEvent): void => {
      e.preventDefault();
      if (amount === null || no !== null || busy) return;
      void is
        .press('repay', () => engine.repay({ amount, changes: now.changes }), `${brief(min(amount, now.owed))} repaid.`)
        .then((ok) => ok && type(''));
    };
  return (
    <form className="sv-level bo-back" onSubmit={go}>
      <Dollars label="Repay" value={typed} type={type} />
      <p className={no ? 'rk-warn' : 'rk-note'}>
        {typed !== '' && amount === null && !unsureIn(typed)
          ? 'Enter an amount in dollars, for example 200.'
          : (no ?? allNo ?? 'Paid from Trading. Your collateral is released as you repay.')}
      </p>
      <div className="sv-do">
        <button type="submit" className="press" disabled={amount === null || no !== null || busy}>
          {is.busy === 'repay' ? 'Repaying…' : amount !== null && no === null ? `Repay ${brief(min(amount, now.owed))}` : 'Repay'}
        </button>
        <button
          type="button"
          className="press quiet"
          disabled={busy || allNo !== null}
          onClick={() =>
            void is.press('all', () => engine.repay({ amount: 'all', changes: now.changes }), 'Loan repaid. Your collateral is released.')
          }
        >
          {is.busy === 'all' ? 'Repaying…' : 'Repay all'}
        </button>
        {is.busy === 'repay' || is.busy === 'all' ? <WalletCancel /> : null}
      </div>
    </form>
  );
}
