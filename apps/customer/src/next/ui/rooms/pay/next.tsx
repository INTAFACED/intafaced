/** What goes out in the next days without another press: payments that repeat, and the bills they gave a date. */
import type { JSX } from 'react';
import { add } from '../../../base/dec.ts';
import type { Dec, Known } from '../../../plug.ts';
import type { PayItem } from '../../../plug/pay.ts';
import type { PaydayPlan } from '../../../plug/payday.ts';
import { useLive } from '../../../base/use-live.ts';
import { NEVER, Sign, usePlug } from '../../columns/kit.tsx';
import { fullDay, short, sum, withOf } from '../../pay/words.ts';
import { Letter } from '../family.tsx';

const DAY = 86_400_000;
export const DAYS = 30;
export interface Due {
  readonly key: string;
  /** When it goes, or goes first. */
  readonly at: number;
  /** It goes again after that, in the same days. */
  readonly more: boolean;
  readonly name: string;
  readonly under: string;
  readonly amount: Dec;
  /** The payment it belongs to. Null: a bill. */
  readonly of: PayItem | null;
}
const BILL: Partial<Record<NonNullable<PaydayPlan['bills']>[number]['stage'], string>> = {
  waiting: 'Not set aside yet',
  checking: 'Being set aside',
  reserved: 'Set aside',
};
/** The next one first. Null: the bills were asked for and can't be read, so nobody can say what all of it comes to. */
export function dueOf(
  items: readonly PayItem[],
  plan: Known<PaydayPlan> | null,
  now = Date.now(),
): { all: readonly Due[]; sum: Dec | null } {
  const until = now + DAYS * DAY,
    soon = (at: number): boolean => at > now && at <= until,
    bills = plan === null ? [] : plan.is === 'known' || plan.is === 'old' ? (plan.value.bills ?? []) : null;
  const all: Due[] = [
    ...items
      .filter((x) => x.kind === 'repeat' && x.way === 'out' && x.state === 'runs')
      .flatMap((x) => {
        const times = (x.each ?? []).filter((e) => e.state === 'planned' && soon(e.at));
        if (!times.length) return [];
        const many = times.length > 1 ? `${times.length} times ${short(x.amount)}` : '';
        return [
          {
            key: x.id,
            at: Math.min(...times.map((e) => e.at)),
            more: times.length > 1,
            name: withOf(x),
            under: [x.note, many].filter(Boolean).join(' · ') || 'Once more',
            amount: add('0', ...times.map(() => x.amount)),
            of: x,
          },
        ];
      }),
    ...(bills ?? []).flatMap((b) => {
      const at = Date.parse(b.dueAt),
        under = BILL[b.stage];
      return under && soon(at) ? [{ key: b.id, at, more: false, name: b.name, under, amount: b.amount, of: null }] : [];
    }),
  ].sort((a, b) => a.at - b.at);
  return { all, sum: bills ? add('0', ...all.map((x) => x.amount)) : null };
}
/** Null where nothing is due: then it isn't there. */
export function useDue(items: readonly PayItem[] | null): ReturnType<typeof dueOf> | null {
  const { payPlan } = usePlug(),
    plan = useLive(payPlan ?? NEVER);
  if (!items || (payPlan && plan.is === 'loading')) return null;
  const due = dueOf(items, payPlan ? plan : null);
  return due.all.length ? due : null;
}
export const DUE = `Goes out in the next ${DAYS} days`;
export function GoesOut({
  due,
  opens,
}: {
  due: ReturnType<typeof dueOf>;
  /** Opens the payment it belongs to. */ opens(id: string): void;
}): JSX.Element {
  return (
    <>
      {due.sum === null ? <p className="rk-note">Your bills can’t be read right now, so they aren’t in here.</p> : null}
      <div className="py-due">
        {due.all.map((x) => {
          const row = (
            <>
              {x.of?.who ? (
                <Letter of={x.of.who.handle} />
              ) : (
                <i className="rk-dot" aria-hidden>
                  <Sign of="clock" />
                </i>
              )}
              <span>
                <b>{x.name}</b>
                <small>{x.under}</small>
              </span>
              <span className="py-much">
                <b>{sum(x.amount)}</b>
                <small>{x.more ? `from ${fullDay(x.at)}` : fullDay(x.at)}</small>
              </span>
            </>
          );
          return x.of ? (
            <button key={x.key} type="button" className="py-row" onClick={() => opens(x.of!.id)}>
              {row}
            </button>
          ) : (
            <div key={x.key} className="py-row">
              {row}
            </div>
          );
        })}
      </div>
    </>
  );
}
