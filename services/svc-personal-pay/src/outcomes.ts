import { Refusal } from '@intafaced/feature-kit';
import { idSchema, type Link, type Outcome, type PaymentState } from '@intafaced/personal-pay-contract';
import type { App } from './app.js';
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

const ofLink = ({ state, goes, arrived }: Link): Answer =>
  state !== 'leaving' ? OF_LINK[state] : goes !== 'back' ? PAID : arrived ? NOT_PAID : UNCERTAIN;

/** Only what this person made or was asked for. Somebody else's id looks like one that was never used. */
export async function outcomeOf(app: App, who: Who, given: string): Promise<Outcome> {
  const { success, data: id } = idSchema.safeParse(given);
  if (!success) throw new Refusal('personal_pay.input_invalid', 'This is not an id.');
  const { sql } = app;
  const about = (what: Outcome['what'], answer: Answer, code: string | null = null): Outcome => ({ id, what, ...answer, code });
  const [payment] = await paymentsWhere(sql, sql`p.id = ${id} AND ((p.from_user = ${who.id}) OR (p.creator = ${who.id}))`);
  if (payment) return about('payment', OF_PAYMENT[stateOf(app, payment)]);
  const [first] = await paymentsWhere(sql, sql`p.repeat_id = ${id} AND p.place = 1 AND p.creator = ${who.id}`);
  if (first) return about('repeat', OF_PAYMENT[stateOf(app, first)]);
  const [link] = await linksWhere(sql, sql`l.id = ${id} AND l.owner = ${who.id}`);
  if (link) return about('link', ofLink(linkOf(app, link, who.id)), link.code);
  const [bill] = await sql`SELECT 1 FROM bills WHERE id = ${id} AND owner = ${who.id}`;
  return about(bill ? 'bill' : null, NOT_PAID);
}
