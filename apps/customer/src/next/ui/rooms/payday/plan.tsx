import { useImperativeHandle, useRef, useState, type JSX } from 'react';
import { cmp, isDec, sub } from '../../../base/dec.ts';
import { useLive } from '../../../base/use-live.ts';
import { useCovered } from '../../../base/veil.ts';
import type { Live } from '../../../plug.ts';
import type { MoneyReviewed } from '../../../plug/money.ts';
import { paydayLimit, payable } from '../../../base/payday-bills.ts';
import type { DueBill, PaydayEdit, PaydayPlan } from '../../../plug/payday.ts';
import { useKnown, usePlug } from '../../columns/kit.tsx';
import { BankLine, BillAccount, billTime, useBankDesk } from './bill-account.tsx';
import { MissedPayment, SkipWeek } from './missed.tsx';
import { Dollars, ReviewMoney as Money } from './report.tsx';
import { aboveBillLimit, Delay, type BillDraft, type Setup } from './setup.tsx';

type SetupProps = { setup?: Setup | undefined };
export function PracticePlan({ setup }: SetupProps): JSX.Element | null {
  const plug = usePlug();
  return plug.mode === 'practice' && plug.payPlan && plug.editPayday ? <Current from={plug.payPlan} setup={setup} /> : null;
}
function Current({ from, setup }: { from: Live<PaydayPlan> } & SetupProps): JSX.Element | null {
  const current = useLive(from);
  if (!('value' in current) || !current.value.weekly) return null;
  if (current.is === 'old') return <p>Checking the test bank. Wait for a fresh balance before making changes.</p>;
  return <Plan plan={current.value} setup={setup} />;
}

