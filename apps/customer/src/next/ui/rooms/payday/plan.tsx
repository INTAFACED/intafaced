import { Fragment, useImperativeHandle, useRef, useState, type JSX, type ReactNode } from 'react';
import { clockTime } from '../../../../shared/time.ts';
import { billSays, billTime, sameMiss } from '../../../base/bill-goes.ts';
import { billGoes } from '../../../base/bill-due.ts';
import { cmp, isDec, isZero, sub } from '../../../base/dec.ts';
import { useLive } from '../../../base/use-live.ts';
import { useCovered } from '../../../base/veil.ts';
import { NOT_YET } from '../../../base/known.ts';
import type { MoneyReviewed } from '../../../plug/money.ts';
import { paydayLimit, paydayTo, payable } from '../../../base/payday-bills.ts';
import type { BillEstimate, DueBill, PaydayEdit, PaydayPlan } from '../../../plug/payday.ts';
import { Sign, useKnown, usePlug } from '../../columns/kit.tsx';
import { useAmount } from '../../columns/which-number.tsx';
import { BankLine, BillAccount, useBankDesk, type BillForm } from './bill-account.tsx';
import { ReceiptNo } from '../family.tsx';
import { OnItsWay, useFollowed, useUnderWay, useWalletFee } from './on-its-way.tsx';
import { ReadyNow, ThisWeek } from './ready.tsx';
import { comesIn, dayOf, leftOver, moneyOf, promised, readyOf, walletAlone } from './first.ts';
import { MissedPayment, SkipWeek } from './missed.tsx';
import { Opens, Row, Spread, Three } from './row.tsx';
import { Dollars, ReviewMoney as Money } from './report.tsx';
import { aboveBillLimit, Delay, type BillDraft, type Setup } from './setup.tsx';

/** What is asked back before it is saved. */
type Asked = Exclude<PaydayEdit, { kind: 'skip' | 'early' }>;
type SetupProps = { setup?: Setup | undefined };
/** What this sheet can say about the week. `none`: there is no weekly payday for whoever looks. */
export type Week = { is: 'none' } | { is: 'loading' | 'unread' } | { is: 'known' | 'old'; plan: PaydayPlan };
export function useWeek(): Week {
  const plug = usePlug(),
    offered = plug.mode === 'practice' && !!plug.payPlan && !!plug.editPayday,
    current = useLive(plug.payPlan ?? NOT_YET),
    who = useKnown(plug.who);
  if (!offered) return { is: 'none' };
  if ('value' in current)
    return !current.value.weekly ? { is: 'none' } : { is: current.is === 'old' ? 'old' : 'known', plan: current.value };
  if (who?.as !== 'person') return { is: 'none' };
  return { is: current.is === 'loading' ? 'loading' : 'unread' };
}
/** While the account is frozen nothing leaves trading, so no payday is offered. */
export const useHalted = (): boolean => useKnown(usePlug().person?.standing)?.is === 'frozen';
const WAITS = {
  loading: 'Reading your Friday and your bills…',
  unread: 'Your Friday and your bills can’t be read right now. What is set aside stays set aside.',
};
export function PracticePlan({ setup, inline = false }: SetupProps & { inline?: boolean }): JSX.Element | null {
  const week = useWeek();
  if (week.is === 'none') return null;
  if (!('plan' in week))
    return (
      <p className="pd-waits" role="status">
        {WAITS[week.is]}
      </p>
    );
  // The same sheet while the bank is asked again: what somebody has typed or is about to confirm stays where it is.
  return <Plan plan={week.plan} setup={setup} inline={inline} asking={week.is === 'old'} />;
}

