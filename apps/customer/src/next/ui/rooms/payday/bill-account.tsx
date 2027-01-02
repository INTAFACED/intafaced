import { useCallback, useImperativeHandle, useState, type JSX, type Ref } from 'react';
import { shownZone, dayDate, dayIn, clockTime } from '../../../../shared/time.ts';
import { billTime } from '../../../base/bill-goes.ts';
import { cmp } from '../../../base/dec.ts';
import type { BankHome, BankOrder, BankPart } from '../../../plug/rooms/bank.ts';
import type { PayPart } from '../../../plug/rooms/pay.ts';
import { usePlug } from '../../columns/kit.tsx';
import { cash } from '../../columns/figure.ts';
import { Hold } from '../../glass/hold.tsx';
import { fromMinor, useAsked, useOne } from '../family.tsx';
import { datesOf, readInvoice, receiptLine, recentPayment } from '../pay/received-invoice.ts';
import { againOf, billStillFits, fromPast, namedReview, pastAccounts, prepareBill, type BillAgain, type BillSeed } from './named-bill.ts';
import { EveryMonth } from './every-month.tsx';
import { onThe } from './monthly.ts';
import { PaidBefore } from './paid-before.tsx';

/** `open`: the bank takes new bills. What it has already can be changed while it doesn't. */
type Desk = { bank: BankPart; home: BankHome; open: boolean };
export function useBankDesk() {
  const more = usePlug().more;
  return useAsked(
    useCallback(async () => {
      if (!more) return null;
      const engine = (await more.part('pay')) as PayPart;
      const home = await engine.bank.home();
      if (!home) throw new Error('Checking the bank.');
      // A bill with a day to come goes from Spending, so not where there is none.
      const open = home.directory.length > 0 && !!home.invoices && !home.onlyWallet;
      return home.unavailable || open || home.onlyWallet || home.orders.length ? { bank: engine.bank, home, open } : null;
    }, [more]),
    15000,
  );
}
type Review = Awaited<ReturnType<typeof prepareBill>>;
export function BankLine({
  order,
  desk,
  refresh,
  again,
  frozen = false,
}: {
  order: BankOrder;
  desk: Desk;
  refresh: () => Promise<void>;
  frozen?: boolean;
  /** Fills the form below with the same bill. It sets nothing aside. */
  again?: { label: string; fill(bill: BillAgain): void } | undefined;
}) {
  const recipient = desk.home.payees.find((p) => p.id === order.payee),
    // A shop paid at its till is never among the saved accounts: the bank names it on the payment, without an account number.
    to = recipient?.name ?? order.shop,
    // A bill set aside this moment stands here before the bank's list has it. Any other one without a name was read, and had none.
    unread = desk.home.orders.some((o) => o.id === order.id) ? 'Recipient details unavailable' : 'Checking recipient',
    // The day beside the line is the invoice's own already.
    dates = datesOf(order.invoiceDueDay === dayIn(Number(order.dueMs), shownZone()) ? { ...order, invoiceDueDay: undefined } : order),
    // It fills in the form that sets a bill aside, and there is none where only the wallet pays.
    next = !desk.home.unavailable && !desk.home.onlyWallet && again && againOf(order, again.label, Date.now(), shownZone());
  const [ask, review] = useState(false),
    act = useOne();
  return (
    <div>
      <p>{[to ?? unread, recipient && '•••• ' + recipient.tail, order.reference].filter(Boolean).join(' · ')}</p>
      <p>{receiptLine(order, frozen)}</p>
      {dates ? <p>{dates}</p> : null}
      <details>
        <summary>Details</summary>Transfer {order.id}
      </details>
      {order.cadence === 'once' && (order.stage === 'waiting' || order.stage === 'reserved') ? (
        ask ? (
          <div className="pd-check">
            <p>Cancel this bill{to ? ' to ' + to : ''}?</p>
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
      <EveryMonth
        order={order}
        bank={desk.bank}
        name={order.billLabel ?? 'this bill'}
        frozen={frozen}
        orders={desk.home.orders}
        refresh={refresh}
      />
      {next ? (
        <button type="button" className="press quiet" onClick={() => again.fill(next)}>
          Same again for {dayDate(next.day + 'T12:00:00Z', 'UTC')}
        </button>
      ) : null}
      {act.bad ? <p role="alert">{act.bad}</p> : null}
    </div>
  );
}
/** What the list above may do with the form: ask whether it still waits for the bank about a bill, and fill it in. */
export interface BillForm {
  held(): boolean;
  fill(bill: BillAgain): void;
}
export function BillAccount({
  desk,
  seed,
  listed,
  blocked,
  refresh,
  form,
}: {
  form?: Ref<BillForm> | undefined;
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
    [time, clock] = useState(() => (seed.day ? clockTime(midnight, shownZone(), { bare: true }) : '09:00'));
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
  const [often, repeatIt] = useState(false),
    // An invoice is for one time.
    canRepeat = !!home.monthlyBills && !source.trim(),
    monthly = canRepeat && often;
  const disabled = blocked || !!act.busy;
  const reading = namedReview(home, label, fields, time, !!source.trim(), Date.now(), shownZone(), monthly);
  const [repeat, allowRepeat] = useState('');
  const similar = checked ? recentPayment(home.orders, checked.plan, checked.due) : undefined;
  const repeatKey = checked && similar ? checked.plan.id + '/' + similar.id : '';
  const needsRepeat = !!similar && repeat !== repeatKey;
  const past = pastAccounts(home);
  const current = pending ? (home.orders.find((o) => o.id === pending.plan.id) ?? receipt) : null;
  // A bill the bank hasn't answered for keeps its own number. Whoever empties the form then could set it aside a second time.
  const held = !!act.busy || (!!pending && !current);
  useImperativeHandle(form, () => ({
    held: () => held,
    fill(bill) {
      if (held) return;
      const old = past.find((p) => p.id === bill.payee),
        to = old && fromPast(home, old);
      keep(null);
      show(null);
      review(null);
      consent(false);
      allowRepeat('');
      paste('');
      name(bill.label);
      pick(to ? old.id : null);
      edit({
        ...readInvoice(''),
        name: to?.name ?? old?.name ?? '',
        account: to?.account ?? '',
        bank: to?.bank ?? '',
        amount: bill.amount,
        due: bill.day,
      });
      clock(bill.time);
      repeatIt(false);
      act.hush();
    },
  }));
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
          result.billLabel !== job.plan.billLabel ||
          (job.plan.nextMs !== undefined && result.monthly?.nextMs !== job.plan.nextMs)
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
              {current.billLabel} · {cash(pending?.debit)} · {billTime(Number(current.dueMs))}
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
            clock('09:00');
            repeatIt(false);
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
          {checked.plan.billLabel} · {cash(checked.debit)} {checked.plan.nextMs ? 'every month ' : ''}from Spending
        </strong>
        <dl className="pd-terms">
          <dt>To</dt>
          <dd>
            {checked.destination.name}
            <small>{[checked.destination.bank, checked.destination.account].filter(Boolean).join(' · ')}</small>
          </dd>
          {checked.plan.nextMs ? null : (
            <>
              <dt>They get</dt>
              <dd>{fields.amount}</dd>
            </>
          )}
          {checked.plan.reference ? (
            <>
              <dt>Invoice</dt>
              <dd>{checked.plan.reference}</dd>
            </>
          ) : null}
          {checked.plan.nextMs ? null : (
            <>
              <dt>{checked.leaves > checked.due ? 'Due' : 'Leaves'}</dt>
              <dd>{billTime(checked.due)}</dd>
            </>
          )}
        </dl>
        {checked.plan.nextMs ? (
          <>
            <dl className="pd-months">
              {[checked.plan.firstMs, checked.plan.nextMs].map((ms, i) => (
                <div key={ms}>
                  <dt>{i ? 'Then' : 'First'}</dt>
                  <dd>{billTime(Number(ms))}</dd>
                  <dd>{cash(checked.debit)}</dd>
                </div>
              ))}
            </dl>
            <p>
              {onThe(Number(fields.due.slice(8)))}, until you stop it. You can skip a month.{' '}
              {checked.preview.missing
                ? `Spending is ${cash(fromMinor(checked.preview.missing))} short. The first bill waits for the full amount.`
                : cmp(checked.debit, checked.room.left) > 0
                  ? 'The first bill waits for room in your daily limit.'
                  : 'The first bill is set aside now.'}{' '}
              Each later bill can be set aside once the previous one was due.
            </p>
          </>
        ) : null}
        {checked.changed ? (
          <label role="alert">
            The bank account changed. Check directly with the supplier.
            <input type="checkbox" checked={confirmed} onChange={(e) => consent(e.target.checked)} /> I confirmed the new account.
          </label>
        ) : null}
        <p>
          {checked.leaves > checked.due
            ? `New recipient or larger amount. ${checked.plan.nextMs ? 'The first one can leave' : 'It can leave'} from about ${billTime(checked.leaves)}. `
            : ''}
          You can cancel until it leaves.
        </p>
        <p>
          {checked.room.soon ? 'Limit for a day: $1,000, shared with cards and transfers' : 'Limit for a day: $5,000 for bills'}.{' '}
          {cash(checked.room.left)} left before this one.
        </p>
        {cmp(checked.debit, checked.room.left) > 0 ? (
          <p>Only {cash(checked.room.left)} can be set aside now. This bill will wait for room.</p>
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
          {checked.plan.nextMs ? 'Hold to pay it every month' : 'Hold to set aside'}
        </Hold>
        {act.bad ? <p role="alert">{act.bad}</p> : null}
      </div>
    );
  return (
    <div className="pd-grid">
      <PaidBefore
        of={past.map((p) => ({ id: p.id, name: p.name, tail: p.tail, sure: !!fromPast(home, p) }))}
        on={saved}
        off={disabled || !!source.trim()}
        pick={(id) => {
          const old = past.find((p) => p.id === id),
            to = old && fromPast(home, old);
          pick(to ? old!.id : null);
          edit({ ...fields, name: to?.name ?? '', account: to?.account ?? '', bank: to?.bank ?? '' });
          act.hush();
        }}
      />
      <label className="wide">
        Have an invoice? Paste its text
        <textarea
          rows={1}
          placeholder="The rest is filled in from it"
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
      <label>
        Bill name
        <input placeholder="Rent" value={label} maxLength={60} disabled={disabled} onChange={(e) => name(e.target.value)} />
      </label>
      {(
        [
          ['name', 'Recipient name', 'As on the invoice'],
          ['account', 'Account or IBAN'],
          ['bank', 'Bank code', 'If there is one'],
          ['amount', 'Amount with currency', 'USD, then the sum'],
          ['due', 'Due date'],
          ['reference', 'Invoice reference'],
        ] as const
      ).map(([field, title, idea]) =>
        field === 'reference' && !source.trim() ? null : (
          <label key={field}>
            {title}
            <input
              autoComplete="off"
              placeholder={idea}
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
      {canRepeat ? (
        <div className="pd-basis" role="group" aria-label="How often">
          <button type="button" disabled={disabled} aria-pressed={!often} onClick={() => repeatIt(false)}>
            Once
          </button>
          <button
            type="button"
            disabled={disabled}
            aria-pressed={often}
            onClick={() => {
              repeatIt(true);
              // Just after midnight a clock change could make it the day before.
              if (time === '00:00') clock('09:00');
            }}
          >
            Every month
          </button>
        </div>
      ) : null}
      {monthly && /^\d{4}-\d{2}-\d{2}$/.test(fields.due) ? (
        <p className="wide">{onThe(Number(fields.due.slice(8)))}, until you stop it.</p>
      ) : null}
      {reading.problem ? <p className="wide pd-hint">{reading.problem}</p> : null}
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
            review(await prepareBill(bank, reading, label, saved, monthly));
            consent(false);
          })
        }
      >
        Review bill
      </button>
    </div>
  );
}
