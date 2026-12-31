import { useCallback, useRef, useState, type JSX } from 'react';
import type { BankHome, BankOrder, BankPlan } from '../../../plug/rooms/bank.ts';
import type { PayPart } from '../../../plug/rooms/pay.ts';
import { Hold } from '../../glass/hold.tsx';
import { Chips, Letter, Sum, fromMinor, useAsked, useOne } from '../family.tsx';
import { checkInvoice, checkoutIn, inspect, keys, readInvoice, receiptLine, type InvoiceFields } from './received-invoice.ts';
import './invoice.css';

const labels: InvoiceFields = {
  name: 'Pay to',
  account: 'Account or IBAN',
  bank: 'Bank code',
  amount: 'Total with currency',
  due: 'Due date',
  reference: 'Reference',
};
const example = 'From: Test Cottage\nAccount: 00000001\nBank: 000000\nTotal: GBP 10.01\nDue: 2027-01-15\nReference: GB-105';
const dateOf = (ms: string) => new Date(Number(ms)).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
type Checked = Awaited<ReturnType<typeof checkInvoice>>;
type Props = { engine: PayPart; id: string; back: () => void };

function Receipt({ order, home }: { order: BankOrder; home: BankHome }) {
  const recipient = home.payees.find((p) => p.id === order.payee);
  return (
    <div className="inv-block" role="status">
      <p className="rk-note">Test bank · {order.reference}</p>
      <Sum>{'$' + fromMinor(order.debit)}</Sum>
      <strong>{receiptLine(order)}</strong>
      {recipient ? (
        <p>
          {recipient.name} · {recipient.country} •••• {recipient.tail}
        </p>
      ) : (
        <p>Recipient details are unavailable.</p>
      )}
      <p>
        {order.currency} {order.currency === 'IDR' ? order.minor : fromMinor(order.minor)} · {dateOf(order.dueMs)}
      </p>
      {order.leavesMs ? <p className="rk-warn">New recipient. The bank will wait until {dateOf(order.leavesMs)} at the earliest.</p> : null}
      <p className="rk-note">Transfer {order.id}</p>
    </div>
  );
}