const sameName = (a: DueBill, b: DueBill) => a.name.trim().toLowerCase() === b.name.trim().toLowerCase();
function Plan({ plan, setup, asking, inline }: { plan: PaydayPlan; asking: boolean; inline: boolean } & SetupProps): JSX.Element {
  const plug = usePlug();
  const halted = useHalted();
  const desk = useBankDesk();
  const reminders = useKnown(plug.bills);
  const reminderError = useKnown(plug.safeMoney?.saveError);
  const [generation, bump] = useState(0);
  const [cap, type] = useState('');
  const [basis, choose] = useState<'fixed' | 'share'>('share');
  const [name, label] = useState('');
  const [amount, setAmount] = useState('');
  const friday$ = useAmount(cap, type, basis === 'fixed' ? {} : { counts: null });
  const bill$ = useAmount(amount, setAmount);
  const [day, date] = useState('');
  const [ask, review] = useState<Asked | null>(null);
  const [estimate, setEstimate] = useState<BillEstimate | null | undefined>();
  const estimating = useRef('');
  const [busy, wait] = useState(false);
  const [status, tell] = useState('');
  const [stopping, stop] = useState<string | null>(null);
  // Where the last press was: its question and its answer stand there.
  const [spot, stand] = useState<string>('friday');
  const saving = useRef(false);
  const friday = useRef<HTMLDetailsElement>(null);
  const bill = useRef<HTMLDetailsElement>(null);
  const form = useRef<BillForm>(null);
  useImperativeHandle(setup, () => (draft: BillDraft) => {
    if (ask || saving.current || form.current?.held()) return 'Finish the open review below first.';
    if (!friday.current || !bill.current) return 'Check the current plan before making changes.';
    choose(draft.rule === 'percent' ? 'share' : 'fixed');
    type(draft.amount);
    bump((n) => n + 1);
    label(draft.name);
    setAmount(draft.rent);
    date(draft.date);
    stop(null);
    stand('friday');
    tell('Draft only. Confirm Friday and the one bill separately. Starting cash and the fee were estimates.');
    friday.current.open = true;
    bill.current.open = true;
    friday.current.scrollIntoView?.({ block: 'start' });
    return null;
  });
  const currentBill = plan.bills?.find((b) => b.id === stopping);
  const updated = currentBill && (currentBill.stage === 'cancelled' || currentBill.stage === 'cancelling' || currentBill.stage === 'paid');
  const { rule } = plan;
  const { move: pending, may: ready } = readyOf(plan);
  const spending = useLive(plug.spend?.now ?? NOT_YET);
  const trading = useLive(plug.spend?.trading ?? NOT_YET);
  const isWallet = paydayTo(plan) === 'wallet';
  const money = moneyOf(plan, spending, trading, halted, useWalletFee());
  // The bank says it where there is one. Where none is connected, their own money does.
  const onlyWallet = desk.is ? !!desk.is.home.onlyWallet : walletAlone(plan, spending);
  const source = pending?.owner ?? rule?.earningOwner;
  const spend = paydayLimit(plug);
  const followed = useFollowed();
  const going = useUnderWay(pending?.moveKey);
  const ok = isDec(cap) && cmp(cap, '0') > 0 && (basis === 'fixed' || cmp(cap, '100') <= 0);
  const canReserve =
    name.trim() !== '' &&
    /^\d+(?:\.\d{1,2})?$/.test(amount) &&
    isDec(amount) &&
    cmp(amount, '0') > 0 &&
    !aboveBillLimit(amount) &&
    Date.parse(day + 'T00:00:00Z') > Date.now();
  async function save(change: PaydayEdit) {
    if (saving.current || asking) return;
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
      tell(
        change.kind === 'early'
          ? 'Nothing was prepared. Check your Friday, then try again.'
          : 'The bank didn’t confirm. Check the list, then retry here with the same request.',
      );
      return;
    }
    review(null);
    // On the phone the press that moves it stands at the top of Money, above this sheet.
    if (change.kind === 'early') return tell(inline ? 'Ready. Move it at the top of Money.' : '');
    if (change.kind === 'bill' && change.action === 'cancel') stop(change.id);
    if (typeof saved === 'object' && 'paid' in saved) {
      tell('Already paid to a made-up company. It can’t be cancelled any more. Receipt · ' + saved.paid);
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
      tell(REFUSED.controls);
      return;
    }
    if (saved === 'releasing') {
      tell('Cancellation requested. Check Spending again when the bank confirms the release.');
      return;
    }
    tell(change.kind === 'bill' && change.action === 'cancel' ? 'Cancelled. Checking Spending.' : 'Saved. Reading the latest amounts.');
    if (change.kind === 'bill' && change.action === 'reserve') {
      label('');
      setAmount('');
      date('');
    }
  }
  const start = (change: Asked) => {
    stop(null);
    tell('');
    stand(change.kind === 'wallet' ? 'wallet' : change.kind === 'rule' ? 'friday' : change.action === 'cancel' ? change.id : 'bill');
    review(change);
    if (change.kind === 'bill' && change.action === 'reserve' && plug.previewBill) {
      setEstimate(undefined);
      estimating.current = change.id;
      void plug
        .previewBill(change)
        .catch(() => null)
        .then((result) => {
          if (estimating.current === change.id) setEstimate(result);
        });
    }
  };
  const checkingDay = ask?.kind === 'bill' && ask.action === 'reserve' && !!plug.previewBill;
  const awaitingDay = checkingDay && (estimate?.id !== ask.id || !!estimate.refused);
  const open = plan.bills ?? [],
    // What they called off is out of the way. The one they call off now keeps its place, with its answer.
    // So does the newest month of a bill that still comes every month: its ways to skip and to stop stand there.
    orders = desk.is?.home.orders ?? [],
    runsOn = (id: string): boolean => {
      const one = orders.find((o) => o.id === id);
      return !!one?.monthly && !one.monthly.stopped && !orders.some((o) => o.plan === one.plan && Number(o.dueMs) > Number(one.dueMs));
    },
    off = open.filter((b) => b.stage === 'cancelled' && b.id !== stopping && b.id !== spot && !runsOn(b.id));
  const said = updated ? '' : status;
  /** The question and its answer, beside what was pressed. */
  const asked = (here: string): JSX.Element | null => {
    // A line that is gone, or that has its own questions, leaves its answer at the end of the list.
    const gone =
      !['friday', 'wallet', 'bill', 'early'].includes(spot) &&
      !open.some((b) => b.id === spot && !b.bankRouted && billGoes(b).is !== 'asks');
    const mine = spot === here || (here === 'end' && gone);
    if (!mine || (!ask && !said)) return null;
    return (
      <div className="pd-check" ref={checkingDay ? showBillReview : undefined}>
        {ask ? (
          <>
            <p>{question(ask)}</p>
            {checkingDay ? (
              awaitingDay ? (
                <p role="status">
                  {estimate?.refused
                    ? REFUSED[estimate.refused]
                    : estimate === null
                      ? 'The bank couldn’t check this date. Go back and review the bill again.'
                      : 'Checking when the bill can leave…'}
                </p>
              ) : estimate?.wait ? (
                <p role="status">{billSays({ ...estimate, stage: 'draft' })}</p>
              ) : null
            ) : null}
            <div className="pd-do">
              <button type="button" className="press quiet" disabled={busy} onClick={() => review(null)}>
                Back
              </button>
              <button type="button" className="press" disabled={busy || asking || awaitingDay} onClick={() => void save(ask)}>
                {busy || asking ? 'Checking…' : 'Confirm'}
              </button>
            </div>
          </>
        ) : null}
        {said ? <p role="status">{said}</p> : null}
      </div>
    );
  };
  const line = (b: DueBill): JSX.Element => {
    const order = desk.is?.home.orders.find((o) => o.id === b.id);
    const to = desk.is?.home.payees.find((p) => p.id === order?.payee);
    const goes = billGoes(b, Date.now(), halted);
    if (goes.is === 'asks')
      return (
        <MissedPayment
          key={b.id + goes.freeze}
          bill={b}
          bankAway={!!(b.bankRouted && desk.is?.home.unavailable)}
          account={b.bankRouted ? order?.payee : undefined}
          recipient={
            b.bankRouted
              ? to && order && sameMiss(b, order)
                ? to.name + ' · •••• ' + to.tail + (order.reference ? ' · ' + order.reference : '')
                : null
              : 'A made-up company'
          }
          refresh={desk.again}
        />
      );
    if (b.bankRouted)
      return (
        <Row key={b.id} at={b.dueAt} name={b.name} amount={b.amount}>
          {order?.leftMs && Math.abs(Number(order.leftMs) - Date.parse(b.dueAt)) < 120_000 ? null : <p>Due {clockTime(b.dueAt)}</p>}
          {order && desk.is ? (
            <BankLine
              desk={desk.is}
              order={order}
              refresh={desk.again}
              frozen={halted}
              again={
                halted || open.some((x) => x.stage !== 'cancelled' && sameName(x, b) && Date.parse(x.dueAt) > Date.parse(b.dueAt))
                  ? undefined
                  : {
                      label: b.name,
                      fill(next) {
                        form.current?.fill(next);
                        if (!bill.current) return;
                        bill.current.open = true;
                        bill.current.scrollIntoView?.({ block: 'start' });
                      },
                    }
              }
            />
          ) : (
            <p>Waiting for the bank receipt. Don’t pay again.</p>
          )}
        </Row>
      );
    return (
      <Fragment key={b.id}>
        <Row
          at={b.dueAt}
          name={b.name}
          amount={b.amount}
          act={
            ['waiting', 'reserved', 'checking'].includes(b.stage) ? (
              <button
                type="button"
                className="press quiet"
                disabled={!!ask}
                onClick={() => start({ kind: 'bill', action: 'cancel', id: b.id, name: b.name, amount: b.amount, dueAt: b.dueAt })}
              >
                Cancel bill
              </button>
            ) : null
          }
        >
          <p>
            {b.stage === 'paid' && b.receipt ? (
              <>
                Paid to a made-up company · <ReceiptNo of={b.receipt} name="receipt" />
              </>
            ) : (
              billWords(b, Date.now(), halted)
            )}
          </p>
        </Row>
        {asked(b.id)}
      </Fragment>
    );
  };
  const others = pending || !rule || rule.earnings === 'paused' ? [] : (plan.paydayWallets ?? []).filter((w) => w !== source);
  const wallets =
    rule && rule.earnings !== 'paused' ? (
      <>
        {plan.paydayUnread ? (
          <p role="status">
            {source && plan.paydayWallets?.length
              ? 'This wallet is no longer available. Choose another wallet to check this week.'
              : 'We couldn’t read all your trading results. We’ll check again before preparing a payday.'}
          </p>
        ) : null}
        {source ? (
          <p>
            {source.startsWith('0x') ? 'Paid from your trading wallet' : 'Pay from'} <bdi title={source}>{brief(source)}</bdi>
          </p>
        ) : null}
        {others.map((owner) => (
          <button
            type="button"
            className="press quiet pd-long"
            key={owner}
            disabled={!!ask}
            onClick={() => start({ kind: 'wallet', owner, weekday: rule.weekday, cap: rule.cap, earnings: rule.earnings ?? 'legacy' })}
          >
            Pay from {brief(owner)}
          </button>
        ))}
        {asked('wallet')}
      </>
    ) : null;
  return (
    <section className="pd-plan" aria-label="Weekly payday">
      <Three
        of={[
          ['Comes in', comesIn(plan, money, going)],
          ['Promised', promised(plan.bills, reminders?.length)],
          ['Left for you', leftOver(money, plan.bills)],
        ]}
      />
      <Spread of={money} bills={plan.bills} />
      {isWallet ? (
        // On the phone the press stands at the top of Money already, so only leaving the week out is left here.
        inline ? (
          pending && rule && !going ? (
            <SkipWeek key={'skip:' + pending.moveKey} week={pending} rule={rule} />
          ) : null
        ) : (
          <ReadyNow plan={plan}>{pending && rule ? <SkipWeek week={pending} rule={rule} /> : null}</ReadyNow>
        )
      ) : spend && plug.money ? (
        <>
          <OnItsWay of={followed} />
          {pending && rule && halted && !going ? (
            <div className="pd-check pd-ready">
              <Row name="This week’s payday" when={<Sign of="in" />} amount={pending.amount} brief>
                <p>Your account is frozen, so nothing leaves trading. It waits here until you open it.</p>
              </Row>
            </div>
          ) : pending && rule && ready ? (
            <Ready
              spend={spend}
              key={pending.moveKey}
              moveKey={pending.moveKey}
              amount={pending.amount}
              going={!!going}
              follows={(move) => !!followed?.some((m) => m.id === move)}
            >
              <SkipWeek week={pending} rule={rule} />
            </Ready>
          ) : pending && rule && !going ? (
            <SkipWeek key={'skip:' + pending.moveKey} week={pending} rule={rule} />
          ) : null}
        </>
      ) : null}
      {isWallet &&
      !pending &&
      !halted &&
      !ask &&
      plan.early &&
      !plan.paydayUnread &&
      (rule?.earnings === 'share' || rule?.earnings === 'fixed') ? (
        <ThisWeek
          amount={plan.early.amount}
          off={busy || asking}
          press={() => {
            tell('');
            stand('early');
            void save({ kind: 'early', weekday: rule.weekday, cap: rule.cap, earnings: rule.earnings! });
          }}
        />
      ) : null}
      {asked('early')}
      {plan.paydayUnread && wallets ? <div className="pd-check">{wallets}</div> : null}
      <div className="pd-list">
        {spend && plug.money ? (
          <Opens
            box={friday}
            mark={<Sign of="clock" />}
            name={rule ? 'Change my Friday' : 'Choose my Friday'}
            under={
              rule ? (
                <Friday rule={rule} />
              ) : isWallet ? (
                'Each Friday, one press brings your share into your wallet.'
              ) : (
                'Each Friday, confirm the transfer from your gains to Spending.'
              )
            }
          >
            <p>
              Only net wins above the last high count. A loss has to be earned back first.{' '}
              {isWallet
                ? 'Nothing moves until you press, and what you don’t press stays ready.'
                : 'You review each move to Spending, including the fee.'}
              {rule?.rewardedHigh !== undefined && rule.earnings !== 'paused' ? (
                <>
                  {' '}
                  <Dollars n={rule.rewardedHigh} /> of gains already counted.
                </>
              ) : null}
            </p>
            {rule?.earnings === 'legacy' ? (
              <p>Your earlier cap includes the fee. All wallets now count together, after trading fees and losses.</p>
            ) : null}
            <div className="pd-grid friday">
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
                <input disabled={!!ask} {...friday$.field} />
              </label>
              <button
                type="button"
                className="press"
                disabled={!!ask || !ok}
                onClick={() => start({ kind: 'rule', weekday: 'friday', earnings: basis, cap })}
              >
                Set my Friday
              </button>
            </div>
            {friday$.which}
            {asked('friday')}
            {plan.paydayUnread ? null : wallets}
            {rule && rule.earnings !== 'paused' && rule.earnings !== 'legacy' ? (
              <div className="pd-do">
                <small>Bills you have set aside keep their dates.</small>
                <button
                  type="button"
                  className="press quiet"
                  disabled={!!ask}
                  onClick={() => start({ kind: 'rule', weekday: 'friday', earnings: 'paused', cap: rule.cap })}
                >
                  Pause payday
                </button>
              </div>
            ) : null}
          </Opens>
        ) : null}
        {desk.is?.home.unavailable ? (
          <p role="status">The bank is unavailable. You can still cancel payments that haven’t been sent.</p>
        ) : null}
        {plan.bills ? null : <p>Your bills can’t be read right now. What is set aside stays set aside.</p>}
        {open.filter((b) => !off.includes(b)).map(line)}
        {off.length ? (
          <details className="pd-off">
            <summary>{off.length} cancelled</summary>
            {off.map(line)}
          </details>
        ) : null}
        {reminders?.map((r) => (
          <Row
            key={'reminder:' + r.id}
            at={r.dueAt}
            when={<b>{r.dueDays} days</b>}
            name={r.name}
            amount={r.amount}
            act={
              <button
                type="button"
                className="press quiet"
                disabled={!!ask || busy}
                onClick={() => {
                  const list = plug.bills?.read();
                  if (list?.is === 'known') plug.bills?.set(list.value.filter((b) => b.id !== r.id));
                }}
              >
                Remove reminder
              </button>
            }
          >
            <p>Reminder only. No money has been set aside or sent.</p>
          </Row>
        ))}
        {reminderError ? <p role="alert">{reminderError}</p> : null}
        {asked('end')}
        {asking ? (
          <p className="pd-waits" role="status">
            Asking the bank again. Nothing can be changed until it answers.
          </p>
        ) : null}
        {/* A bill is set aside in Spending. Whoever pays from the wallet alone pays one in Pay, and nothing waits here for it. */}
        {onlyWallet ? (
          plan.dollarsIn === 'wallet' ? (
            <p className="pd-waits">Bills are only set aside from Spending. You spend from your own wallet.</p>
          ) : null
        ) : (
          <Opens box={bill} mark={<Plus />} name="Set aside a bill" under="Check when it can leave. You can cancel before it goes.">
            {desk.is?.home.unavailable ? (
              <p>New bank payments will be available when the bank is back.</p>
            ) : desk.is?.open ? (
              <BillAccount
                key={generation}
                form={form}
                desk={desk.is}
                listed={open}
                seed={{ label: name, amount, day }}
                refresh={desk.again}
                blocked={!!ask || busy || !!desk.lost}
              />
            ) : (desk.is === undefined && plug.more) || open.some((b) => b.bankRouted) ? (
              <p>
                {desk.is
                  ? 'The bank takes no new bills right now. Those on the list stay as they are.'
                  : desk.lost && money.inHand && isZero(money.inHand)
                    ? 'Bills are paid from Spending, and nothing is there yet. Move dollars in, then set one aside.'
                    : 'Checking your bank…'}
              </p>
            ) : (
              <>
                <div className="pd-grid bill">
                  <label>
                    Bill name
                    <input disabled={!!ask} value={name} maxLength={60} onChange={(e) => label(e.target.value)} />
                  </label>
                  <label>
                    Bill in dollars
                    <input disabled={!!ask} {...bill$.field} />
                  </label>
                  <label>
                    Due date (UTC)
                    <input disabled={!!ask} type="date" value={day} onChange={(e) => date(e.target.value)} />
                  </label>
                  <button
                    type="button"
                    className="press"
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
                {bill$.which}
                {!checkingDay ? (
                  <>
                    <Delay amount={amount} date={day} />
                    <p>No bank is connected here, so it goes to a made-up company. Nobody real is paid.</p>
                  </>
                ) : null}
              </>
            )}
            {asked('bill')}
          </Opens>
        )}
      </div>
    </section>
  );
}
/** An address by its two ends. Before anything is changed the question shows the whole of it. */
const brief = (owner: string): string => (/^0x[0-9a-f]{40}$/i.test(owner) ? `${owner.slice(0, 6)}…${owner.slice(-4)}` : owner);
const Plus = (): JSX.Element => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M8 3v10M3 8h10" />
  </svg>
);
function Friday({ rule }: { rule: NonNullable<PaydayPlan['rule']> }): JSX.Element {
  if (rule.earnings === 'paused') return <>Paused. Your bills keep their dates.</>;
  return (
    <>
      Every {rule.weekday.charAt(0).toUpperCase() + rule.weekday.slice(1)},{' '}
      {rule.earnings === 'share' ? (
        <>{rule.cap}% of new wins</>
      ) : (
        <>
          up to <Money n={rule.cap} />
        </>
      )}
      . Next on {dayOf(rule.nextRunAt)}, {clockTime(rule.nextRunAt)}.
    </>
  );
}
const REFUSED = {
  controls: 'This bill is above your extra-checks allowance. Review your limits before trying again.',
  day: 'That’s more than can be set aside for bills in one day. Choose a smaller amount.',
  locked: 'The bank’s security lock is on. Try again when it lifts.',
  frozen: 'Your account is frozen. Try again after you unfreeze it.',
  spending: 'Bills are paid from Spending, and you have none yet. Nothing was set aside.',
  date: 'Check the bill name and amount. Choose a future date within the next 366 days.',
};
// Keep the question and both buttons above the phone’s bottom bar.
function showBillReview(el: HTMLDivElement | null) {
  el?.scrollIntoView?.({ block: 'center', behavior: 'instant' });
}
function question(ask: Asked): JSX.Element {
  if (ask.kind === 'wallet')
    return (
      <>
        Use <bdi>{ask.owner}</bdi> for this payday and future weeks? Your schedule and earnings stay the same. No money moves now.
      </>
    );
  if (ask.kind === 'rule')
    return ask.earnings === 'paused' ? (
      <>Pause future Fridays? Existing bills keep their dates.</>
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
    );
  if (ask.action === 'reserve')
    return (
      <>
        Set aside <Money n={ask.amount} /> for {ask.name} and pay it to a made-up company by itself? Due {billTime(Date.parse(ask.dueAt))}.
      </>
    );
  return (
    <>
      Cancel {ask.name}, <Money n={ask.amount} />, due {billTime(Date.parse(ask.dueAt))}?
    </>
  );
}

