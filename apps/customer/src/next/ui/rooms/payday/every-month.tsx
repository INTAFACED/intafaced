/** What can be done with a bill that comes every month: leave out one, or end it. Both work while the account is frozen, and neither moves money out. */
import { useState, type JSX } from 'react';
import { billGoes } from '../../../base/bill-goes.ts';
import type { BankOrder, BankPart } from '../../../plug/rooms/bank.ts';
import { useOne } from '../family.tsx';
import { countedIn, monthDay } from './monthly.ts';

/** Not on its way yet, so it can still be left out. */
const canLeaveOut = ({ stage }: BankOrder): boolean => stage === 'waiting' || stage === 'reserved';
export function EveryMonth({
  order,
  bank,
  name,
  frozen,
  orders,
  refresh,
}: {
  order: BankOrder;
  bank: BankPart;
  name: string;
  frozen: boolean;
  /** Of the months on the list only the one to come says how it goes on, and has the ways to change that. */
  orders: readonly BankOrder[];
  refresh: () => Promise<void>;
}): JSX.Element | null {
  const [sure, ask] = useState<'skip' | 'stop' | null>(null),
    act = useOne(),
    { monthly } = order;
  if (!monthly) return null;
  const { nextMs, stopped, timeZone } = monthly,
    out = canLeaveOut(order);
  if (orders.some((o) => o.plan === order.plan && Number(o.dueMs) > Number(order.dueMs))) return null;
  if (stopped) {
    // Next month may already be cancelled while this month's transfer is still at the bank.
    const inFlight = (o: BankOrder) => {
      const { is } = billGoes(o);
      return is === 'going' || is === 'sent';
    };
    const pending = inFlight(order) || orders.some((o) => o.plan === order.plan && inFlight(o));
    return <p>Every month, stopped. {pending ? 'No future months will leave.' : 'Nothing more leaves.'}</p>;
  }
  const when = monthDay(order.dueMs, timeZone),
    town = countedIn(order.dueMs, timeZone),
    next = nextMs === null ? null : monthDay(nextMs, timeZone),
    back =
      order.stage !== 'reserved'
        ? ''
        : ` We’ll put the money back in Spending once ${frozen ? 'your account is open and ' : ''}the cancellation is confirmed.`,
    go = (): void =>
      void act.run(sure!, async () => {
        try {
          const left = await (sure === 'skip' ? bank.skipMonth!(order.plan, order.id) : bank.cancel(order.plan));
          const still = left.some((o) => canLeaveOut(o) && (sure === 'skip' ? o.id === order.id : o.plan === order.plan));
          if (still) throw new Error('It isn’t ' + (sure === 'skip' ? 'skipped' : 'stopped') + ' yet. Try again in a moment.');
          ask(null);
        } finally {
          await refresh();
        }
      });
  return (
    <>
      <p>
        Every month.{' '}
        {order.stage === 'cancelled'
          ? `${order.expired ? 'This month didn’t go out.' : 'This month was skipped.'}${next ? ` The next one is for ${next}.` : ''}`
          : next
            ? `This one is for ${when}, the one after for ${next}.`
            : ''}
        {town ? ` The days are those in ${town}.` : ''}
      </p>
      {sure ? (
        <div className="pd-check">
          <p>
            {sure === 'skip'
              ? `Leave out ${name} on ${when}?${back}${next ? ` The one for ${next} still comes.` : ''}`
              : `Stop ${name} for every month from now on?${out ? back : ''} What has left already isn’t taken back.`}
          </p>
          <div className="pd-do">
            <button type="button" className="press quiet" disabled={!!act.busy} onClick={() => ask(null)}>
              Keep it
            </button>
            <button type="button" className="press" disabled={!!act.busy} onClick={go}>
              {act.busy ? 'One moment' : sure === 'skip' ? 'Skip ' + when : 'Stop it'}
            </button>
          </div>
        </div>
      ) : (
        <div className="pd-does">
          {out && bank.skipMonth ? (
            <button type="button" className="press quiet" onClick={() => ask('skip')}>
              Skip this month
            </button>
          ) : null}
          <button type="button" className="press quiet" onClick={() => ask('stop')}>
            Stop monthly bill
          </button>
        </div>
      )}
      {act.bad ? <p role="alert">{act.bad}</p> : null}
    </>
  );
}
