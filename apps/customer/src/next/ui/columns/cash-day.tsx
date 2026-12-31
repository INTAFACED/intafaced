import { useState, useSyncExternalStore, type JSX } from 'react';
import { veil } from '../../base/veil.ts';
import type { Plug } from '../../plug.ts';
import type { Money } from '../../plug/money.ts';
import { Sign, usePlug } from './kit.tsx';
import { later } from './later.tsx';
import './cash-day.css';

export type Sources = Pick<Plug, 'payPlan'> &
  Required<Pick<Plug, 'pay' | 'person' | 'spend'>> & { money: Money; read: NonNullable<Money['cashDay']> };

const Entries = later<Sources>(() => import('./cash-entries.tsx').then((part) => part.Entries));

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
