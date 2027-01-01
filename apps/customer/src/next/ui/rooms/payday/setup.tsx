import { useState, type JSX, type RefObject } from 'react';
import { clockTime, dayDate, utcDay } from '../../../../shared/time.ts';
import { cmp, sub } from '../../../base/dec.ts';
import { NOT_YET } from '../../../base/known.ts';
import { useLive } from '../../../base/use-live.ts';
import type { Budget } from '../../../base/payday.ts';
import { usePlug } from '../../columns/kit.tsx';
import { Dollars, ReviewMoney as Money } from './report.tsx';

type Choice = Pick<Budget, 'rent' | 'rule' | 'amount'> & { name: string };
export type BillDraft = Choice & { date: string };
export type Setup = RefObject<((draft: BillDraft) => string | null) | null>;

// The replay uses the last day of a shorter month. Only a future UTC midnight can be reserved.
function nextDate(now: number, day: number) {
  const date = new Date(now);
  const month = date.getUTCMonth() + (day <= date.getUTCDate() ? 1 : 0);
  const year = date.getUTCFullYear();
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const at = Date.UTC(year, month, Math.min(last, day));
  return utcDay(at > now ? at : Date.UTC(year, month + 1, day));
}

// Fixed bill policy in crates/svc-bank/src/partner/mod.rs. Only the bank can say when a specific hold ends.
const DAILY_BILLS = '5000';
const NEW_PAYEE_FREE = '1000';
export function aboveBillLimit(amount: string) {
  return /^\d+(?:\.\d{1,6})?$/.test(amount) && cmp(amount, DAILY_BILLS) > 0;
}
export function Delay({ amount, date }: { amount: string; date: string }) {
  if (!/^\d+(?:\.\d{1,6})?$/.test(amount) || !date) return null;
  if (aboveBillLimit(amount))
    return (
      <p>
        Up to <Dollars n={DAILY_BILLS} /> a day can be set aside for bills. Enter a smaller amount.
      </p>
    );
  const soon = Date.parse(date + 'T00:00:00Z') < Date.now() + 86400000;
  if (!soon && cmp(amount, NEW_PAYEE_FREE) <= 0) return null;
  return (
    <p>
      If bills to new recipients exceed <Dollars n={NEW_PAYEE_FREE} /> in 24 hours, the bank can hold this bill for 24 hours from setup.
      {soon ? ' That could be after midnight on the due date.' : ''}
    </p>
  );
}

export function NextBill({ setup, day, ...choice }: Choice & { setup: Setup; day: number }): JSX.Element | null {
  const plug = usePlug();
  const current = useLive(plug.payPlan ?? NOT_YET);
  const balance = useLive(plug.spend?.now ?? NOT_YET);
  const [note, tell] = useState('');
  if (plug.mode !== 'practice' || (balance.is === 'known' && balance.value === null)) return null;
  const plan = current.is === 'known' && current.value.weekly ? current.value : null;
  const free = balance.is === 'known' ? balance.value?.parts.find((p) => p.pocket === 'spending')?.amount : null;
  // A bill is set aside in Spending. Whoever has their dollars in the wallet alone has none, and pays it from there.
  if (free === undefined) return null;
  if (!plan && !plug.spend) return null;
  const date = nextDate(Date.now(), day);
  const same = plan?.bills?.find(
    (b) => b.stage !== 'cancelled' && b.name.trim().toLowerCase() === choice.name.toLowerCase() && b.dueAt.slice(0, 10) === date,
  );
  const exact = /^\d+(?:\.\d{1,2})?$/.test(choice.rent);
  function fill() {
    if (!setup.current || date !== nextDate(Date.now(), day))
      return tell('Check the next date and the latest bank balance before setting up.');
    tell(setup.current({ ...choice, date }) ?? '');
  }
  return (
    <div className="pd-step">
      <p>
        <strong>
          {choice.name} · next due{' '}
          <time dateTime={date + 'T00:00:00Z'}>
            {dayDate(date + 'T00:00:00Z')}, {clockTime(date + 'T00:00:00Z')}
          </time>
        </strong>
        {' · '}
        {same ? (
          same.stage === 'reserved' && cmp(same.amount, choice.rent) === 0 ? (
            'already set aside in Spending.'
          ) : (
            'A bill with this name and date already exists. Check it above.'
          )
        ) : free == null ? (
          'We can’t confirm free Spending.'
        ) : cmp(free, choice.rent) < 0 ? (
          <>
            <Money n={sub(choice.rent, free)} /> short in free Spending.
          </>
        ) : (
          <>Enough in free Spending now. It’s safe for this bill once you set it aside.</>
        )}
      </p>
      {plan && plug.editPayday && plug.spend && plug.money && !same ? (
        <>
          <Delay amount={choice.rent} date={date} />
          {aboveBillLimit(choice.rent) ? null : exact ? (
            <button type="button" className="press" onClick={fill}>
              Set up this bill and Friday
            </button>
          ) : (
            <p>Enter a monthly cost in whole cents to set up a bill.</p>
          )}
          {note ? <p role="status">{note}</p> : null}
        </>
      ) : null}
    </div>
  );
}
