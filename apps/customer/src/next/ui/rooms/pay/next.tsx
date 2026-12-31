/** What goes out in the next days without another press: payments that repeat, and the bills they gave a date. */
import type { JSX } from 'react';
import { billGoes } from '../../../base/bill-goes.ts';
import { add } from '../../../base/dec.ts';
import type { Dec, Known } from '../../../plug.ts';
import type { PayItem } from '../../../plug/pay.ts';
import type { PaydayPlan } from '../../../plug/payday.ts';
import { useFrozen } from '../../../base/frozen.ts';
import { useLive } from '../../../base/use-live.ts';
import { NEVER, Sign, usePlug } from '../../columns/kit.tsx';
import { fullDay, short, sum, withOf } from '../../pay/words.ts';
import { Letter } from '../family.tsx';

const DAY = 86_400_000,
  /** A payment this close to its time may be going already, so a freeze is only said to hold it once the service says so. */
  SOON_MS = 60_000,
  DAYS = 30;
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
  /** The account is frozen, so it doesn't go. */
  readonly paused: boolean;
  /** Whether it goes can't be said right now, so it is in no sum. */
  readonly unsure?: boolean;
}
export interface AllDue {
  /** The next one first, and what is paused after all that goes. */
  readonly all: readonly Due[];
  /** What goes, without what is paused. Null: nothing does, or the bills can't be read and nobody can say what all of it comes to. */
  readonly sum: Dec | null;
  /** The bills were asked for and can't be read, so they are in neither. */
  readonly unread: boolean;
  readonly title: string;
}
/** `frozen`: what the account says of itself. Each payment says it too, and either is enough: one may have been read before the other. */
export function dueOf(items: readonly PayItem[], plan: Known<PaydayPlan> | null, now = Date.now(), frozen = false): AllDue {
  const until = now + DAYS * DAY,
    soon = (at: number): boolean => at > now && at <= until,
    bills = plan === null ? [] : plan.is === 'known' || plan.is === 'old' ? (plan.value.bills ?? null) : null;
  const all: Due[] = [
    ...items
      .filter((x) => x.kind === 'repeat' && x.way === 'out' && x.state === 'runs')
      .flatMap((x) => {
        const planned = (x.each ?? []).filter((e) => e.state === 'planned' && soon(e.at)),
          isPaused = (e: (typeof planned)[number]): boolean => e.waits === 'frozen' || (frozen && e.at > now + SOON_MS);
        return [false, true].flatMap((paused) => {
          const times = planned.filter((e) => isPaused(e) === paused);
          if (!times.length) return [];
          const many = times.length > 1 ? `${times.length} times ${short(x.amount)}` : '';
          return [
            {
              key: paused ? `${x.id} paused` : x.id,
              at: Math.min(...times.map((e) => e.at)),
              more: times.length > 1,
              name: withOf(x),
              under: [x.note, many].filter(Boolean).join(' · ') || (paused ? 'Once' : 'Once more'),
              amount: add('0', ...times.map(() => x.amount)),
              of: x,
              paused,
            },
          ];
        });
      }),
    ...(bills ?? []).flatMap((b) => {
      const goes = billGoes(b, now, frozen),
        due = Date.parse(b.dueAt),
        line = { key: b.id, more: false, name: b.name, amount: b.amount, of: null };
      if (goes.is === 'leaves') {
        // One whose day has come and that hasn't left goes as soon as nothing holds it back.
        if (goes.from <= now - DAY || goes.from > until) return [];
        const set = goes.set === null ? 'Checking its money' : goes.set ? 'Set aside' : 'Not set aside yet';
        return [
          {
            ...line,
            at: goes.from,
            under: goes.wait === 'new' ? `${set} · new recipient` : goes.due ? `${set} · due now` : set,
            paused: false,
          },
        ];
      }
      if (due > until) return [];
      if (goes.is === 'paused') return [{ ...line, at: due, under: goes.due ? 'Due now' : 'On its day', paused: true }];
      return goes.is === 'unsure' ? [{ ...line, at: due, under: 'Can’t be checked right now', paused: false, unsure: true }] : [];
    }),
  ].sort((a, b) => Number(a.paused) - Number(b.paused) || a.at - b.at);
  const goes = all.filter((x) => !x.paused && !x.unsure);
  return {
    all,
    sum: bills && goes.length ? add('0', ...goes.map((x) => x.amount)) : null,
    unread: !bills,
    title:
      goes.length || !all.length
        ? `Goes out in the next ${DAYS} days`
        : all.every((x) => x.paused)
          ? 'Paused while your account is frozen'
          : `Due in the next ${DAYS} days`,
  };
}
/** Null where nothing is due: then it isn't there. */
export function useDue(items: readonly PayItem[] | null): AllDue | null {
  const plug = usePlug(),
    { payPlan } = plug,
    frozen = useFrozen(plug),
    plan = useLive(payPlan ?? NEVER);
  if (!items || (payPlan && plan.is === 'loading')) return null;
  const due = dueOf(items, payPlan ? plan : null, Date.now(), frozen);
  return due.all.length || due.unread ? due : null;
}
export function GoesOut({ due, opens }: { due: AllDue; /** Opens the payment it belongs to. */ opens(id: string): void }): JSX.Element {
  /** The title says it of all of them. Where some still go, each says it of itself. */
  const mixed = due.all.some((x) => !x.paused);
  return (
    <>
      {due.all.some((x) => x.paused) ? (
        <p className="rk-note">What comes due while your account is frozen isn’t paid later by itself.</p>
      ) : null}
      {due.unread ? <p className="rk-note">Your bills can’t be read right now, so they aren’t in here.</p> : null}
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
                <small>{x.paused && mixed ? `Paused · ${x.under}` : x.under}</small>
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
