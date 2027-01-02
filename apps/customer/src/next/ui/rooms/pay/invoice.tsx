import { bankAmount as local } from '../../../base/bank-amount.ts';
import { HouseIs, useKnown, usePlug } from '../../columns/kit.tsx';
import { cash } from '../../columns/figure.ts';
import { useFrozen } from '../../../base/frozen.ts';
import { cmp, sub } from '../../../base/dec.ts';
import { clockTime, dayDate, weekdayLong, dayHeading, yearOf } from '../../../../shared/time.ts';
import { useContext, useCallback, useEffect, useRef, useState, type JSX } from 'react';
import type { BankHome, BankOrder, BankPlan } from '../../../plug/rooms/bank.ts';
import type { PayPart } from '../../../plug/rooms/pay.ts';
import { Hold } from '../../glass/hold.tsx';
import { useAsking, WalletAsking, WalletCut } from '../../pay/wallet-asks.tsx';
import { useBring } from '../../pay/acts.ts';
import { HALTED } from '../../../base/stopped.ts';
import { FROZEN } from '../../pay/words.ts';
import type { Page } from '../../columns/trail.ts';
import { Chips, Letter, Sum, afterSays, canUse, fromMinor, useAsked, useOne } from '../family.tsx';
import {
  canStartInvoice,
  clean,
  recentPayment,
  checkInvoice,
  checkoutIn,
  datesOf,
  inspect,
  keys,
  monthsAfter,
  readInvoice,
  receiptLine,
  roomFor,
  silenceSays,
  type InvoiceFields,
} from './received-invoice.ts';
import { PayWaited } from './waited.tsx';
import { BACK_TO_WALLET, FromBoth, PayFrom, RaiseLimit, useOwnWallet, type From } from './pay-from.tsx';
import './invoice.css';

type Bank = NonNullable<PayPart['bank']>;
const labels: InvoiceFields = {
  name: 'Pay to',
  account: 'Account or IBAN',
  bank: 'Bank code',
  amount: 'Total with currency',
  due: 'Due date',
  reference: 'Reference',
};
const dateOf = (ms: string) => weekdayLong(Number(ms)) + ' ' + dayDate(Number(ms)) + ', ' + clockTime(Number(ms));
const fullDate = (day: string) => dayHeading(day) + (yearOf(day) === yearOf(Date.now()) ? ' ' + yearOf(day) : '');
type Checked = Awaited<ReturnType<typeof checkInvoice>>;
type Props = {
  engine: PayPart;
  id: string;
  back: () => void;
  activity?: () => void;
  /** Money that has to come to the wallet first. */ bring?: (page: Page) => void;
};
function Refusal({ words }: { words: string }) {
  const line = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    line.current?.scrollIntoView?.({ block: 'nearest' });
  }, [words]);
  return (
    <p ref={line} role="alert" className="rk-warn">
      {words}
    </p>
  );
}

function Missing({ cents, due }: { cents: string; due: string }) {
  return (
    <p className="rk-warn">
      {cash(fromMinor(cents))} missing. It goes only if the money is free by {dateOf(due)}.
    </p>
  );
}

/** Where the dollars of a payment came from. Until savings have answered, only the sum is said, never that the wallet paid it all. */
function PaidFrom({ bank, order: { plan, debit, fromWallet, toSign } }: { bank: Bank; order: BankOrder }): JSX.Element {
  const [every, set] = useState<number | null>(3_000),
    { is } = useAsked(
      useCallback(async () => {
        const part = fromWallet ? await bank.savedPart(plan) : null;
        set(null);
        return part;
      }, [bank, plan, fromWallet]),
      every,
    ),
    all = fromMinor(debit);
  if (!fromWallet)
    return (
      <p>
        {toSign ? 'From your wallet' : 'From Spending'} · {cash(all)}
      </p>
    );
  if (is === undefined) return <p>Total · {cash(all)}</p>;
  if (is === null) return <p>From your wallet · {cash(all)}</p>;
  return (
    <>
      <p>From your wallet · {cash(sub(all, is))}</p>
      <p>From savings · {cash(is)}</p>
    </>
  );
}

