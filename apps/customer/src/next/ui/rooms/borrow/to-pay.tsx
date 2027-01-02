/** A loan for a payment that costs more than somebody has. In Borrow they say once whether it may be offered and up to what; at the payment it is a step of its own, read and signed each time. */
import { useEffect, useState, type FormEvent, type JSX, type ReactNode } from 'react';
import { noBetter, noLess } from '../../../base/cents.ts';
import { dollarsIn } from '../../../base/command/numbers.ts';
import { add, cmp, max, sign, sub } from '../../../base/dec.ts';
import { useFreeze } from '../../../base/frozen.ts';
import { NOT_YET } from '../../../base/known.ts';
import { still } from '../../../base/still.ts';
import { known, useLive } from '../../../base/use-live.ts';
import type { Dec } from '../../../plug.ts';
import type { BorrowPart } from '../../../plug/rooms/borrow.ts';
import { usePlug } from '../../columns/kit.tsx';
import { cash } from '../../columns/figure.ts';
import { useAmount } from '../../columns/which-number.tsx';
import { Hold } from '../../glass/hold.tsx';
import { Bad, useBorrow, type Borrow } from './parts.tsx';
import { rateSays, stops, takes, takesSays, theirs, wouldSell } from './words.ts';
import './borrow.css';

/** Whether a payment may offer one. Off until they say how much. */
export function ToPay({ engine }: { engine: BorrowPart }): JSX.Element | null {
  const read = useLive(engine.toPay.most),
    most = known(read) ?? null,
    [typed, type] = useState(''),
    [bad, tell] = useState<string | null>(null),
    { field, which, asks } = useAmount(typed, type),
    wish = dollarsIn(typed),
    next = wish !== null && sign(wish) > 0 ? wish : null,
    set = (to: Dec | null): void => {
      const kept = engine.toPay.set(to);
      type('');
      tell(kept ? null : 'This browser can’t keep that. It holds until you close the page.');
    },
    go = (e: FormEvent): void => {
      e.preventDefault();
      if (next) set(next);
    };
  if (read.is === 'loading') return null;
  return (
    <form className="sv-level bo-pay" onSubmit={go}>
      <h3>Loan at checkout</h3>
      <p className="rk-note">
        {most === null
          ? 'Off. Turn it on, and a shop payment you can’t cover offers a loan. Your wallet, savings and free dollars in Trading go first, and you sign each loan.'
          : `On, up to ${cash(most)} owed in total. Your wallet, savings and free dollars in Trading go first, and you sign each loan.`}
      </p>
      <label>
        <span>Most you want to owe</span>
        <span className="rk-field">
          <span>$</span>
          <input {...field} />
        </span>
      </label>
      {which}
      {typed !== '' && !asks && !next ? <p className="rk-warn">Enter an amount in dollars, for example 200.</p> : null}
      {bad ? <p className="rk-warn">{bad}</p> : null}
      <div className="sv-do">
        <button type="submit" className="press" disabled={!next}>
          {most === null ? 'Turn on' : 'Change limit'}
        </button>
        {most === null ? null : (
          <button type="button" className="press quiet" onClick={() => set(null)}>
            Turn off
          </button>
        )}
      </div>
    </form>
  );
}

/** What a payment lacks once wallet, savings and the free dollars in Trading are counted. `leaves`: what has to leave Trading for it, `fee` of it for the transfer. */
export interface Lacks {
  readonly leaves: Dec;
  readonly fee: Dec;
  readonly has: Dec;
}
/** Only if they switched it on, it is known what they owe, and nothing of theirs is frozen. `children`: what stands there instead where none can be had. */
export function LoanFor({ lacks, children }: { lacks: Lacks; children?: ReactNode }): JSX.Element {
  const plug = usePlug(),
    { more } = plug,
    lends = known(useLive(more?.rooms ?? NO_ROOMS))?.some((one) => one.name === 'borrow') === true,
    frozen = useFreeze(plug),
    isSaid = known(useLive(plug.person?.standing ?? NOT_YET)) !== null,
    [engine, set] = useState<BorrowPart | null>(null);
  useEffect(() => {
    if (!lends || !more) return;
    let here = true;
    void more.part('borrow').then(
      (part) => here && set(part as BorrowPart),
      () => undefined,
    );
    return () => void (here = false);
  }, [lends, more]);
  return engine && isSaid && frozen === false ? (
    <Offer engine={engine} lacks={lacks}>
      {children}
    </Offer>
  ) : (
    <>{children}</>
  );
}
const NO_ROOMS: NonNullable<ReturnType<typeof usePlug>['more']>['rooms'] = still({ is: 'known', value: [], at: 0 });

