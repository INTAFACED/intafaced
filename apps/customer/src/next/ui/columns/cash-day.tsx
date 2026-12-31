import { useState, useSyncExternalStore, type JSX } from 'react';
import { clockTime, dayDate, utcDay } from '../../../shared/time.ts';
import { billTime, billSays } from '../../base/bill-goes.ts';
import { NOT_YET } from '../../base/known.ts';
import { checkCash } from '../../base/cash-day.ts';
import { abs, cmp, isZero, neg, sub } from '../../base/dec.ts';
import { useLive, useNow } from '../../base/use-live.ts';
import { veil } from '../../base/veil.ts';
import type { Dec, Plug } from '../../plug.ts';
import type { Money } from '../../plug/money.ts';
import { Sign, cash, usePlug } from './kit.tsx';
import './cash-day.css';

type Sources = Pick<Plug, 'payPlan'> &
  Required<Pick<Plug, 'pay' | 'person' | 'spend'>> & { money: Money; read: NonNullable<Money['cashDay']> };
function Pair({
  words,
  amount,
  change = false,
  strong = false,
}: {
  words: string;
  amount: Dec;
  change?: boolean;
  strong?: boolean;
}): JSX.Element {
  return (
    <div className={strong ? 'cash-total' : undefined}>
      <dt>{words}</dt>
      <dd>{cash(amount, change)}</dd>
    </div>
  );
}
function Entries({ money, read, spend, pay, person, payPlan }: Sources): JSX.Element {
  const time = useNow(),
    day = utcDay(time),
    from = Date.parse(day + 'T00:00:00Z'),
    to = from + 86_400_000;
  const plan = useLive(payPlan ?? NOT_YET);
  const record = useLive(read(day)),
    now = useLive(spend.now),
    send = useLive(pay.now),
    where = useLive(money.places),
    gaps = useLive(money.gaps),
    standing = useLive(person.standing);
  const all = useLive(money.activity({ from, to })),
    moves = useLive(money.activity({ from, to, what: 'money' }));
  if (record.is !== 'known')
    return (
      <p>
        {record.is === 'unknown'
          ? record.why
          : record.is === 'old'
            ? 'Today’s statement is out of date.'
            : 'Reading Spending, wallet and savings…'}
      </p>
    );
  if (now.is !== 'known' || !now.value || send.is !== 'known') return <p>Waiting for the amount you can pay now.</p>;
  if (standing.is !== 'known') return <p>Checking whether payments are paused.</p>;
  if (where.is !== 'known' || gaps.is !== 'known') return <p>Checking what’s held in Spending, wallet and savings.</p>;
  const gap = gaps.value.find(
    (g) => g.where === 'spending' || g.where === 'savings' || (g.where === 'wallet' && (!g.asset || g.asset === 'USDC')),
  );
  if (gap) return <p>{gap.words}</p>;
  if (record.value.day !== day) return <p>Reading today’s balances…</p>;
  const bank = where.value.find((p) => p.where === 'spending' && !p.aside);
  if (bank && bank.read !== 'known') return <p>Spending holds are unavailable.</p>;
  if (all.is !== 'known' || moves.is !== 'known') return <p>Waiting for today’s Activity.</p>;
  const missing = all.value.coming?.[0] ?? moves.value.coming?.[0];
  if (missing) return <p>{missing}</p>;
  if (!all.value.sums || !moves.value.sums) return <p>{all.value.gaps[0] ?? 'Waiting for today’s Activity.'}</p>;
  const entry = record.value,
    free = now.value,
    frozen = standing.value.is === 'frozen',
    stopped = !frozen && (free.stopped || send.value.stopped || send.value.off),
    checked = checkCash(entry, free, send.value, frozen, !bank || bank.day?.everything === true);
  if ('why' in checked) return <p>{checked.why}</p>;
  const { payable, held, more, promised, freeWallet } = checked,
    total = all.value.sums,
    fees = moves.value.sums.fees;
  const beside = [
    { words: 'Closed trades and sales', amount: total.closed },
    { words: 'Funding', amount: total.funding },
    { words: 'Trading fees', amount: sub(total.fees, fees) },
    { words: 'Transfer fees', amount: fees },
  ].filter((row) => !isZero(row.amount));
  const nextBill = free.bills;
  const matching =
    plan.is === 'known' && nextBill?.many === 1
      ? plan.value.bills?.filter(
          (b) => b.name === nextBill.name && Date.parse(b.dueAt) === nextBill.due && cmp(b.amount, nextBill.amount) === 0,
        )
      : null;
  const waiting = matching?.length === 1 ? billSays(matching[0]!, time, frozen) : null;
  const heldBills = bank?.stuck.find((s) => s.why === 'bills');
  const holds = bank?.stuck.filter((s) => (s.why !== 'bills' || !free.bills) && !isZero(s.amount)) ?? [];
  return (
    <>
      <p>{day} · UTC · Free cash outside trading</p>
      <dl>
        <Pair words={isZero(promised) ? 'At midnight' : 'At midnight · before wallet promises'} amount={entry.openingCash} strong />
        {entry.changes.map((line) => (
          <Pair key={line.id} words={line.words} amount={line.amount} change />
        ))}
        {!isZero(promised) ? <Pair words="Still promised in your wallet" amount={neg(promised)} change /> : null}
        <Pair words="Free cash now" amount={free.now} strong />
      </dl>
      {entry.underCent ? <p>Savings earned less than a cent today.</p> : null}
      <dl>
        <Pair words="Spending" amount={entry.spendingCash} />
        <Pair words="Wallet" amount={freeWallet} />
        <Pair words="Savings" amount={entry.savingsCash} />
        <Pair words={stopped ? 'Spending only now' : 'You can pay now'} amount={payable} strong />
        {!isZero(held) ? (
          <Pair
            words={frozen ? 'Frozen until you unfreeze' : stopped ? 'Wallet payments stopped' : 'Above the 24-hour limit'}
            amount={held}
          />
        ) : null}
      </dl>
      {more ? (
        <p>
          {cash(more.amount)} more fits from {billTime(more.from)}.
        </p>
      ) : null}
      <dl>
        {free.bills && heldBills?.parts?.length ? (
          heldBills.parts.map((p) => <Pair key={p.id} words={'Set aside · ' + p.words} amount={p.amount} />)
        ) : free.bills ? (
          <Pair
            words={
              (free.bills.many > 1 ? free.bills.many + ' bills · next ' : 'Set aside for ') +
              free.bills.name +
              ' · due ' +
              billTime(free.bills.due)
            }
            amount={free.bills.amount}
          />
        ) : null}
        {holds.map((h, i) => (
          <Pair
            key={i}
            words={h.words + (h.until ? ' · until ' + billTime(h.until) : h.why === 'card' ? ' · until settled or released' : '')}
            amount={h.amount}
          />
        ))}
        {!isZero(free.stillComing) ? <Pair words="On the way" amount={free.stillComing} /> : null}
      </dl>
      {waiting ? <p>{waiting}</p> : null}
      {entry.fromAside.length ? (
        <>
          <p>Already counted when set aside</p>
          <dl>
            {entry.fromAside.map((line) => (
              <Pair key={line.id} words={line.words} amount={abs(line.amount)} />
            ))}
          </dl>
        </>
      ) : null}
      {beside.length ? (
        <>
          <p>Separate from the cash sum</p>
          <dl>
            {beside.map((row) => (
              <Pair key={row.words} {...row} change />
            ))}
          </dl>
        </>
      ) : null}
      {total.missingFees || total.blind?.length ? <p>Only known fees and gains are shown.</p> : null}
      <p>
        Wallet and savings through {dayDate(entry.through, 'UTC')}, {clockTime(entry.through, 'UTC', { seconds: true })}
      </p>
    </>
  );
}
export function CashDay(): JSX.Element | null {
  const { money, spend, pay, person, borrowed, replayAt, payPlan } = usePlug();
  const hidden = useSyncExternalStore(veil.watch, veil.on);
  if (hidden || borrowed || replayAt !== undefined || !money?.cashDay || !spend || !pay || !person) return null;
  return <Disclosure {...(payPlan ? { payPlan } : {})} money={money} read={money.cashDay} pay={pay} spend={spend} person={person} />;
}
function Disclosure(sources: Sources): JSX.Element {
  const [open, set] = useState(false);
  return (
    <details className="cash-day" onToggle={(e) => set(e.currentTarget.open)}>
      <summary>
        Why did my cash change today?
        <Sign of="go" />
      </summary>
      {open ? <Entries {...sources} /> : null}
    </details>
  );
}