function Receipt({
  bank,
  order,
  home,
  cancel,
  paid,
  bring,
  activity,
}: {
  bank: Bank;
  order: BankOrder;
  home: BankHome;
  cancel: () => Promise<void>;
  paid: () => Promise<void>;
  bring: ((page: Page) => void) | undefined;
  activity: (() => void) | undefined;
}) {
  const [confirming, confirm] = useState(false),
    action = useOne();
  const { leave } = useContext(HouseIs),
    frozen = useFrozen(usePlug());
  const recipient = home.payees.find((p) => p.id === order.payee),
    silence = home.unavailable && isGoingOut(order) ? silenceSays(order, Date.now()) : null,
    dates = datesOf(order),
    after = order.expired ? monthsAfter(order, home.orders) : null;
  return (
    <div className="inv-block" role="status">
      <strong className="inv-who">{recipient?.name ?? 'Recipient details unavailable'}</strong>
      {order.reference ? <p>Invoice {order.reference}</p> : order.billLabel ? <p>{order.billLabel}</p> : null}
      {recipient ? <p>Account •••• {recipient.tail}</p> : null}
      {dates ? <p>{dates}</p> : null}
      {order.expired ? <p>Scheduled for {dateOf(order.dueMs)}</p> : null}
      <Sum>{local(order.currency, order.minor)}</Sum>
      {silence ? <p>{silence.paid}</p> : null}
      <strong>{receiptLine(order, frozen)}</strong>
      {silence ? <p>{silence.heard}</p> : null}
      {silence?.long ? <p>{silence.long}</p> : null}
      {order.expired ? (
        <>
          {after ? <p>{after}</p> : null}
          <p>Before you pay it now, check that it wasn’t paid another way.</p>
        </>
      ) : (
        <PaidFrom bank={bank} order={order} />
      )}
      {order.stage === 'waiting' && order.missing && !order.fromWallet ? <Missing cents={order.missing} due={order.dueMs} /> : null}
      <PayWaited bank={bank} order={order} home={home} paid={paid} bring={bring} />
      {order.stage === 'waiting' || order.stage === 'reserved' ? (
        <button
          type="button"
          className="m-copy"
          disabled={!!action.busy}
          onClick={() => (confirming ? void action.run('cancel', cancel) : confirm(true))}
        >
          {confirming ? 'Confirm cancellation' : 'Cancel payment'}
        </button>
      ) : null}
      {action.bad ? <p role="alert">{action.bad}</p> : null}
      {leave || activity ? (
        <button type="button" className="press" onClick={activity ?? (() => leave?.({ room: 'activity' }))}>
          View Activity
        </button>
      ) : null}
      <details>
        <summary>Details</summary>
        {recipient ? (
          <p>
            {recipient.country} •••• {recipient.tail}
          </p>
        ) : null}
        <p>Requested for {dateOf(order.dueMs)}</p>
        {order.currency !== 'USD' ? <p>The dollar cost includes rounding up to a whole cent.</p> : null}
        <p className="rk-note">Transfer {order.id}</p>
      </details>
    </div>
  );
}

function Timing({ checked, when }: { checked: Checked; when: 'now' | 'due' }) {
  const { preview, destination, terms, due } = checked;
  const debit = fromMinor(terms.debit);
  const delayed = preview.leavesMs && Number(preview.leavesMs) > (when === 'now' || due === null ? Number(preview.atMs) : due);
  const room = roomFor(checked, when),
    later = roomFor(checked, 'due');
  if (cmp(debit, room.left) > 0)
    return (
      <p className="rk-warn">
        {room.soon
          ? `Only ${canUse(room.left)} more can leave Spending right now.`
          : `Only ${canUse(room.left)} can still be set aside today.`}{' '}
        This transfer needs {cash(debit)}.
        {room.soon && !later.soon && cmp(debit, later.left) <= 0 ? ' You can set it aside until its due day.' : ''}
      </p>
    );
  if (preview.missing)
    return when === 'due' ? (
      <Missing cents={preview.missing} due={String(due)} />
    ) : (
      <p className="rk-warn">
        You have {cash(fromMinor((BigInt(terms.debit) - BigInt(preview.missing)).toString()))} free. Nothing was sent.
      </p>
    );
  if (delayed && preview.leavesMs)
    return (
      <strong>
        Leaves {dateOf(preview.leavesMs)}. {destination.name} is a new recipient.
      </strong>
    );
  return <strong>{when === 'due' ? 'Leaves ' + dateOf(String(due)) : 'Leaves now'}</strong>;
}

