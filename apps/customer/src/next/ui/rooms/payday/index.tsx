import { lazy, Suspense, useState, type JSX, type ReactNode } from 'react';
import { billsInPayday } from '../../../base/bill-asked.ts';
import { noBetter } from '../../../base/cents.ts';
import { billTime } from '../../../base/bill-goes.ts';
import { billGoes } from '../../../base/bill-due.ts';
import { NOT_YET } from '../../../base/known.ts';
import { useLive } from '../../../base/use-live.ts';
import { useCovered } from '../../../base/veil.ts';
import type { Known, Live } from '../../../plug.ts';
import type { PaydayPlan } from '../../../plug/payday.ts';
import { paydayTo } from '../../../base/payday-bills.ts';
import type { Dec } from '../../../plug.ts';
import { useKnown, usePlug } from '../../columns/kit.tsx';
import { cash } from '../../columns/figure.ts';
import { figureOf, leftOver, moneyOf, readyOf, type Told, type UnderWay } from './first.ts';
import { useFollowed, useUnderWay, useWalletFee } from './on-its-way.tsx';
import './payday.css';

const ReadyNow = lazy(() => import('./ready.tsx').then((m) => ({ default: m.ReadyNow })));
const History = lazy(() => import('./history.tsx'));

/** Under its name as long as nothing is set. */
const NOTHING_SET = 'What your wins can pay for';

/** The bank lists open bills first, earliest due first. Read its reservation without taking it off Spending again. */
export function paydayLine(
  current: Known<PaydayPlan>,
  now: number,
  left?: Told,
  halted = false,
  going?: UnderWay,
  ready?: Dec | null,
): string {
  if (current.is !== 'known') return current.is === 'old' ? 'Checking payday…' : NOTHING_SET;
  if (!current.value.weekly) return NOTHING_SET;
  const { bills = [], moves, rule } = current.value;
  // One that asks for a yes or a no comes before all that takes care of itself.
  for (const bill of bills) if (billGoes(bill, now, halted).is === 'asks') return bill.name + ' · review missed payment';
  for (const bill of bills) {
    const goes = billGoes(bill, now, halted);
    if (goes.is === 'ending' && goes.held) return bill.name + ' · stopped · held until you unfreeze';
  }
  const late = bills.find((bill) => billGoes(bill, now, halted).is !== 'over' && Date.parse(bill.dueAt) <= now);
  if (late) {
    const goes = billGoes(late, now, halted);
    if (goes.is === 'unsure') return late.name + ' · checking account';
    if (goes.is === 'paused') return late.name + ' · account frozen';
    if (goes.is === 'ending') return late.name + ' · checking release';
    if (goes.is === 'leaves' && !goes.set) return late.name + ' · past due';
    if (goes.is === 'leaves' && !goes.due) return late.name + ' · leaves from ' + billTime(goes.from);
    return late.name + (goes.is === 'sent' ? ' · awaiting receipt' : goes.is === 'going' ? ' · being checked' : ' · due now');
  }
  if (
    moves.some(
      (m) =>
        m.source === 'rule' &&
        m.status === 'prepared' &&
        (rule?.earnings === 'share' ||
          rule?.earnings === 'fixed' ||
          (rule?.earnings === 'legacy' && !!m.owner && rule.earningOwner?.toLowerCase() === m.owner.toLowerCase())),
    )
  ) {
    if (going) return going.words;
    return halted
      ? 'Payday waits, account frozen'
      : ready
        ? `${cash(noBetter(ready))} ready`
        : left?.covers
          ? 'Covers ' + left.covers + ', once you confirm'
          : 'Review payday';
  }
  // A bill without its money needs somebody. One that is set aside needs nobody.
  const waiting = bills.find((bill) => bill.stage === 'waiting');
  if (waiting) return waiting.name + (left?.missing ? ' · ' + figureOf(left) + ' still missing' : ' · not set aside yet');
  const held = bills.find((bill) => bill.stage === 'reserved');
  if (held) return held.name + ' · ' + cash(held.amount) + ' set aside';
  const asked = bills.find((bill) => bill.stage === 'checking');
  if (asked) return asked.name + ' · being checked';
  return NOTHING_SET;
}

export function useBillsInPayday() {
  const plug = usePlug();
  const plan = useKnown(plug.payPlan);
  return billsInPayday(plug, plan?.weekly);
}
function Now({ from }: { from: Live<PaydayPlan> }): JSX.Element {
  const current = useLive(from);
  const plug = usePlug();
  const halted = useKnown(plug.person?.standing)?.is === 'frozen';
  const going = useUnderWay(current.is === 'known' ? readyOf(current.value).move?.moveKey : undefined);
  const spending = useLive(plug.spend?.now ?? NOT_YET);
  const trading = useLive(plug.spend?.trading ?? NOT_YET);
  const fee = useWalletFee();
  const money = current.is === 'known' ? moneyOf(current.value, spending, trading, halted, fee) : undefined;
  const left = money && current.is === 'known' ? leftOver(money, current.value.bills) : undefined;
  const now = Date.now();
  const line = paydayLine(current, now, left, halted, going, money?.to === 'wallet' ? money.fromPayday : undefined);
  return <span>{useCovered(line)} ›</span>;
}

/** The press itself, where the room is opened: nobody has to look for their payday behind a line. The phone puts it near the top of Money itself. */
export function PaydayReady({ on: On }: { on: Glass }): JSX.Element | null {
  const plug = usePlug(),
    plan = useKnown(plug.payPlan),
    followed = useFollowed();
  if (plug.mode !== 'practice' || !plan?.weekly || paydayTo(plan) !== 'wallet' || (!readyOf(plan).may && !followed?.length)) return null;
  return (
    <On className="pd-pane" label="Payday">
      <Suspense fallback={null}>
        <ReadyNow plan={plan} />
      </Suspense>
    </On>
  );
}

type Glass = (of: { className?: string; label?: string; children?: ReactNode }) => JSX.Element;
/** `on`: the glass of the screen it stands in, so that it is a part of Money like those beside it. */
export function Payday({ inline = false, on: On }: { inline?: boolean; on: Glass }): JSX.Element | null {
  const plug = usePlug();
  const scope = useKnown(plug.noticeScope);
  const [show, set] = useState(false);
  if (!plug.readPayHistory && !plug.payFills) return null;
  const label = (
    <>
      <strong>Pay yourself</strong>
      {plug.mode === 'practice' && plug.payPlan && plug.editPayday ? <Now from={plug.payPlan} /> : <span>{NOTHING_SET} ›</span>}
    </>
  );
  if (inline)
    return (
      <On className="pd-pane" label="Pay yourself">
        <details className="pd-inline" onToggle={(e) => set(e.currentTarget.open)}>
          <summary className="pd-start">{label}</summary>
          {show ? (
            <Suspense fallback={<span>Opening…</span>}>
              <History key={scope} inline close={() => set(false)} />
            </Suspense>
          ) : null}
        </details>
      </On>
    );
  return (
    <>
      {show ? null : <PaydayReady on={On} />}
      <On className="pd-pane">
        <button type="button" className="pd-start" aria-haspopup="dialog" onClick={() => set(true)}>
          {label}
        </button>
      </On>
      {show ? (
        <Suspense fallback={<span>Opening…</span>}>
          <History key={scope} close={() => set(false)} />
        </Suspense>
      ) : null}
    </>
  );
}
