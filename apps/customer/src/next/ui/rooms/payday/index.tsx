import { lazy, Suspense, useState, type JSX } from 'react';
import { useLive } from '../../../base/use-live.ts';
import { useCovered } from '../../../base/veil.ts';
import type { Known, Live } from '../../../plug.ts';
import type { PaydayPlan } from '../../../plug/payday.ts';
import { cash, useKnown, usePlug } from '../../columns/kit.tsx';
import './payday.css';

const History = lazy(() => import('./history.tsx'));

const QUESTION = 'Would rent be covered?';

/** The bank lists open bills first, earliest due first. Read its reservation without taking it off Spending again. */
export function paydayLine(current: Known<PaydayPlan>, now: number): string {
  if (current.is !== 'known') return current.is === 'old' ? 'Checking payday…' : QUESTION;
  if (!current.value.weekly) return QUESTION;
  const { bills = [], moves, rule } = current.value;
  const frozen = bills.find((b) => b.stage === 'cancelling' && b.releaseFrozen);
  if (frozen) return frozen.name + ' · stopped · reserve held until you unfreeze';
  const late = bills.find((bill) => !['cancelled', 'paid'].includes(bill.stage) && Date.parse(bill.dueAt) <= now);
  if (late) {
    if (late.stage === 'cancelling') return late.name + ' · checking release';
    if (late.stage === 'waiting') return late.name + ' · past due';
    if (late.leavesAt && Date.parse(late.leavesAt) > now) return late.name + ' · leaves at ' + late.leavesAt.slice(11, 16) + ' UTC';
    return late.name + ' · awaiting receipt';
  }
  const held = bills.find((bill) => bill.stage === 'reserved');
  if (held) return held.name + ' · ' + cash(held.amount) + ' set aside';
  if ((rule?.earnings === 'share' || rule?.earnings === 'fixed') && moves.some((m) => m.source === 'rule' && m.status === 'prepared'))
    return 'Review payday';
  const waiting = bills.find((bill) => bill.stage === 'waiting' || bill.stage === 'checking');
  if (waiting) return waiting.name + (waiting.stage === 'checking' ? ' · checking reserve' : ' · awaiting reserve');
  return QUESTION;
}

function Now({ from }: { from: Live<PaydayPlan> }): JSX.Element {
  const current = useLive(from);
  return <span>{useCovered(paydayLine(current, Date.now()))} ›</span>;
}

export function Payday({ inline = false }: { inline?: boolean }): JSX.Element | null {
  const plug = usePlug();
  const scope = useKnown(plug.noticeScope);
  const [show, set] = useState(false);
  if (!plug.readPayHistory && !plug.payFills) return null;
  const label = (
    <>
      <strong>Pay yourself</strong>
      {plug.mode === 'practice' && plug.payPlan && plug.editPayday ? <Now from={plug.payPlan} /> : <span>{QUESTION} ›</span>}
    </>
  );
  if (inline)
    return (
      <details className="pd-inline" onToggle={(e) => set(e.currentTarget.open)}>
        <summary className="pd-start">{label}</summary>
        {show ? (
          <Suspense fallback={<span>Opening…</span>}>
            <History key={scope} inline close={() => set(false)} />
          </Suspense>
        ) : null}
      </details>
    );
  return (
    <>
      <button type="button" className="pd-start" aria-haspopup="dialog" onClick={() => set(true)}>
        {label}
      </button>
      {show ? (
        <Suspense fallback={<span>Opening…</span>}>
          <History key={scope} close={() => set(false)} />
        </Suspense>
      ) : null}
    </>
  );
}