/** What is free in Spending. Undefined: it isn't there yet, or not told here. */
export const useSpending = (): string | null | undefined =>
  useKnown(usePlug().spend?.now)?.parts.find((one) => one.pocket === 'spending')?.amount;
/** What the line of the Pay room was given. Gone as soon as the page has it, so nobody else who signs in here sees it. */
let handed = '',
  handedBy: string | null = null;
/** `by`: whose it is, where they go to another page with it and come back. Nobody else gets it then. */
export const hand = (text: string, by: string | null = null): void => {
  handed = text;
  handedBy = by;
};
const isUnderWay = (order: BankOrder | undefined): boolean =>
  !!order?.fromWallet && ['waiting', 'submitting', 'on_way', 'cancelling'].includes(order.stage);
/** The same of any bill, also one from Spending: its money may be with the bank already. */
const isGoingOut = (o: BankOrder): boolean =>
  !o.shop && !!(o.reference ?? o.billLabel) && (isUnderWay(o) || ['submitting', 'accepted', 'on_way', 'review'].includes(o.stage));
const JUST_MS = 600_000;
/** The newest invoice from their own wallet that is still under way, or was paid a few minutes ago. */
const justPaid = (orders: readonly BankOrder[], now: number): BankOrder | undefined =>
  orders
    // One that is for a later day isn't being paid yet.
    .filter((o) => o.fromWallet && o.reference && Number(o.dueMs) < now + JUST_MS && (isUnderWay(o) || Number(o.dueMs) > now - JUST_MS))
    .reduce<BankOrder | undefined>((a, b) => (a && Number(a.dueMs) >= Number(b.dueMs) ? a : b), undefined);