function Plan({ plan, setup }: { plan: PaydayPlan } & SetupProps): JSX.Element {
  const plug = usePlug();
  const desk = useBankDesk();
  const reminders = useKnown(plug.bills);
  const reminderError = useKnown(plug.safeMoney?.saveError);
  const [generation, bump] = useState(0);
  const [cap, type] = useState('');
  const [basis, choose] = useState<'fixed' | 'share'>('share');
  const [name, label] = useState('');
  const [amount, setAmount] = useState('');
  const [day, date] = useState('');
  const [ask, review] = useState<Exclude<PaydayEdit, { kind: 'skip' }> | null>(null);
  const [busy, wait] = useState(false);
  const [status, tell] = useState('');
  const [stopping, stop] = useState<string | null>(null);
  const saving = useRef(false);
  const friday = useRef<HTMLDetailsElement>(null);
  const bill = useRef<HTMLDetailsElement>(null);
  useImperativeHandle(setup, () => (draft: BillDraft) => {
    if (ask || saving.current) return 'Finish the open review below first.';
    if (!friday.current || !bill.current) return 'Check the current plan before making changes.';
    choose(draft.rule === 'percent' ? 'share' : 'fixed');
    type(draft.amount);
    bump((n) => n + 1);
    label(draft.name);
    setAmount(draft.rent);
    date(draft.date);
    stop(null);
    tell('Draft only. Confirm Friday and the one bill separately. Starting cash and the fee were estimates.');
    friday.current.open = true;
    bill.current.open = true;
    friday.current.scrollIntoView?.({ block: 'start' });
    return null;
  });
  const currentBill = plan.bills?.find((b) => b.id === stopping);
  const updated = currentBill && (currentBill.stage === 'cancelled' || currentBill.stage === 'cancelling' || currentBill.stage === 'paid');
  const pending = plan.moves.find((m) => m.status === 'prepared' && m.source === 'rule');
  const { rule } = plan;
  const source = pending?.owner ?? rule?.earningOwner;
  const spend = paydayLimit(plug);
  const ok = isDec(cap) && cmp(cap, '0') > 0 && (basis === 'fixed' || cmp(cap, '100') <= 0);
  const canReserve =
    name.trim() !== '' &&
    /^\d+(?:\.\d{1,2})?$/.test(amount) &&
    isDec(amount) &&
    cmp(amount, '0') > 0 &&
    !aboveBillLimit(amount) &&
    Date.parse(day + 'T00:00:00Z') > Date.now();
  async function save(change: PaydayEdit) {
    if (saving.current) return;
    saving.current = true;
    wait(true);
    const saved = await plug.editPayday!(change).catch(() => false);
    saving.current = false;
    wait(false);
    if (saved === 'day') {
      review(null);
      tell('That’s more than can be set aside for bills in one day. Nothing was saved. Enter a smaller bill.');
      return;
    }
    if (!saved) {
      tell('The bank didn’t confirm. Check the list, then retry here with the same request.');
      return;
    }
    review(null);
    if (change.kind === 'bill' && change.action === 'cancel') stop(change.id);
    if (typeof saved === 'object' && 'paid' in saved) {
      tell('Already paid to the simulated biller. The payment can’t be cancelled. Receipt · ' + saved.paid);
      return;
    }
    if (saved === 'frozen') {
      tell(FROZEN_BILL);
      return;
    }
    if (saved === 'locked' || saved === 'unread') {
      tell(
        saved === 'locked'
          ? 'The bank’s security lock is on. This bill hasn’t been cancelled. Try again when the lock lifts.'
          : 'The bank couldn’t read the security lock. This bill hasn’t been cancelled. Try again when the bank is back.',
      );
      return;
    }
    if (saved === 'duplicate') {
      tell('A bill with this name and date is already on your list. Check it before setting aside more.');
      return;
    }
    if (saved === 'controls') {
      tell('This bill is above your extra-checks allowance. Review your limits before trying again.');
      return;
    }
    if (saved === 'releasing') {
      tell('Cancellation requested. Check Spending again when the bank confirms the release.');
      return;
    }
    tell(
      change.kind === 'bill' && change.action === 'cancel'
        ? 'Cancelled. Checking Spending.'
        : 'Saved. Checking the bank for the latest amounts.',
    );
    if (change.kind === 'bill' && change.action === 'reserve') {
      label('');
      setAmount('');
      date('');
    }
  }
  const start = (change: Exclude<PaydayEdit, { kind: 'skip' }>) => {
    stop(null);
    tell('');
    review(change);
  };
  return (
    <section className="pd-plan" aria-label="Weekly payday">
      {rule && rule.earnings !== 'paused' ? (
        <>
          {rule.earnings === 'legacy' ? (
            <p>Your earlier cap includes the fee. All wallets now count together, after trading fees and losses.</p>
          ) : null}
          {source?.startsWith('0x') ? (
            <details>
              <summary>Paid from your trading wallet</summary>
              <bdi>{source}</bdi>
            </details>
          ) : source ? (
            <p>
              Pay from <bdi style={{ overflowWrap: 'anywhere' }}>{source}</bdi>
            </p>
          ) : null}
          {plan.paydayUnread ? (
            <p role="status">
              {source && plan.paydayWallets?.length
                ? 'This wallet is no longer available. Choose another wallet to check this week.'
                : 'We couldn’t read all your trading results. We’ll check again before preparing a payday.'}
            </p>
          ) : null}
          {pending && rule.earnings === 'legacy' && !rule.earningOwner ? (
            <p>This older proposal hasn’t been checked against net earnings. It’s on hold.</p>
          ) : null}
          {!pending &&
            (plan.paydayWallets ?? [])
              .filter((w) => w !== source)
              .map((owner) => (
                <button
                  type="button"
                  key={owner}
                  disabled={!!ask}
                  style={{ overflowWrap: 'anywhere', whiteSpace: 'normal' }}
                  onClick={() =>
                    start({ kind: 'wallet', owner, weekday: rule.weekday, cap: rule.cap, earnings: rule.earnings ?? 'legacy' })
                  }
                >
                  Pay from {owner}
                </button>
              ))}
        </>
      ) : null}
      {spend && plug.money ? (
        <>
          <h3>My payday</h3>
          {rule ? (
            <p>
              {rule.earnings === 'paused' ? (
                'Payday paused.'
              ) : (
                <>
                  Every {rule.weekday.charAt(0).toUpperCase() + rule.weekday.slice(1)},{' '}
                  {rule.earnings === 'share' ? (
                    <>{rule.cap}% of new wins</>
                  ) : (
                    <>
                      up to <Money n={rule.cap} />
                    </>
                  )}
                  . Next check {billTime(Date.parse(rule.nextRunAt))}.
                </>
              )}{' '}
              {rule.rewardedHigh !== undefined ? (
                <>
                  Trading gains already counted for payday <Dollars n={rule.rewardedHigh} />.
                </>
              ) : null}
            </p>
          ) : null}
          {pending &&
          (rule?.earnings === 'fixed' ||
            rule?.earnings === 'share' ||
            (rule?.earnings === 'legacy' && rule.earningOwner && rule.earningOwner.toLowerCase() === pending.owner?.toLowerCase())) ? (
            <Ready spend={spend} key={pending.moveKey} moveKey={pending.moveKey} amount={pending.amount} />
          ) : null}
          {pending && rule ? <SkipWeek key={pending.moveKey} week={pending} rule={rule} /> : null}
          <details ref={friday}>
            <summary>{rule ? 'Change my Friday' : 'Choose my Friday'}</summary>
            <p>
              Only net wins above the last high count. A loss has to be earned back first. You review each move to Spending, including the
              fee.
            </p>
            <div className="pd-grid">
              <div className="pd-basis" role="group" aria-label="Every Friday">
                <button type="button" disabled={!!ask} aria-pressed={basis === 'share'} onClick={() => choose('share')}>
                  Share of wins
                </button>
                <button type="button" disabled={!!ask} aria-pressed={basis === 'fixed'} onClick={() => choose('fixed')}>
                  Fixed amount
                </button>
              </div>
              <label>
                {basis === 'fixed' ? 'Dollars to receive' : 'Percent of new wins'}
                <input disabled={!!ask} value={cap} inputMode="decimal" onChange={(e) => type(e.target.value)} />
              </label>
              <button
                type="button"
                disabled={!!ask || !ok}
                onClick={() => start({ kind: 'rule', weekday: 'friday', earnings: basis, cap })}
              >
                Set my Friday
              </button>
            </div>
          </details>
          {rule && rule.earnings !== 'paused' && rule.earnings !== 'legacy' ? (
            <button
              type="button"
              disabled={!!ask}
              onClick={() => start({ kind: 'rule', weekday: 'friday', earnings: 'paused', cap: rule.cap })}
            >
              Pause payday
            </button>
          ) : null}
        </>
      ) : null}
      <h3>Bills in Spending</h3>
      <p>We set aside the full amount when it’s available. Wait for a receipt or a release before paying another way.</p>
      {reminders?.map((r) => (
        <div className="pd-line" key={'reminder:' + r.id}>
          <span>
            <strong>
              {r.name} · <Dollars n={r.amount} />
            </strong>
            <br />
            Reminder only · {r.dueAt ? billTime(r.dueAt) : 'in ' + r.dueDays + ' days'}. No money has been set aside or sent.
          </span>
          <button
            type="button"
            disabled={!!ask || busy}
            onClick={() => {
              const list = plug.bills?.read();
              if (list?.is === 'known') plug.bills?.set(list.value.filter((b) => b.id !== r.id));
            }}
          >
            Remove reminder
          </button>
        </div>
      ))}
      {reminderError ? <p role="alert">{reminderError}</p> : null}
      {plan.bills?.map((b) => {
        const order = desk.is?.home.orders.find((o) => o.id === b.id);
        if (b.pause && /^\d+$/.test(b.pause)) {
          const to = desk.is?.home.payees.find((p) => p.id === order?.payee);
          return (
            <MissedPayment
              key={b.id + b.pause}
              bill={b}
              account={b.bankRouted ? order?.payee : undefined}
              recipient={
                b.bankRouted
                  ? order?.pause === b.pause && to
                    ? to.name + ' · •••• ' + to.tail + (order.reference ? ' · ' + order.reference : '')
                    : null
                  : 'Simulated biller'
              }
              refresh={desk.again}
            />
          );
        }
        if (b.bankRouted)
          return (
            <div key={b.id}>
              <strong>
                {b.name} · <Money n={b.amount} />
              </strong>
              <p>Due {billTime(Date.parse(b.dueAt))}</p>
              {order && desk.is ? (
                <BankLine desk={desk.is} order={order} refresh={desk.again} />
              ) : (
                <p>Waiting for the bank receipt. Don’t pay again.</p>
              )}
            </div>
          );
        return (
          <div className="pd-line" key={b.id}>
            <span>
              <strong>{b.name}</strong> · <Money n={b.amount} />
              <br />
              {billTime(Date.parse(b.dueAt))} ·{' '}
              {b.stage === 'reserved' && b.leavesAt && Date.parse(b.leavesAt) > Date.now()
                ? 'New recipient. Leaves ' + billTime(Date.parse(b.leavesAt)) + '. Cancel before it leaves.'
                : billWords(b)}
            </span>
            {['waiting', 'reserved', 'checking'].includes(b.stage) ? (
              <button
                type="button"
                disabled={!!ask}
                onClick={() => start({ kind: 'bill', action: 'cancel', id: b.id, name: b.name, amount: b.amount, dueAt: b.dueAt })}
              >
                Cancel bill
              </button>
            ) : null}
          </div>
        );
      })}
      <details ref={bill}>
        <summary>Set aside a bill</summary>
        {desk.is ? (
          <BillAccount
            key={generation}
            desk={desk.is}
            listed={plan.bills ?? []}
            seed={{ label: name, amount, day }}
            refresh={desk.again}
            blocked={!!ask || busy || !!desk.lost}
          />
        ) : (desk.is === undefined && plug.more) || plan.bills?.some((b) => b.bankRouted) ? (
          <p>Checking your bank…</p>
        ) : (
          <div className="pd-grid">
            <p>This practice bill goes to the simulated biller.</p>
            <label>
              Bill name
              <input disabled={!!ask} value={name} maxLength={60} onChange={(e) => label(e.target.value)} />
            </label>
            <label>
              Bill in dollars
              <input disabled={!!ask} value={amount} inputMode="decimal" onChange={(e) => setAmount(e.target.value)} />
            </label>
            <label>
              Due date (UTC)
              <input disabled={!!ask} type="date" value={day} onChange={(e) => date(e.target.value)} />
            </label>
            <Delay amount={amount} date={day} />
            <button
              type="button"
              disabled={!!ask || !canReserve}
              onClick={() =>
                start({
                  kind: 'bill',
                  action: 'reserve',
                  id: crypto.randomUUID(),
                  name: name.trim(),
                  amount,
                  dueAt: day + 'T00:00:00.000Z',
                })
              }
            >
              Review bill
            </button>
          </div>
        )}
      </details>
      {ask ? (
        <div className="pd-check">
          <p>
            {ask.kind === 'wallet' ? (
              <>
                Use <bdi style={{ overflowWrap: 'anywhere' }}>{ask.owner}</bdi> for this payday and future weeks? Your schedule and earnings
                stay the same. No money moves now.
              </>
            ) : ask.kind === 'rule' ? (
              ask.earnings === 'paused' ? (
                'Pause future Fridays? Existing bills keep their dates.'
              ) : (
                <>
                  Prepare{' '}
                  {ask.earnings === 'share' ? (
                    <>{ask.cap}% of new net wins</>
                  ) : (
                    <>
                      up to <Money n={ask.cap} />
                    </>
                  )}{' '}
                  every Friday for review?
                </>
              )
            ) : (
              <>
                {ask.action === 'cancel' ? 'Cancel' : 'Reserve and pay'} {ask.name} · <Money n={ask.amount} /> ·{' '}
                {billTime(Date.parse(ask.dueAt))}
                {ask.action === 'reserve' ? ' to the simulated biller' : ''}?
              </>
            )}
          </p>
          <div className="pd-grid">
            <button type="button" disabled={busy} onClick={() => review(null)}>
              Back
            </button>
            <button type="button" disabled={busy} onClick={() => void save(ask)}>
              {busy ? 'Checking…' : 'Confirm'}
            </button>
          </div>
        </div>
      ) : null}
      <p role="status">{updated ? billWords(currentBill) : status}</p>
    </section>
  );
}

