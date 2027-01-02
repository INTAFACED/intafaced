/** One bill that waits for its day, as the word about it opens it: what leaves, to whom and from when, and one press that stops it. */
import { useCallback, useState, type JSX } from 'react';
import { billGoes } from '../../../base/bill-due.ts';
import { billSays, type BillLike } from '../../../base/bill-goes.ts';
import { useFrozen } from '../../../base/frozen.ts';
import { NOT_YET } from '../../../base/known.ts';
import { useLive } from '../../../base/use-live.ts';
import type { Page } from '../../columns/trail.ts';
import type { PayPart } from '../../../plug/rooms/pay.ts';
import type { PaydayReply } from '../../../plug/payday.ts';
import { cash } from '../../columns/figure.ts';
import { usePlug } from '../../columns/kit.tsx';
import { PayWaited } from './waited.tsx';
import { receiptLine } from './received-invoice.ts';
import { fromMinor, Letter, Sum, useAsked, useOne } from '../family.tsx';

/** What the bank said to a bill that it keeps itself. Null: it is stopped. */
function noStop(said: PaydayReply): string | null {
  if (said === true || said === 'releasing' || said === 'frozen') return null;
  if (said === 'locked') return 'The bank’s security lock is on. This bill hasn’t been cancelled. Try again when the lock lifts.';
  if (typeof said === 'object' && 'paid' in said) return 'It has left already, so it can’t be cancelled any more.';
  return 'The bank didn’t confirm. Press again in a moment.';
}
const OPEN: ReadonlySet<BillLike['stage']> = new Set(['waiting', 'reserved', 'checking']);

export function StopBill({
  engine,
  id,
  back,
  bring,
}: {
  engine: PayPart;
  id: string;
  back: () => void;
  bring?: (page: Page) => void;
}): JSX.Element {
  const plug = usePlug(),
    { bank } = engine,
    plan = useLive(plug.payPlan ?? NOT_YET),
    frozen = useFrozen(plug),
    act = useOne(),
    [pressed, press] = useState<'cancelled' | 'held' | null>(null),
    desk = useAsked(
      useCallback(async () => {
        const home = bank ? await bank.home() : null;
        // A bank that can't be read says nothing about which bills there are.
        if (bank && !home) throw new Error('The bank can’t be read.');
        return home;
      }, [bank]),
      8_000,
    ),
    bill = 'value' in plan ? plan.value.bills?.find((one) => one.id === id) : undefined,
    // One that waited its day and is being paid since has its payment in its place.
    order = desk.is?.orders.find((one) => one.id === id) ?? desk.is?.orders.find((one) => one.waited === id),
    is: BillLike | undefined = order ?? bill,
    payee = desk.is?.payees.find((one) => one.id === order?.payee),
    unread = desk.lost !== null || !!desk.is?.unavailable || plan.is === 'unknown',
    reading = desk.is === undefined || plan.is === 'loading',
    stop = (): void =>
      void act.run('stop', async () => {
        let held = false;
        if (order && bank) await bank.cancel(order.waited ?? order.plan);
        else if (bill && !bill.bankRouted && plug.editPayday) {
          const { name, amount, dueAt } = bill,
            said = await plug.editPayday({ kind: 'bill', action: 'cancel', id, name, amount, dueAt }),
            no = noStop(said);
          if (no) throw new Error(no);
          held = said === 'frozen';
        } else throw new Error('The bank can’t be reached. Press again in a moment.');
        press(held ? 'held' : 'cancelled');
        await desk.again();
      });
  const top = (words: string, press: string): JSX.Element => (
    <header>
      <Letter of={words} />
      <h2>{words}</h2>
      <button type="button" className="m-copy" onClick={back}>
        {press}
      </button>
    </header>
  );
  if (!is)
    return (
      <div className="py-bill">
        {top('Bill', 'Back')}
        <p className="py-state" role="status">
          {unread ? 'This bill can’t be read right now.' : reading ? 'Reading' : 'This bill isn’t on your list any more.'}
        </p>
      </div>
    );
  const name = bill?.name ?? order?.billLabel ?? payee?.name ?? 'Bill',
    amount = order ? fromMinor(order.debit) : bill!.amount,
    /** Once the bank took the press it is being cancelled, also where the list hasn't read that yet. */
    now: BillLike = pressed && OPEN.has(is.stage) ? { ...is, stage: 'cancelling', wait: undefined, releaseFrozen: pressed === 'held' } : is,
    gone = now.stage === 'cancelled' || now.stage === 'cancelling',
    goes = billGoes(now, Date.now(), frozen),
    may = !gone && OPEN.has(is.stage),
    monthly = !!order?.monthly && !order.monthly.stopped;
  return (
    <div className="py-bill">
      {top(name, may ? 'Keep it' : 'Done')}
      <Sum>{cash(amount)}</Sum>
      {payee ? (
        <p className="rk-note">
          {payee.name} · •••• {payee.tail}
        </p>
      ) : null}
      <p className="py-state" role="status">
        {is.stage === 'cancelled'
          ? 'Cancelled. Nothing leaves.'
          : order?.fromWallet
            ? receiptLine(order, frozen)
            : goes.is === 'over' || goes.is === 'sent'
              ? 'It has left already, so it can’t be cancelled any more.'
              : billSays(now, Date.now(), frozen)}
      </p>
      {pressed === null && bank && desk.is && order ? (
        <PayWaited bank={bank} order={order} home={desk.is} paid={desk.again} bring={bring} />
      ) : null}
      {may && monthly ? <p className="rk-note">It comes every month. This ends all of them.</p> : null}
      {may ? (
        <button type="button" className="press" disabled={!!act.busy} onClick={stop}>
          {act.busy ? 'One moment' : monthly ? 'Stop monthly bill' : 'Cancel bill'}
        </button>
      ) : null}
      {act.bad ? <p role="alert">{act.bad}</p> : null}
    </div>
  );
}