/** Pay a bill received from elsewhere. The file and the unedited text stay on this device. */
export function Invoice({ engine, id, back }: Props): JSX.Element {
  const bank = engine.bank;
  const [source, setSource] = useState(''),
    [fields, edit] = useState(() => readInvoice(''));
  const [checked, review] = useState<Checked | null>(null),
    [when, choose] = useState<'now' | 'due'>('now');
  const [confirmed, confirm] = useState(false),
    [pending, save] = useState<BankPlan | null>(null),
    [answer, tell] = useState<BankOrder | null>(null);
  const [notice, note] = useState(''),
    serial = useRef(0),
    action = useOne();
  const latest = useAsked(
    useCallback(() => bank.home(), [bank]),
    pending || id !== 'new' ? 8000 : null,
  );
  const home = latest.is;
  const reading = home ? inspect(fields, home) : null;
  const seller = checkoutIn(source, typeof window === 'undefined' ? '' : window.location.origin);
  const receipt = home?.orders.find((o) => o.reference && o.plan === (pending?.id ?? id)) ?? answer;
  const busy = action.busy !== null;
  function paste(text: string) {
    serial.current++;
    note('');
    action.hush();
    setSource(text);
    edit(readInvoice(text));
    review(null);
    confirm(false);
  }
  async function file(f: File | undefined) {
    if (!f) return;
    const mine = ++serial.current;
    if (f.size > 131072 || !/\.(?:txt|md|tsv)$/i.test(f.name)) {
      paste('');
      note('Drop a text invoice up to 128 KB, or paste the text from your PDF or assistant.');
      return;
    }
    try {
      const text = await f.text();
      if (mine === serial.current) paste(text);
    } catch {
      if (mine === serial.current) {
        paste('');
        note('This file couldn’t be read. Paste its text here.');
      }
    }
  }
  const send = () =>
    void action.run('send', async () => {
      if (!checked || pending || !home || !reading || reading.existing || (checked.changed && !confirmed)) return;
      if (when === 'due' && checked.due <= Date.now()) throw new Error('The due day has arrived. Choose Pay now to continue.');
      const plan = { ...checked.terms, firstMs: String(when === 'now' ? Date.now() : checked.due) };
      save(plan);
      try {
        const result = await bank.schedule(plan);
        if (
          result.plan !== plan.id ||
          result.reference !== plan.reference ||
          result.payee !== plan.payee ||
          result.debit !== plan.debit ||
          result.minor !== plan.minor ||
          result.currency !== plan.currency
        )
          throw new Error('Check the bank transfer before trying again.');
        tell(result);
      } finally {
        await latest.again();
      }
    });
  const check = () =>
    void action.run('check', async () => {
      if (!reading) return;
      const result = await checkInvoice(bank, reading);
      review(result);
      choose('now');
      confirm(false);
    });
  const fieldsPanel = (
    <div className="inv-block">
      <strong>What we read</strong>
      {keys.map((k) => (
        <label key={k} className="rk-field">
          <span>{labels[k]}</span>
          <input
            autoComplete="off"
            disabled={busy}
            value={fields[k]}
            placeholder={k === 'bank' ? 'From the bank directory' : k === 'due' ? 'YYYY-MM-DD' : 'Couldn’t read this'}
            onChange={(e) => {
              action.hush();
              edit({ ...fields, [k]: e.target.value });
            }}
          />
        </label>
      ))}
      {reading?.prior && reading.prior.tail !== fields.account.replace(/[ -]/g, '').slice(-4) ? (
        <p className="rk-warn">
          The previous invoice for this name went to •••• {reading.prior.tail}. Check the change directly with the supplier.
        </p>
      ) : null}
      {reading?.existing && home ? (
        <>
          <strong>This reference already has a transfer.</strong>
          <Receipt order={reading.existing} home={home} />
        </>
      ) : (
        <>
          {reading?.problem ? <p className="rk-note">{reading.problem}</p> : null}
          <button type="button" className="press" disabled={busy || !!reading?.problem} onClick={check}>
            {busy ? 'Checking…' : 'Check account with bank'}
          </button>
        </>
      )}
    </div>
  );
  const changed = checked?.changed;
  return (
    <section className="py-invoice" aria-label="Pay invoice">
      <header>
        <button type="button" className="m-copy" onClick={back}>
          Back to Pay
        </button>
        <span>Test money</span>
      </header>
      <h2>{receipt ? 'Invoice receipt' : checked ? 'Check the transfer' : 'Pay an invoice'}</h2>
      {!home ? (
        <p className="rk-note">{home === null || latest.lost ? 'Bank payments are unavailable.' : 'Checking the bank…'}</p>
      ) : receipt ? (
        <Receipt order={receipt} home={home} />
      ) : pending || id !== 'new' ? (
        <div className="inv-block">
          <p>Checking the original transfer. Don’t pay again.</p>
          <button type="button" className="press" disabled={busy} onClick={() => void latest.again()}>
            Check again
          </button>
        </div>
      ) : (
        <div className="inv-pair">
          <div className="inv-block">
            <strong>Original invoice</strong>
            <textarea
              maxLength={131072}
              disabled={busy}
              readOnly={!!checked}
              aria-label="Original invoice"
              placeholder={example}
              value={source}
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => paste(e.target.value)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (checked || busy) return;
                const f = e.dataTransfer.files[0];
                if (f) void file(f);
                else paste(e.dataTransfer.getData('text/plain'));
              }}
            />
            {!checked ? (
              <>
                <p className="rk-note">Paste or drop the invoice text here. It stays on this device.</p>
                <label className="inv-file">
                  Choose text file
                  <input
                    type="file"
                    disabled={busy}
                    accept=".txt,.md,.tsv"
                    onChange={(e) => {
                      void file(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                </label>
                {!source ? (
                  <button type="button" className="m-copy" disabled={busy} onClick={() => paste(example)}>
                    Use a test invoice
                  </button>
                ) : null}
              </>
            ) : null}
            {notice ? (
              <p className="rk-warn" role="alert">
                {notice}
              </p>
            ) : null}
          </div>
          {seller ? (
            <div className="inv-block">
              <p>This bill has a checkout. Check its current amount and seller there.</p>
              <a className="press" href={seller}>
                Open checkout
              </a>
            </div>
          ) : !checked ? (
            source.trim() ? (
              fieldsPanel
            ) : null
          ) : (
            <div className="inv-block">
              <div className="inv-payee">
                <Letter of={checked.destination.name} />
                <strong>{checked.destination.name}</strong>
              </div>
              <p>
                {checked.destination.country} · {checked.destination.bank} {checked.destination.account}
              </p>
              <p>
                {fields.amount} · {checked.terms.reference} · Due {fields.due}
              </p>
              <Sum>{'$' + fromMinor(checked.terms.debit)}</Sum>
              <p className="rk-note">From Spending · No fee</p>
              {changed ? (
                <label className="rk-warn">
                  <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} /> The account has changed since
                  the last invoice for this name. I confirmed it with the supplier directly.
                </label>
              ) : null}
              <Chips
                label="When to pay"
                on={when}
                set={choose}
                of={
                  checked.due > Date.now()
                    ? [
                        ['now', 'Pay now'],
                        ['due', 'Set aside until due day'],
                      ]
                    : [['now', 'Pay now']]
                }
              />
              <p className="rk-note">
                {when === 'due' ? 'The bank will try to reserve this now and send it on ' + dateOf(String(checked.due)) + '. ' : ''}Your
                daily limit applies. Money for a new recipient may wait 24 hours.
              </p>
              <Hold thumb off={busy || Boolean(changed && !confirmed)} go={send}>
                {when === 'due' ? 'Hold to set aside' : 'Hold to pay'}
              </Hold>
              <button type="button" className="m-copy" disabled={busy} onClick={() => review(null)}>
                Change details
              </button>
            </div>
          )}
        </div>
      )}
      {action.bad ? (
        <p role="alert" className="rk-warn">
          {action.bad}
        </p>
      ) : null}
    </section>
  );
}