const FROZEN_BILL = 'This bill won’t be paid. The money stays set aside until you unfreeze.';
export function billWords(b: DueBill, now = Date.now()): string {
  const due = Date.parse(b.dueAt) <= now;
  if (b.pause === 'unknown') return 'Checking the account before paying.';
  if (b.pause === 'paused') return 'Paused while your account is frozen.';
  if (b.pause) return 'Not paid: your account was frozen.';
  if (b.stage === 'paid' && b.receipt) return 'Paid to simulated biller · ' + b.receipt;
  if (b.stage === 'reserved' && b.leavesAt && Date.parse(b.leavesAt) > now)
    return `Reserved in Spending · first larger bill to them, so it leaves on ${b.leavesAt.slice(0, 16).replace('T', ' at ')} UTC. Not you? Cancel it.`;
  if (b.stage === 'cancelling' && b.releaseFrozen) return FROZEN_BILL;
  if (b.stage !== 'paid' && b.stage !== 'cancelled' && Date.parse(b.dueAt) + 86_400_000 <= now)
    return 'The due day has passed. Wait for the bank to confirm payment or release before paying another way.';
  if (b.stage === 'reserved')
    return due
      ? 'Reserved in Spending · due now. Waiting for the bank receipt.'
      : 'Reserved in Spending · already excluded from what you can spend.';
  if (b.stage === 'waiting' && b.why === 'day' && !due)
    return 'The bill limit is used up. We’ll set this aside as soon as there’s room under the limit. Keep the money free until then.';
  if (b.stage === 'waiting')
    return due
      ? 'Past due. No reserve confirmed. Check free Spending. The bank will retry automatically.'
      : 'Waiting for the full amount. Keep it free in Spending.';
  if (b.stage === 'cancelled') return 'Cancelled · any reserve released';
  if (b.stage === 'cancelling') return 'Checking the release';
  return due ? 'Payment unconfirmed. The bank is checking. Don’t send a second payment.' : 'Checking the reserve with the bank.';
}

