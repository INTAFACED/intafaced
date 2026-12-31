import { useCallback, useState, type JSX } from 'react';
import { shownZone, dayDate, dayIn, clockTime } from '../../../../shared/time.ts';
import { cmp } from '../../../base/dec.ts';
import type { BankHome, BankOrder, BankPart } from '../../../plug/rooms/bank.ts';
import type { PayPart } from '../../../plug/rooms/pay.ts';
import { usePlug } from '../../columns/kit.tsx';
import { Hold } from '../../glass/hold.tsx';
import { useAsked, useOne } from '../family.tsx';
import { readInvoice, receiptLine, recentPayment } from '../pay/received-invoice.ts';
import { billStillFits, fromPast, namedReview, pastAccounts, prepareBill, type BillSeed } from './named-bill.ts';

export const billTime = (n: number) => dayDate(n) + ', ' + clockTime(n);
type Desk = { bank: BankPart; home: BankHome };
export function useBankDesk() {
  const more = usePlug().more;
  return useAsked(
    useCallback(async () => {
      if (!more) return null;
      const engine = (await more.part('pay')) as PayPart;
      const home = await engine.bank.home();
      if (!home) throw new Error('Checking the bank.');
      return home.directory.length && home.invoices ? { bank: engine.bank, home } : null;
    }, [more]),
    15000,
  );
}
type Review = Awaited<ReturnType<typeof prepareBill>>;
export function BankLine({ order, desk, refresh }: { order: BankOrder; desk: Desk; refresh: () => Promise<void> }) {
  const recipient = desk.home.payees.find((p) => p.id === order.payee);
  const [ask, review] = useState(false),
    act = useOne();
  return (
    <div>
      <p>
        {recipient?.name ?? 'Checking recipient'} · •••• {recipient?.tail} {order.reference ? ' · ' + order.reference : ''}
      </p>
      <p>
        {receiptLine(order)}
        {order.leavesMs ? ' New recipient. Leaves ' + billTime(Number(order.leavesMs)) + '.' : ''}
      </p>
      {order.leftMs || order.arrivedMs ? (
        <p>
          {[order.leftMs && 'Sent ' + billTime(Number(order.leftMs)), order.arrivedMs && 'arrived ' + billTime(Number(order.arrivedMs))]
            .filter(Boolean)
            .join(' · ')}
        </p>
      ) : null}
      <details>
        <summary>Details</summary>Transfer {order.id}
      </details>
      {order.cadence === 'once' && (order.stage === 'waiting' || order.stage === 'reserved') ? (
        ask ? (
          <div className="pd-check">
            <p>Cancel this bill to {recipient?.name}?</p>
            <div className="pd-do">
              <button type="button" className="press quiet" disabled={!!act.busy} onClick={() => review(false)}>
                Keep bill
              </button>
              <button
                type="button"
                className="press"
                disabled={!!act.busy}
                onClick={() =>
                  void act.run('cancel', async () => {
                    try {
                      await desk.bank.cancel(order.plan);
                      review(false);
                    } finally {
                      await refresh();
                    }
                  })
                }
              >
                Confirm cancellation
              </button>
            </div>
          </div>
        ) : (
          <button type="button" className="press quiet" onClick={() => review(true)}>
            Cancel bill
          </button>
        )
      ) : null}
      {act.bad ? <p role="alert">{act.bad}</p> : null}
    </div>
  );
}
export function BillAccount({
  desk,
  seed,
  listed,
  blocked,
  refresh,
}: {
  desk: Desk;
  seed: BillSeed;
  listed: readonly { id: string }[];
  blocked: boolean;
  refresh: () => Promise<void>;
}): JSX.Element {
  const { bank, home } = desk;
  const midnight = seed.day + 'T00:00:00Z';
  const [label, name] = useState(seed.label),
    [source, paste] = useState(''),
    [time, clock] = useState(() => (seed.day ? clockTime(midnight, shownZone(), { bare: true }) : '00:00'));
  const [fields, edit] = useState(() => ({
    ...readInvoice(''),
    due: seed.day ? dayIn(midnight) : '',
    amount: seed.amount ? 'USD ' + seed.amount : '',
  }));
  const [saved, pick] = useState<string | null>(null),
    [checked, review] = useState<Review | null>(null),
    [confirmed, consent] = useState(false);
  const [pending, keep] = useState<Review | null>(null),
    [receipt, show] = useState<BankOrder | null>(null),
    act = useOne();
  const disabled = blocked || !!act.busy;
  const reading = namedReview(home, label, fields, time, !!source.trim(), Date.now(), shownZone());
  const [repeat, allowRepeat] = useState('');
  const similar = checked ? recentPayment(home.orders, checked.plan, checked.due) : undefined;
  const repeatKey = checked && similar ? checked.plan.id + '/' + similar.id : '';
  const needsRepeat = !!similar && repeat !== repeatKey;
  const past = pastAccounts(home);
  const current = pending ? (home.orders.find((o) => o.id === pending.plan.id) ?? receipt) : null;
  const send = (job: Review) =>
    void act.run('schedule', async () => {
      if (disabled || (!pending && needsRepeat) || (job.changed && !confirmed)) return;
      if (!pending && similar) job = { ...job, plan: { ...job.plan, previousPayment: similar.id } };
      if (!pending && !(await billStillFits(bank, job))) {
        review(null);
        consent(false);
        throw new Error('The bank’s timing, price or remaining limit changed. Review this bill again.');
      }
      keep(job);
      try {
        const result = await bank.schedule(job.plan);
        if (
          result.id !== job.plan.id ||
          result.payee !== job.plan.payee ||
          result.debit !== job.plan.debit ||
          result.billLabel !== job.plan.billLabel
        )
          throw new Error('Check this payment with the bank.');
        show(result);
      } catch (error) {
        if (error instanceof Error && error.name === 'BankRefusal') {
          keep(null);
          review(null);
          consent(false);
        }
        throw error;
      } finally {
        await refresh();
      }
    });
  if (current)
    return (
      <div className="pd-check">
        {listed.some((b) => b.id === current.id) ? (
          <p role="status">Done. It stands with your bills above.</p>
        ) : (
          <>
            <strong>
              {current.billLabel} · ${pending?.debit}
            </strong>
            <BankLine order={current} desk={desk} refresh={refresh} />
          </>
        )}
        <button
          type="button"
          className="press quiet"
          onClick={() => {
            keep(null);
            show(null);
            review(null);
            name('');
            edit(readInvoice(''));
            paste('');
            pick(null);
            clock('00:00');
            consent(false);
            act.hush();
          }}
        >
          Another bill
        </button>
      </div>
    );
  if (pending)
    return (
      <div className="pd-check">
        <p role="status">Checking the original bill. No second payment will be made.</p>
        {act.bad ? <p role="alert">{act.bad}</p> : null}
        <button type="button" className="press quiet" disabled={disabled} onClick={() => send(pending)}>
          Check the same bill again
        </button>
      </div>
    );
  if (checked)
    return (
      <div className="pd-check">
        <strong>
          {checked.plan.billLabel} · ${checked.debit} from Spending
        </strong>
        <p>
          {checked.destination.name} · {checked.destination.bank} {checked.destination.account}
        </p>
        <p>
          They get {fields.amount}. Due {billTime(checked.due)}.
        </p>
        {checked.plan.reference ? <p>Invoice {checked.plan.reference}</p> : null}
        {checked.changed ? (
          <label role="alert">
            The bank account changed. Check directly with the supplier.
            <input type="checkbox" checked={confirmed} onChange={(e) => consent(e.target.checked)} /> I confirmed the new account.
          </label>
        ) : null}
        <p>
          {checked.leaves > checked.due ? 'New recipient. Leaves no earlier than ' : 'Leaves '}
          {billTime(checked.leaves)}. Cancel before it leaves.
        </p>
        <p>
          {checked.room.soon ? 'Daily spending limit · $1,000 shared with cards and transfers' : 'Daily limit for later bills · $5,000'}. $
          {checked.room.left} left before this bill.
        </p>
        {cmp(checked.debit, checked.room.left) > 0 ? (
          <p>Only ${checked.room.left} can be set aside now. This bill will wait for room.</p>
        ) : null}
        <button
          type="button"
          className="press quiet"
          disabled={disabled}
          onClick={() => {
            review(null);
            consent(false);
            act.hush();
          }}
        >
          Change bill
        </button>
        {similar ? (
          <label role="alert">
            <input type="checkbox" checked={!needsRepeat} onChange={(e) => allowRepeat(e.target.checked ? repeatKey : '')} />
            You already arranged ${checked.debit} for {checked.destination.name} at {billTime(Number(similar.dueMs))}. Set aside another?
          </label>
        ) : null}
        <Hold thumb off={disabled || needsRepeat || (checked.changed && !confirmed)} go={() => send(checked)}>
          Hold to set aside
        </Hold>
        {act.bad ? <p role="alert">{act.bad}</p> : null}
      </div>
    );
  return (
    <div className="pd-grid">
      <label>
        Bill name
        <input value={label} maxLength={60} disabled={disabled} onChange={(e) => name(e.target.value)} />
      </label>
      <label className="wide">
        Invoice text, if you have one
        <textarea
          value={source}
          maxLength={131072}
          spellCheck={false}
          disabled={disabled}
          onChange={(e) => {
            paste(e.target.value);
            edit(readInvoice(e.target.value));
            pick(null);
            act.hush();
          }}
        />
      </label>
      {past.length ? (
        <label>
          Paid before
          <select
            value={saved ?? ''}
            disabled={disabled || !!source.trim()}
            onChange={(e) => {
              const old = past.find((p) => p.id === e.target.value);
              const to = old && fromPast(home, old);
              pick(to ? old!.id : null);
              edit({ ...fields, name: to?.name ?? '', account: to?.account ?? '', bank: to?.bank ?? '' });
            }}
          >
            <option value="">Enter an account</option>
            {past.map((p) => (
              <option key={p.id} value={p.id} disabled={!fromPast(home, p)}>
                {p.name} · •••• {p.tail}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {(
        [
          ['name', 'Recipient name'],
          ['account', 'Account or IBAN'],
          ['bank', 'Bank code'],
          ['amount', 'Amount with currency'],
          ['due', 'Due date'],
          ['reference', 'Invoice reference'],
        ] as const
      ).map(([field, title]) =>
        field === 'reference' && !source.trim() ? null : (
          <label key={field}>
            {title}
            <input
              autoComplete="off"
              type={field === 'due' ? 'date' : 'text'}
              disabled={disabled}
              value={fields[field]}
              onChange={(e) => {
                if (['name', 'account', 'bank'].includes(field)) pick(null);
                edit({ ...fields, [field]: e.target.value });
                act.hush();
              }}
            />
          </label>
        ),
      )}
      <label>
        Due time ({shownZone() === 'device' ? 'local' : shownZone()})
        <input type="time" disabled={disabled} value={time} onChange={(e) => clock(e.target.value)} />
      </label>
      {reading.problem ? <p className="wide">{reading.problem}</p> : null}
      {act.bad ? (
        <p className="wide" role="alert">
          {act.bad}
        </p>
      ) : null}
      <button
        type="button"
        className="press"
        disabled={disabled || !!reading.problem}
        onClick={() =>
          void act.run('check', async () => {
            review(await prepareBill(bank, reading, label, saved));
            consent(false);
          })
        }
      >
        Review bill
      </button>
    </div>
  );
}
