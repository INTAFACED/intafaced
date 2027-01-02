/** "Your $412.00 is ready": this week's payday, and the one press that brings it into the person's own wallet. Unpressed it stays, and nothing moves. */
import { useRef, useState, type JSX, type ReactNode } from 'react';
import { payable, paydayLimit } from '../../../base/payday-bills.ts';
import { add, cmp, isZero, max, sub } from '../../../base/dec.ts';
import { noBetter, noLess } from '../../../base/cents.ts';
import { NOT_YET } from '../../../base/known.ts';
import { useLive } from '../../../base/use-live.ts';
import { useCovered } from '../../../base/veil.ts';
import type { Dec } from '../../../plug.ts';
import type { MoneyReviewed } from '../../../plug/money.ts';
import type { DueBill, PaydayPlan } from '../../../plug/payday.ts';
import { booked } from '../../columns/cents-of.ts';
import { useKnown, usePlug } from '../../columns/kit.tsx';
import { cash } from '../../columns/figure.ts';
import { dayOf, readyOf } from './first.ts';
import { OnItsWay, useFollowed, useUnderWay, useWalletFee } from './on-its-way.tsx';
import './history.css';
import './ready.css';

/** What is left of this payday once the bills that nothing is set aside for are paid. What they can spend already counts first. */
export function afterBills(arrives: Dec, spend: Dec | null, bills: readonly DueBill[] | undefined): string | null {
  const waits = (bills ?? []).filter((b) => b.stage === 'waiting').sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt));
  if (!waits.length || spend === null) return null;
  const all = add('0', ...waits.map((b) => b.amount)),
    needs = max('0', sub(all, spend)),
    rest = sub(arrives, needs),
    who = waits.length === 1 ? `${waits[0]!.name}, ${booked(all)}, due ${dayOf(waits[0]!.dueAt)}` : `${waits.length} bills, ${booked(all)}`;
  if (isZero(needs)) return null;
  return cmp(rest, '0') < 0 ? `${cash(noLess(sub(needs, arrives)))} short for ${who}.` : `${cash(noBetter(rest))} left after ${who}.`;
}
const Said = ({ of }: { of: string }): JSX.Element => <>{useCovered(of)}</>;

/** `children`: what else can be done with this week. Drawn only while a payday waits or is on its way. */
export function ReadyNow({ plan, children }: { plan: PaydayPlan; children?: ReactNode }): JSX.Element | null {
  const plug = usePlug(),
    spend = paydayLimit(plug),
    followed = useFollowed(),
    { move, may } = readyOf(plan),
    going = useUnderWay(move?.moveKey);
  return (
    <>
      <OnItsWay of={followed} />
      {spend && plug.money && move && may && !going ? (
        <Press
          key={move.moveKey}
          plan={plan}
          moveKey={move.moveKey}
          amount={move.amount}
          spend={spend}
          follows={followed?.map((m) => m.id) ?? []}
        >
          {children}
        </Press>
      ) : null}
    </>
  );
}
/**
 * This week before its day, for whoever has just chosen one: nobody has to wait for Friday with what they made already.
 * This press only prepares it. What leaves trading is the press of `ReadyNow`, as on every other week.
 */