function Ready({
  moveKey,
  amount,
  spend,
}: {
  moveKey: string;
  amount: string;
  spend: NonNullable<ReturnType<typeof paydayLimit>>;
}): JSX.Element {
  const plug = usePlug();
  const trading = useLive(spend.trading);
  const current = payable(amount, trading);
  const [review, show] = useState<MoneyReviewed | null>(null);
  // A rising limit cannot enlarge a review. A falling one must be reviewed again.
  const selected = review?.preview.amount ?? current;
  const usable = current !== null && selected !== null && cmp(selected, current) <= 0;
  const [words, tell] = useState('');
  const [busy, wait] = useState(false);
  const [sent, done] = useState(false);
  const active = useRef(false);
  async function act() {
    if (active.current || sent) return;
    active.current = true;
    wait(true);
    try {
      if (!usable || selected === null || !spend.mayLeave(selected)) {
        show(null);
        tell('This much can’t safely leave trading right now. Check your open trades.');
        return;
      }
      if (!review) {
        const r = await plug.money!.review({
          do: 'move',
          from: 'trading',
          to: 'spending',
          asset: 'USDC',
          amount: selected,
          payday: moveKey,
        });
        if ('refused' in r) {
          tell(r.words);
          return;
        }
        if (r.must.length) {
          tell('Check the earlier move in Money before trying again.');
          return;
        }
        show(r);
        tell('');
      } else {
        show(null);
        const result = await plug.money!.send(review);
        done(result.result !== 'refused');
        tell(result.result === 'accepted' ? 'Check progress in Money. It’s spendable once the bank confirms.' : result.words);
      }
    } catch {
      tell('The move couldn’t be confirmed. Check Money before trying again.');
    } finally {
      wait(false);
      active.current = false;
    }
  }
  const shown = useCovered(review?.words ?? words);
  return (
    <div className="pd-check">
      <p>
        This week · <Money n={amount} /> including fees
      </p>
      {usable && selected !== null && cmp(selected, amount) < 0 && !sent ? (
        <p>
          Review <Money n={selected} /> now. The other <Money n={sub(amount, selected)} /> stays in trading. This closes the week.
        </p>
      ) : null}
      {review && review.preview.fee !== null ? (
        <p>
          Fee included · <Money n={review.preview.fee} />
          {review.preview.arrives != null ? (
            <>
              <br />
              To Spending · <Money n={review.preview.arrives} />
            </>
          ) : null}
        </p>
      ) : null}
      <p role="status">{shown}</p>
      {!usable && !sent ? (
        <>
          <p>{(trading.is === 'known' && trading.value?.words) || 'Check what can safely leave trading now.'}</p>
          {review ? (
            <button type="button" onClick={() => show(null)}>
              Check again
            </button>
          ) : null}
        </>
      ) : null}
      {!sent && usable ? (
        <div className="pd-grid">
          {review ? (
            <button type="button" disabled={busy} onClick={() => show(null)}>
              Back
            </button>
          ) : null}
          <button type="button" disabled={busy} onClick={() => void act()}>
            {busy ? 'Checking…' : review ? 'Move to Spending' : 'Review payday'}
          </button>
        </div>
      ) : null}
    </div>
  );
}
