import { dayDate, clockTime } from '../../../../shared/time.ts';
import { lazy, Suspense, useState, type JSX, type ReactNode } from 'react';
import { NOT_YET } from '../../../base/known.ts';
import { useLive } from '../../../base/use-live.ts';
import { useCovered } from '../../../base/veil.ts';
import type { Known, Live } from '../../../plug.ts';
import type { PaydayPlan } from '../../../plug/payday.ts';
import { cash, useKnown, usePlug } from '../../columns/kit.tsx';
import { figureOf, leftOver, moneyOf, readyOf, type Told, type UnderWay } from './first.ts';
import { underWay, useFollowed } from './on-its-way.tsx';
import './payday.css';

const History = lazy(() => import('./history.tsx'));

/** Under its name as long as nothing is set. */
const NOTHING_SET = 'What your wins can pay for';

/** The bank lists open bills first, earliest due first. Read its reservation without taking it off Spending again. */
export function paydayLine(current: Known<PaydayPlan>, now: number, left?: Told, halted = false, going?: UnderWay): string {
  if (current.is !== 'known') return current.is === 'old' ? 'Checking payday…' : NOTHING_SET;
  if (!current.value.weekly) return NOTHING_SET;
  const { bills = [], moves, rule } = current.value;
  const frozen = bills.find((b) => b.stage === 'cancelling' && b.releaseFrozen);
  if (frozen) return frozen.name + ' · stopped · held until you unfreeze';
  const late = bills.find((bill) => !['cancelled', 'paid'].includes(bill.stage) && Date.parse(bill.dueAt) <= now);
  if (late) {
    if (late.pause === 'unknown') return late.name + ' · checking account';
    if (late.pause === 'paused') return late.name + ' · account frozen';
    if (late.pause) return late.name + ' · review missed payment';
    if (late.stage === 'cancelling') return late.name + ' · checking release';
    if (late.stage === 'waiting') return late.name + ' · past due';
    if (late.leavesAt && Date.parse(late.leavesAt) > now) return late.name + ' · leaves at ' + late.leavesAt.slice(11, 16) + ' UTC';
    return late.name + ' · awaiting receipt';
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
    return halted ? 'Payday waits, account frozen' : left?.covers ? 'Covers ' + left.covers + ', once you say yes' : 'Review payday';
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
  return Boolean(plug.mode === 'practice' && plug.editPayday && (plug.readPayHistory || plug.payFills) && plan?.weekly);
}
function Now({ from }: { from: Live<PaydayPlan> }): JSX.Element {
  const current = useLive(from);
  const plug = usePlug();
  const halted = useKnown(plug.person?.standing)?.is === 'frozen';
  const followed = useFollowed();
  const spending = useLive(plug.spend?.now ?? NOT_YET);
  const trading = useLive(plug.spend?.trading ?? NOT_YET);
  const left = current.is === 'known' ? leftOver(moneyOf(current.value, spending, trading), current.value.bills) : undefined;
  const now = Date.now();
  const first =
    current.is === 'known' && current.value.weekly
      ? current.value.bills?.find((b) => !['cancelled', 'paid'].includes(b.stage) && Date.parse(b.dueAt) <= now)
      : undefined;
  const at = first?.leavesAt ? Date.parse(first.leavesAt) : 0;
  const line =
    first?.stage === 'reserved' && !first.pause && at > now
      ? first.name + ' · leaves ' + dayDate(at) + ', ' + clockTime(at)
      : paydayLine(
          current,
          now,
          left,
          halted,
          underWay(followed, current.is === 'known' ? readyOf(current.value).move?.moveKey : undefined),
        );
  return <span>{useCovered(line)} ›</span>;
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