export function ThisWeek({ amount, off, press }: { amount: Dec; off: boolean; press: () => void }): JSX.Element | null {
  const plug = usePlug(),
    trading = useLive(plug.spend?.trading ?? NOT_YET),
    fee = useWalletFee(),
    out = payable(amount, trading, 'wallet'),
    arrives = out === null || fee === null ? null : noBetter(sub(out, fee));
  const none = isZero(amount) || (arrives !== null && cmp(arrives, '0') <= 0);
  if (!none && arrives === null) return null;
  return (
    <div className="pd-check pd-ready pd-now">
      {none ? (
        <p>No new wins to pay out this week yet.</p>
      ) : (
        <>
          <p>From your net wins, after the {booked(fee!)} fee.</p>
          <div className="pd-do">
            <button type="button" className="press pd-long" disabled={off} onClick={press}>
              Pay yourself <Said of={cash(arrives!)} /> for this week now
            </button>
          </div>
        </>
      )}
    </div>
  );
}
function Press({
  plan,
  moveKey,
  amount,
  spend,
  follows,
  children,
}: {
  plan: PaydayPlan;
  moveKey: string;
  amount: Dec;
  spend: NonNullable<ReturnType<typeof paydayLimit>>;
  /** The moves that have a line of their own already. */
  follows: readonly string[];
  children?: ReactNode;
}): JSX.Element | null {
  const plug = usePlug(),
    trading = useLive(spend.trading),
    can = useLive(plug.spend?.now ?? NOT_YET),
    halted = useKnown(plug.person?.standing)?.is === 'frozen',
    fee = useWalletFee(),
    [review, show] = useState<MoneyReviewed | null>(null),
    [words, tell] = useState(''),
    [busy, wait] = useState(false),
    [sent, done] = useState<string | null>(null),
    active = useRef(false);
  const most = trading.is === 'known' ? (trading.value?.most ?? null) : null,
    out = most === null ? null : cmp(amount, most) <= 0 ? amount : most,
    arrives = fee === null ? null : sub(out ?? amount, fee),
    goes = !halted && out !== null && arrives !== null && cmp(arrives, '0') > 0,
    all = fee === null ? amount : sub(amount, fee),
    stays = goes && cmp(out, amount) < 0 ? sub(amount, out) : null;
  async function press(): Promise<void> {
    if (active.current || sent || !goes) return;
    active.current = true;
    wait(true);
    try {
      if (!spend.mayLeave(out)) {
        show(null);
        tell('This much can’t safely leave trading right now. Check your open trades.');
        return;
      }
      const now =
        review ?? (await plug.money!.review({ do: 'move', from: 'trading', to: 'wallet', asset: 'USDC', amount: out, payday: moveKey }));
      if ('refused' in now) return tell(now.words);
      // The button named what arrives. Anything else is read first, and asks for a press of its own.
      if (!review && (now.must.length > 0 || now.preview.arrives === null || cmp(now.preview.arrives, arrives) !== 0)) {
        show(now);
        tell(now.must.length ? 'Check the earlier move in Money before trying again.' : now.words);
        return;
      }
      if (now.must.length) return tell('Check the earlier move in Money before trying again.');
      show(null);
      const result = await plug.money!.send(now);
      done(result.result === 'refused' ? null : result.move);
      tell(result.result === 'accepted' ? 'Sent. Whether it is in your wallet yet can’t be read right now.' : result.words);
    } catch {
      tell('The move couldn’t be confirmed. Check Money before trying again.');
    } finally {
      wait(false);
      active.current = false;
    }
  }
  const said = useCovered(words);
  if (sent && follows.includes(sent)) return null;
  const bills = goes ? afterBills(arrives, 'value' in can ? (can.value?.now ?? null) : null, plan.bills) : null;
  return (
    <div className="pd-check pd-ready pd-now">
      <b>
        Your <Said of={cash(noBetter(stays === null ? all : arrives!))} /> is ready
      </b>
      {halted ? (
        <p>Your account is frozen, so nothing leaves trading. It waits here until you unfreeze it.</p>
      ) : goes ? (
        <>
          <p>
            From your net wins, after the {booked(fee!)} fee.
            {bills ? (
              <>
                {' '}
                <Said of={bills} />
              </>
            ) : null}
          </p>
          {stays ? (
            <p>
              <Said of={`${cash(noLess(stays))} stays in trading behind your open trades. Moving the rest closes this week.`} />
            </p>
          ) : null}
        </>
      ) : (
        <p>{(trading.is === 'known' && trading.value?.words) || 'It can’t leave trading right now. It waits here until it can.'}</p>
      )}
      {said ? <p role="status">{said}</p> : null}
      {sent ? null : (
        <div className="pd-do">
          {review ? (
            <button type="button" className="press quiet" disabled={busy} onClick={() => (show(null), tell(''))}>
              Back
            </button>
          ) : (
            children
          )}
          {goes && !review?.must.length ? (
            <button type="button" className="press" disabled={busy} onClick={() => void press()}>
              {busy ? (
                'Moving…'
              ) : review ? (
                'Move to wallet'
              ) : (
                <>
                  Move <Said of={cash(noBetter(arrives))} /> to wallet
                </>
              )}
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}
