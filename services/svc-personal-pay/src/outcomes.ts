import { Refusal } from '@intafaced/feature-kit';
import { idSchema, type Link, type Outcome, type PaymentState } from '@intafaced/personal-pay-contract';
import type { App } from './app.js';
import { mineOf } from './payments.js';
import type { Who } from './people.js';
import { linksWhere, paymentsWhere } from './rows.js';
import { linkOf, stateOf } from './views.js';

type Answer = Pick<Outcome, 'answer' | 'final'>;
const PAID: Answer = { answer: 'paid', final: false };
const NOT_PAID: Answer = { answer: 'not_paid', final: false };
const UNCERTAIN: Answer = { answer: 'not_certain_yet', final: false };
const forGood = ({ answer }: Answer): Answer => ({ answer, final: true });

const OF_PAYMENT: Readonly<Record<PaymentState, Answer>> = {
  to_sign: NOT_PAID,
  asked: NOT_PAID,
  planned: UNCERTAIN,
  sending: UNCERTAIN,
  unclear: UNCERTAIN,
  stopping: UNCERTAIN,
  arrived: PAID,
  paid: forGood(PAID),
  stopped: forGood(NOT_PAID),
  missed: forGood(NOT_PAID),
  declined: forGood(NOT_PAID),
  withdrawn: forGood(NOT_PAID),
};
const OF_LINK: Readonly<Record<Exclude<Link['state'], 'leaving'>, Answer>> = {
  to_sign: NOT_PAID,
  sending: UNCERTAIN,
  unclear: UNCERTAIN,
  open: PAID,
  collected: forGood(PAID),
  returned: forGood(NOT_PAID),
  missed: forGood(NOT_PAID),
};

/** Several payments under one id, as in a repeat: one that left counts, one that still can keeps it open, and only all of them together are over. */
function ofAll(all: readonly Answer[]): Answer {
  const some = (what: Answer['answer']) => all.some(({ answer }) => answer === what);
  return {
    answer: some('paid') ? 'paid' : some('not_certain_yet') ? 'not_certain_yet' : 'not_paid',
    final: all.every(({ final }) => final),
  };
}
const ofLink = ({ state, goes, arrived }: Link): Answer =>
  state !== 'leaving' ? OF_LINK[state] : goes !== 'back' ? PAID : arrived ? NOT_PAID : UNCERTAIN;

export function givenId(given: string): string {
  const { success, data } = idSchema.safeParse(given);
  if (!success) throw new Refusal('personal_pay.input_invalid', 'This is not an id.');
  return data;
}
/** Only what this person made or was asked for. Somebody else's id looks like one that was never used. */
export async function outcomeOf(app: App, who: Who, given: string): Promise<Outcome> {
  const id = givenId(given);
  const { sql } = app;
  const about = (what: Outcome['what'], answer: Answer, code: string | null = null): Outcome => ({ id, what, ...answer, code });
  const payment = await mineOf(app, who, id);
  if (payment && (payment.from_user === who.id || payment.creator === who.id)) return about('payment', OF_PAYMENT[stateOf(app, payment)]);
  const times = await paymentsWhere(sql, sql`r.given = ${id} AND p.creator = ${who.id}`);
  if (times.length > 0) return about('repeat', ofAll(times.map((p) => OF_PAYMENT[stateOf(app, p)])));
  const [link] = await linksWhere(sql, sql`l.given = ${id} AND l.owner = ${who.id}`);
  if (link) return about('link', ofLink(linkOf(app, link, who.id)), link.code);
  const [bill] = await sql`SELECT 1 FROM bills WHERE given = ${id} AND owner = ${who.id}`;
  return about(bill ? 'bill' : null, NOT_PAID);
}
