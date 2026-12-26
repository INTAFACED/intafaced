/** The person's own rules as our service told them, and which of them is met now: for the rules themselves and for a new order. */
import type { coolDownViewSchema } from '@intafaced/contracts/trade-cool-down-procedures';
import type { dailyLossViewSchema } from '@intafaced/contracts/trade-daily-loss-procedures';
import type { tradeLimitViewSchema } from '@intafaced/contracts/trade-limit-procedures';
import type { z } from 'zod';
import { metBy, type RulesNow } from '../../base/reviews';
import type { Time } from '../../plug';
import type { Rules } from '../../plug/rest';

export type DayLoss = z.output<typeof dailyLossViewSchema>;
export type Pause = z.output<typeof coolDownViewSchema>;
export type Count = z.output<typeof tradeLimitViewSchema>;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** When the day of a limit is over: 00:00 UTC. */
export const nextDay = (now: Time): Time => (Math.floor(now / DAY_MS) + 1) * DAY_MS;
const hard = (terms: { mode: 'advisory' | 'blocking' }): boolean => terms.mode === 'blocking';

function dayOf(view: DayLoss | null, now: Time): RulesNow['dayLoss'] {
  if (!view?.active) return null;
  const { active, today } = view;
  return {
    most: active.limit,
    hard: hard(active),
    lost: today?.loss ?? null,
    reached: today?.reached ?? false,
    until: today ? Date.parse(today.resetsAt) : nextDay(now),
  };
}
function countOf(view: Count | null, now: Time): RulesNow['count'] {
  const { active, counted } = view ?? {};
  if (!active || !counted) return null;
  return {
    hard: hard(active),
    hour: {
      most: active.perHour,
      placed: counted.hour.count,
      until: counted.hour.clearsAt ? Date.parse(counted.hour.clearsAt) : now + HOUR_MS,
    },
    day: { most: active.perDay, placed: counted.day.count, until: Date.parse(counted.day.resetsAt) },
  };
}

/** Null for a view: it isn't asked for here, or it couldn't be read. */
export const metIn = (views: { loss: DayLoss | null; pause: Pause | null; count?: Count | null }, now: Time): Rules['met'] =>
  metBy({
    now,
    done: views.pause?.held ? Date.parse(views.pause.held.until) : null,
    dayLoss: dayOf(views.loss, now),
    pause: views.pause?.active
      ? { hard: hard(views.pause.active), until: views.pause.cooling ? Date.parse(views.pause.cooling.endsAt) : null }
      : null,
    count: countOf(views.count ?? null, now),
  });

const rule = <From extends { mode: 'advisory' | 'blocking' }, To>(
  { active, pending }: { active: From | null; pending: { terms: From | null; effectiveAt: string } | null },
  as: (terms: From) => To,
) => {
  const told = (terms: From | null) => (terms ? { ...as(terms), hard: hard(terms) } : null);
  return { now: told(active), coming: pending ? { to: told(pending.terms), at: Date.parse(pending.effectiveAt) } : null };
};

export function rulesOf(loss: DayLoss, pause: Pause, count: Count, now: Time): Rules {
  const { counted } = count;
  const done = pause.held ? Date.parse(pause.held.until) : null;
  return {
    dayLoss: rule(loss, ({ limit }) => ({ most: limit })),
    pause: rule(pause, ({ minutes }) => ({ minutes })),
    count: rule(count, ({ perHour, perDay }) => ({ hour: perHour, day: perDay })),
    done: done !== null && done > now ? done : null,
    today: {
      lost: loss.today?.loss ?? null,
      ...(loss.today ? { since: Date.parse(loss.today.since) } : {}),
      trades: counted ? { hour: counted.hour.count, day: counted.day.count } : null,
      until: loss.today ? Date.parse(loss.today.resetsAt) : nextDay(now),
    },
    met: metIn({ loss, pause, count }, now),
  };
}
