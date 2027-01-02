import { Refusal, writtenCalls } from '@intafaced/feature-kit';
import * as call from '@intafaced/savings-contract';
import type { FastifyInstance } from 'fastify';
import type { App } from './app.js';
import { beside } from './beside.js';
import { dayOf } from './days.js';
import { fill, readFill, unseen } from './fills.js';
import * as plans from './plans.js';
import { overviewFor } from './views.js';

/**
 * Every call is one signed-in person's. What isn't theirs is not found, whatever it is. A refusal is only for what is certain: what broke in the middle is
 * `savings.internal`, and the app asks again under the same id.
 */
export function registerRoutes(server: FastifyInstance, app: App): void {
  const { who, people } = app;
  const serve = writtenCalls(server, 'savings');
  const idOf = (params: Record<string, string>): string => params.id ?? '';

  serve(call.SAVINGS_READ, async ({ req }) => overviewFor(app, await people.holder(who(req.headers))));
  serve(call.SAVINGS_DAY, async ({ req, params }) => dayOf(app, await people.find(who(req.headers)), params.day ?? ''));
  serve(call.SAVINGS_WORDS, ({ req, input }) => plans.words(app, who(req.headers), input));
  serve(call.SAVINGS_SIGN, ({ req, params, input }) => plans.sign(app, who(req.headers), { id: idOf(params), ...input }));
  serve(call.SAVINGS_OFF, ({ req }) => plans.off(app, who(req.headers)));
  serve(call.SAVINGS_OFF_WORDS, ({ req }) => plans.offWords(app, who(req.headers)));
  serve(call.SAVINGS_OFF_SIGN, ({ req, input }) => plans.signOff(app, who(req.headers), input.signature));
  serve(call.SAVINGS_FILL, ({ req, input }) => fill(app, who(req.headers), input));
  serve(call.SAVINGS_BESIDE, ({ req, input }) => beside(app, who(req.headers), input));
  serve(call.SAVINGS_FILL_READ, ({ req, params }) => readFill(app, who(req.headers), idOf(params)));
  serve(call.SAVINGS_TRY, async ({ req, input: { what } }) => {
    const { person } = await people.mine(who(req.headers));
    if (app.borrower === null) throw new Refusal('savings.no_practice', 'This is no practice pool.');
    if (!person.made) throw unseen('Your practice pool is still being made. Try again in a moment.');
    const [row] =
      what === 'month' || what === 'loss'
        ? await app.sql`UPDATE people SET to_do = ${what} WHERE user_id = ${person.user_id} RETURNING *`
        : await app.sql`UPDATE people SET day = ${what} WHERE user_id = ${person.user_id} RETURNING *`;
    if (!row) throw new Error('somebody who was here a moment ago is gone');
    app.hurry();
    return overviewFor(app, await people.mine(who(req.headers)));
  });
}