const FROZEN_BILL = 'This bill won’t be paid. The money stays set aside until you unfreeze.';
export const billWords = (b: DueBill, now = Date.now(), frozen = false): string =>
  billSays(b, now, frozen) ??
  (b.stage === 'cancelled'
    ? 'Cancelled. What was set aside is free again.'
    : b.receipt
      ? 'Paid. Receipt ' + b.receipt
      : 'The bank is checking its receipt. Don’t pay it a second time.');

function Ready({
  moveKey,
  amount,
  spend,
  going,
  follows,
  children,
}: {
  moveKey: string;
  amount: string;
  spend: NonNullable<ReturnType<typeof paydayLimit>>;
  /** Money is on its way to Spending already. A review that is open stays, but nobody is asked for a second yes. */
  going: boolean;
  /** Does its own line, just above, follow this move already? */
  follows(move: string): boolean;
  /** What else can be done with this week. */
  children: ReactNode;
}): JSX.Element | null {
  const plug = usePlug();
  const trading = useLive(spend.trading);
  const current = payable(amount, trading);
  const [review, show] = useState<MoneyReviewed | null>(null);
  // A rising limit cannot enlarge a review. A falling one must be reviewed again.
  const selected = review?.preview.amount ?? current;
  const usable = current !== null && selected !== null && cmp(selected, current) <= 0;
  const [words, tell] = useState('');
  const [busy, wait] = useState(false);
  const [sent, done] = useState<string | null>(null);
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
        done(result.result === 'refused' ? null : result.move);
        tell(result.result === 'accepted' ? 'Sent. Whether it is in Spending yet can’t be read right now.' : result.words);
      }
    } catch {
      tell('The move couldn’t be confirmed. Check Money before trying again.');
    } finally {
      wait(false);
      active.current = false;
    }
  }
  const shown = useCovered(review?.words ?? words);
  if (sent ? follows(sent) : going && !review && !busy) return null;
  const back = (
    <button type="button" className="press quiet" disabled={busy} onClick={() => show(null)}>
      {usable ? 'Back' : 'Check again'}
    </button>
  );
  return (
    <div className="pd-check pd-ready">
      <Row name="This week’s payday" when={<Sign of="in" />} amount={amount} brief={!review}>
        {review || sent ? null : <p>Includes fees. Confirm to move funds from trading to Spending.</p>}
        {usable && selected !== null && cmp(selected, amount) < 0 && !sent ? (
          <p>
            Review <Money n={selected} /> now. The other <Money n={sub(amount, selected)} /> stays in trading. This closes the week.
          </p>
        ) : null}
        {review && review.preview.fee !== null ? (
          <p>
            Fee included <Money n={review.preview.fee} />
            {review.preview.arrives != null ? (
              <>
                {' · '}To Spending <Money n={review.preview.arrives} />
              </>
            ) : null}
          </p>
        ) : null}
        <p role="status">{shown}</p>
        {!usable && !sent ? <p>{(trading.is === 'known' && trading.value?.words) || 'Check what can safely leave trading now.'}</p> : null}
      </Row>
      {!sent ? (
        <div className="pd-do">
          {review ? back : children}
          {usable ? (
            <button type="button" className="press" disabled={busy} onClick={() => void act()}>
              {busy ? 'Checking…' : review ? 'Move to Spending' : 'Review payday'}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