/** Pay a bill received from elsewhere. The file and the unedited text stay on this device. */
export function Invoice({ engine, id, back, activity, bring }: Props): JSX.Element {
  const bank = engine.bank;
  const spending = useSpending(),
    plug = usePlug(),
    frozen = useFrozen(plug),
    me = useKnown(plug.person?.wallets)?.used?.toLowerCase() ?? null,
    own = useOwnWallet('bill'),
    [chosen, from] = useState<From | null>(null);
  useAsking();
  const [source, setSource] = useState(() => (id === 'new' && (handedBy === null || handedBy === me) ? handed : '')),
    [fields, edit] = useState(() => readInvoice(source));
  useEffect(() => hand(''), []);
  const [checked, review] = useState<Checked | null>(null),
    [when, choose] = useState<'now' | 'due'>('now');
  const [confirmed, confirm] = useState(false),
    [pending, save] = useState<BankPlan | null>(null),
    [answer, tell] = useState<BankOrder | null>(null);
  const [notice, note] = useState(''),
    serial = useRef(0),
    action = useOne();
  // One from the wallet is over in seconds, and whoever pays is looking at it.
  const [every, often] = useState(8000),
    [follows, follow] = useState(false);
  const latest = useAsked(
    useCallback(() => bank.home(), [bank]),
    pending || id !== 'new' || follows ? every : null,
  );
  const home = latest.is;
  // After a reload, or in another tab, this page is an empty one again. What they just paid stands on it before anything else, so nobody pays it twice.
  const last = id === 'new' && !pending && !source.trim() ? justPaid(home?.orders ?? [], Date.now()) : undefined;
  // While the bank doesn't answer, no new bill can be paid here. All that are on their way stand here instead, so that nobody pays one a second time elsewhere.
  const silent = id === 'new' && !pending && home?.unavailable ? home.orders.filter(isGoingOut) : [];
  const [repeat, allowRepeat] = useState('');
  const similar =
    checked && home
      ? recentPayment(
          home.orders.filter((o) => o.plan !== checked.terms.id),
          checked.terms,
          when === 'now' ? Date.now() : (checked.due ?? Date.now()),
        )
      : undefined;
  const repeatKey = similar && checked ? [checked.terms.id, when, similar.id].join('/') : '';
  const needsRepeat = !!similar && repeat !== repeatKey;
  const ready = !latest.lost && canStartInvoice(home);
  const reading = ready && home ? inspect(fields, home) : null;
  // The wallet was asked for this one already and said no, or its answer got lost: pressed again it is the same payment.
  const again = reading?.existing?.fromWallet && reading.existing.plan === checked?.terms.id;
  const costs = checked ? fromMinor(checked.terms.debit) : null,
    partner = checked?.preview.leavesMs ? undefined : checked?.preview.wallet,
    /** Too large to go from their wallet at once: its owner hears of it now and signs it a day later. */
    waits = (home?.onlyWallet && when === 'now' && checked?.preview.wallet && checked.preview.leavesMs) || null,
    ownNo = costs ? (frozen ? FROZEN : own.no(costs)) : null,
    split = costs && ownNo === null ? own.parts(costs) : null,
    // The wallet, as long as it can pay this, and where nothing is in Spending. Spending where only that can without savings. What they chose themselves stays.
    isOwn =
      when === 'now' &&
      !!checked &&
      (!!home?.onlyWallet ||
        (!!partner &&
          (chosen ?? (own.shut || (ownNo === null && !split) || !spending || checked.preview.missing ? 'wallet' : 'spending')) ===
            'wallet')),
    both = isOwn ? split : null,
    // Paused for everybody: Spending can't pay it either, nor set it aside.
    stops = own.halted
      ? HALTED
      : waits && costs
        ? frozen
          ? FROZEN
          : own.tooMuch(costs)
            ? ownNo
            : null
        : isOwn
          ? partner
            ? ownNo
            : (ownNo ?? 'This bill can’t be paid from your wallet right now.')
          : null,
    // Said with both ways on, where the button that pays would stand.
    cut = isOwn && !own.halted && !frozen ? own.shut : null,
    lacks = isOwn && partner && !frozen && costs ? own.lacks(costs) : null,
    step = useBring(own.brings(lacks), (page) => {
      hand(source, me);
      bring?.(page);
    });
  const seller = checkoutIn(source, typeof window === 'undefined' ? '' : window.location.origin);
  // A message about a bill that didn’t go out opens the one month it is about.
  const receipt =
    // A payment of a bill that waited its day stands where that bill stood.
    home?.orders.find((o) => (o.reference ? [o.plan, o.waited].includes(pending?.id ?? id) : !!o.expired && o.id === id)) ?? answer;
  const isGoing = isUnderWay(receipt ?? last);
  const lastGoes = (!!last && isGoing) || silent.length > 0;
  const isQuick = isGoing && !home?.unavailable;
  useEffect(() => often(isQuick ? 2000 : 8000), [isQuick]);
  useEffect(() => follow(lastGoes), [lastGoes]);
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
    paste('');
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
      if (
        !checked ||
        needsRepeat ||
        pending ||
        !home ||
        !reading ||
        (reading.existing && !(again && isOwn)) ||
        (checked.changed && !confirmed)
      )
        return;
      if (waits) return announce();
      if (isOwn) return payOwn();
      if (when === 'now' && checked.preview.missing) return;
      if (cmp(fromMinor(checked.terms.debit), roomFor(checked, when).left) > 0)
        throw new Error('This is above the amount available today.');
      if (when === 'due' && (checked.due ?? 0) <= Date.now()) throw new Error('The due day has arrived. Choose Pay now to continue.');
      const plan = {
        ...checked.terms,
        ...(similar ? { previousPayment: similar.id } : {}),
        firstMs: when === 'now' ? 'now' : String(checked.due),
      };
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
        save(plan);
        tell(result);
      } catch (error) {
        if (error instanceof Error && error.name === 'BankRefusal') {
          confirm(false);
          allowRepeat('');
        } else {
          // An unknown outcome must keep the original reference until it is resolved.
          save(plan);
        }
        throw error;
      } finally {
        await latest.again();
      }
    });
  const announce = async (): Promise<void> => {
    if (!checked || stops) return;
    const plan = { ...checked.terms, firstMs: 'now' };
    try {
      tell(await bank.announce(plan));
      save(plan);
    } catch (error) {
      // Only a clear no leaves this bill open here. After any other answer it may be set up, so it is looked up.
      if (!(error instanceof Error && error.name === 'BankRefusal')) save(plan);
      throw error;
    } finally {
      await latest.again();
    }
  };
  const payOwn = async (): Promise<void> => {
    if (!checked || !partner || stops) return;
    const { name, country, account } = checked.destination,
      plan = { ...checked.terms, ...(similar ? { previousPayment: similar.id } : {}), firstMs: 'now' };
    try {
      await bank.fromWallet(plan, {
        shop: name,
        ours: '0',
        partner,
        bill: { country, tail: clean(account).slice(-4) },
        savings: both?.savings,
      });
      // The receipt is read before this page turns to it.
      await latest.again();
      save(plan);
    } catch (error) {
      // Only a clear no leaves this bill open here. After any other answer it may have been paid, so the payment itself is looked up.
      if (!(error instanceof Error && error.name === 'BankRefusal')) save(plan);
      // That one was called off, so the bill is read afresh and the next press is a new payment. Where nobody heard of it, it is the same one again.
      else
        try {
          const now = await bank.home();
          if (now) review(await checkInvoice(bank, inspect(fields, now)));
        } catch {
          allowRepeat('');
        }
      throw error;
    } finally {
      await latest.again();
    }
  };
  const check = () =>
    void action.run('check', async () => {
      if (!reading) return;
      const mine = ++serial.current;
      const result = await checkInvoice(bank, reading);
      if (mine !== serial.current) return;
      review(result);
      if (!checked || (result.due ?? 0) <= Date.now()) choose('now');
      confirm(false);
    });
  const showReceipt = (order: BankOrder, book: BankHome) => (
    <Receipt
      key={order.waited ?? order.id}
      bank={bank}
      order={order}
      home={book}
      activity={activity}
      bring={bring}
      paid={latest.again}
      cancel={async () => {
        try {
          const rows = await bank.cancel(order.waited ?? order.plan);
          const row = rows.find((o) => o.id === order.id);
          if (row) tell(row);
        } finally {
          await latest.again();
        }
      }}
    />
  );
  const fieldsPanel = (
    <div className="inv-block">
      {fields.name && fields.account && reading && !reading.destination ? (
        <div className="inv-danger" role="alert">
          <strong>Check this bank account</strong>
          <p>The name and account don’t match a verified bank record. Contact the supplier using a number you already know.</p>
        </div>
      ) : null}
      <strong>What we read</strong>
      {keys.map((k) => {
        const typed = {
          autoComplete: 'off',
          disabled: busy,
          value: fields[k],
          placeholder: k === 'bank' ? 'From the bank directory' : k === 'due' ? 'YYYY-MM-DD' : 'Couldn’t read this',
          // An account takes as many lines as it needs, but a line break is never part of it.
          onChange: (e: { target: { value: string } }) => {
            action.hush();
            edit({ ...fields, [k]: e.target.value.replace(/[\r\n]+/g, '') });
          },
        };
        return (
          <label key={k} className={k === 'account' ? 'rk-field inv-account' : 'rk-field'}>
            <span>{labels[k]}</span>
            {k === 'account' ? (
              <span className="inv-whole" data-text={typed.value || typed.placeholder}>
                <textarea rows={1} spellCheck={false} {...typed} />
              </span>
            ) : (
              <input {...typed} />
            )}
          </label>
        );
      })}
      {reading?.prior && reading.prior.tail !== fields.account.replace(/[ -]/g, '').slice(-4) ? (
        <div className="inv-danger" role="alert">
          <strong>The account changed</strong>
          <p>The last invoice for this name went to •••• {reading.prior.tail}. Check with the supplier directly.</p>
        </div>
      ) : null}
      {reading?.existing && home ? (
        <>
          <strong>This reference already has a transfer.</strong>
          {showReceipt(reading.existing, home)}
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
  const warning = action.bad ? <Refusal words={action.bad} /> : null;
  const tracking = pending || id !== 'new';
  const reviewing = ready && !receipt && !tracking && !seller && checked;
  return (
    <section className="py-invoice" aria-label="Pay invoice">
      <header>
        <button type="button" className="m-copy" onClick={back}>
          Back to Pay
        </button>
      </header>
      <h2>{receipt ? (receipt.reference ? 'Invoice receipt' : 'Payment receipt') : reviewing ? 'Check the transfer' : 'Pay an invoice'}</h2>
      {home?.unavailable ? (
        <p className="rk-note" role="status">
          The bank is unavailable. These are the last details we received.
        </p>
      ) : null}
      {!home ? (
        <>
          <p className="rk-note">{home === null || latest.lost ? 'Bank payments are unavailable.' : 'Checking the bank…'}</p>
          {home === null || latest.lost ? <p>Your bills can’t be read right now. If you already paid one, don’t pay it again.</p> : null}
        </>
      ) : receipt ? (
        showReceipt(receipt, home)
      ) : tracking || !ready ? (
        <div className="inv-pair">
          {home
            ? silent.map((order) => (
                <div key={order.id} className="inv-block">
                  <strong>
                    {order.reference ? 'This invoice is being paid. Don’t pay it again.' : 'This bill is being paid. Don’t pay it again.'}
                  </strong>
                  {showReceipt(order, home)}
                </div>
              ))
            : null}
          <div className="inv-block">
            <p>
              {tracking
                ? 'Checking the original transfer. Don’t pay again.'
                : silent.length
                  ? 'New bills can’t be paid until the bank answers.'
                  : 'Invoice payments are unavailable right now.'}
            </p>
            <button type="button" className="press" disabled={busy} onClick={() => void latest.again()}>
              Check again
            </button>
          </div>
        </div>
      ) : (
        <div className="inv-pair">
          {last ? (
            <div className="inv-block">
              <strong>{isUnderWay(last) ? 'This invoice is being paid. Don’t pay it again.' : 'Your last invoice'}</strong>
              {showReceipt(last, home)}
            </div>
          ) : null}
          <div className="inv-block">
            <strong>Original invoice</strong>
            <textarea
              maxLength={131072}
              disabled={busy}
              aria-label="Original invoice"
              placeholder="Paste the name, account, total, due date and invoice reference here."
              value={source}
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => paste(e.target.value)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (busy) return;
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
              {changed ? (
                <div className="inv-danger" role="alert">
                  <strong>The bank account changed</strong>
                  <p>
                    The last invoice for {checked.destination.name} went to •••• {reading?.prior?.tail}. This one goes to ••••{' '}
                    {checked.destination.account.slice(-4)}. Check with the supplier using a number you already know.
                  </p>
                  <label className="rk-warn">
                    <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} /> I confirmed the new account
                    directly with the supplier.
                  </label>
                </div>
              ) : null}
              <div className="inv-payee">
                <Letter of={checked.destination.name} />
                <strong>{checked.destination.name}</strong>
              </div>
              <p>
                {checked.destination.country} · {checked.destination.bank} {checked.destination.account}
              </p>
              <p>
                {local(checked.terms.currency, checked.terms.minor)} for invoice {checked.terms.reference}
              </p>
              {checked.due ? <p>Due {fullDate(fields.due)}</p> : null}
              <Sum>{cash(fromMinor(checked.terms.debit))}</Sum>
              {partner && when === 'now' && !home.onlyWallet ? (
                <PayFrom
                  is={isOwn ? 'wallet' : 'spending'}
                  set={(next) => {
                    action.hush();
                    from(next);
                  }}
                  off={busy || !!again}
                  has={[own.has, spending]}
                  brought={own.brought}
                />
              ) : null}
              {both ? (
                <>
                  <dl className="py-sums">
                    <FromBoth of={both} />
                  </dl>
                  {own.after(both) ? <p className="rk-note">{own.after(both)}</p> : null}
                  <p className="rk-note">{BACK_TO_WALLET} No fee.</p>
                </>
              ) : isOwn && own.has === null ? null : (
                <p className="rk-note">
                  {isOwn
                    ? `${own.brought ?? 'Your wallet'} has ${own.has && costs && cmp(costs, own.has) > 0 ? canUse(own.has) : afterSays(own.has, fromMinor(checked.terms.debit)).words}`
                    : spending === undefined
                      ? 'From Spending'
                      : `Spending has ${afterSays(spending, fromMinor(checked.terms.debit)).words}`}
                  . No fee.
                </p>
              )}
              {checked.terms.currency !== 'USD' ? (
                <>
                  <p className="rk-note">
                    $1 = {local(checked.terms.currency, checked.preview.perDollar)} at {clockTime(Number(checked.preview.atMs))}
                  </p>
                  <details>
                    <summary>Details</summary>
                    <p>The dollar cost is rounded up to the next cent when the conversion gives a fraction of a cent.</p>
                  </details>
                </>
              ) : null}
              {(checked.due ?? 0) > Date.now() && !home.onlyWallet ? (
                <Chips<'now' | 'due'>
                  label="When to pay"
                  on={when}
                  set={(next) => {
                    if (!busy) choose(next);
                  }}
                  of={[
                    ['now', 'Pay now'],
                    ['due', 'Set aside until due day'],
                  ]}
                />
              ) : null}
              {warning || action.busy === 'check' || cut ? null : stops ? (
                <p className="rk-warn" role="status">
                  {stops}
                </p>
              ) : waits ? (
                <>
                  <strong>You can pay it from {dateOf(waits)}</strong>
                  <p className="rk-note">
                    New recipient or larger amount. We tell you on every device now, and nothing leaves before you sign.
                  </p>
                </>
              ) : isOwn ? (
                <strong>Leaves now</strong>
              ) : (
                <Timing checked={checked} when={when} />
              )}
              {isOwn && (partner || waits) && !frozen && !warning ? <RaiseLimit costs={costs} /> : null}
              {step && !warning ? (
                <button type="button" className="press" disabled={busy} onClick={() => void step.start()}>
                  {step.words}
                </button>
              ) : null}
              {similar ? (
                <label className="rk-warn">
                  <input type="checkbox" checked={!needsRepeat} onChange={(e) => allowRepeat(e.target.checked ? repeatKey : '')} />
                  You already arranged {local(similar.currency, similar.minor)} for {checked.destination.name} at {dateOf(similar.dueMs)}.
                  Send another?
                </label>
              ) : null}
              {isOwn ? warning : null}
              {warning && !isOwn ? (
                <>
                  {warning}
                  <button type="button" className="press" disabled={busy} onClick={check}>
                    Check account with bank
                  </button>
                </>
              ) : cut ? (
                <WalletCut words={cut} />
              ) : (
                <>
                  <WalletAsking />
                  <Hold
                    thumb
                    off={
                      busy ||
                      needsRepeat ||
                      Boolean(changed && !confirmed) ||
                      (isOwn || stops
                        ? stops !== null
                        : (when === 'now' && !!checked.preview.missing) ||
                          cmp(fromMinor(checked.terms.debit), roomFor(checked, when).left) > 0)
                    }
                    go={send}
                  >
                    {waits
                      ? 'Hold to set up'
                      : when === 'due'
                        ? checked.preview.missing
                          ? 'Hold to schedule'
                          : 'Hold to set aside'
                        : 'Hold to pay'}
                  </Hold>
                </>
              )}
              <button
                type="button"
                className="m-copy"
                disabled={busy}
                onClick={() => {
                  action.hush();
                  review(null);
                }}
              >
                Change details
              </button>
            </div>
          )}
        </div>
      )}
      {reviewing ? null : warning}
    </section>
  );
}