function Offer({ engine, lacks, children }: { engine: BorrowPart; lacks: Lacks; children: ReactNode }): JSX.Element {
  const is = useBorrow(engine),
    most = known(useLive(engine.toPay.most)) ?? null,
    { now } = is;
  if (!is.user || most === null || !now || !theirs(now).length) return <>{children}</>;
  return (
    <Loan is={is} engine={engine} most={most} now={now} lacks={lacks}>
      {children}
    </Loan>
  );
}
function Loan({
  is,
  engine,
  most,
  now,
  lacks,
  children,
}: {
  is: Borrow;
  engine: BorrowPart;
  most: Dec;
  now: NonNullable<Borrow['now']>;
  lacks: Lacks;
  children: ReactNode;
}): JSX.Element {
  const { account, positions } = usePlug(),
    trading = useLive(account),
    trades = known(useLive(positions));
  const mine = theirs(now),
    missing = noLess(sub(lacks.leaves, lacks.has)),
    amount = max(missing, noLess(now.least)),
    coin = mine.find((one) => stops(now, one, amount) === null),
    behind = coin ? takes(now, coin, amount) : null;
  // What is free there was read before this loan, so what it brought would be missing in it, and the same would be borrowed twice.
  if (trading.is !== 'known' || trading.at <= now.since)
    return (
      <>
        <p role="status">Checking Trading…</p>
        <Bad is={is} />
      </>
    );
  // It never says how far below nothing that is, so nobody knows how much of a loan would stay behind the trades.
  if (sign(lacks.has) <= 0 && trades?.length !== 0)
    return (
      <>
        {children}
        <p className="rk-note">No loan for this bill: your open trades hold all that is in Trading.</p>
      </>
    );
  if (cmp(add(now.owed, amount), most) > 0)
    return (
      <>
        {children}
        <p className="rk-note">
          A {cash(amount)} loan would go over your limit of {cash(most)}
          {sign(now.owed) > 0 ? `, and you owe ${cash(noLess(now.owed))} already` : ''}. You set it in Borrow.
        </p>
      </>
    );
  if (!coin || behind === null)
    return (
      <>
        {children}
        <p className="rk-note">No loan for this bill: {stops(now, mine[0]!, amount)}</p>
      </>
    );
  const rest = sub(amount, missing);
  return (
    <section className="bo-pay" aria-label="Loan for this bill">
      <h3>Borrow against your {coin.coin}</h3>
      <dl className="py-sums">
        <div>
          <dt>You borrow</dt>
          <dd>
            <b>{cash(amount)}</b>
          </dd>
        </div>
        {sign(lacks.has) > 0 ? (
          <div>
            <dt>Free in Trading</dt>
            <dd>{cash(noBetter(lacks.has))}</dd>
          </div>
        ) : null}
        <div>
          <dt>Transfer fee</dt>
          <dd>{cash(noLess(lacks.fee))}</dd>
        </div>
        <div>
          <dt>You pay back</dt>
          <dd>{cash(amount)} plus interest</dd>
        </div>
      </dl>
      <p className="rk-note">
        {rateSays(now)} {takesSays(now, coin, amount)}
        {sign(rest) > 0 ? ` ${cash(now.least)} is the minimum, so ${cash(rest)} of it stays in Trading.` : ''}
      </p>
      <p className="bo-sells">{wouldSell(now, coin, amount)}</p>
      {/* `thumb`: it stands below a bill that is still being read, so it doesn't take the focus on a laptop either. */}
      <Hold
        thumb
        off={is.busy !== null || is.old !== null}
        go={() =>
          void is.press(
            'borrow',
            () => engine.borrow({ amount, coin: coin.coin, behind, changes: now.changes }),
            `${cash(amount)} borrowed. Move it to your wallet, then pay.`,
          )
        }
      >
        {is.busy === 'borrow' ? 'Borrowing…' : `Hold to borrow ${cash(amount)}`}
      </Hold>
      <Bad is={is} />
    </section>
  );
}
