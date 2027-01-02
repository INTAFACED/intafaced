import { retainRawBody } from '@intafaced/contracts/raw-body';
import { lowerHex, Refusal, writtenCalls, type Serve } from '@intafaced/feature-kit';
import * as call from '@intafaced/personal-pay-contract';
import type { FastifyInstance } from 'fastify';
import { shopsClosed, type ShopsAbroad } from './abroad/index.js';
import type { App } from './app.js';
import { leave, pressed } from './leave.js';
import { changeCard, readCard } from './card.js';
import { answerAsk, endCard, endLeave, endShared, listCards, makeCard, shareCard } from './held-cards.js';
import * as links from './links.js';
import * as payments from './payments.js';
import { lookUp, nobody, payerOf, somebody, type Who } from './people.js';
import { outcomeOf } from './outcomes.js';
import * as repeats from './repeats.js';
import { inTurn } from './turns.js';
import { passesClosed, type ShopPasses } from './passes/index.js';
import type { ServiceOnly } from './services.js';
import * as spends from './spends.js';
import { overviewOf, type Open } from './views.js';

/** Who makes what is paid out of a wallet, where somebody is set for it. */
export interface Partners {
  readonly abroad: ShopsAbroad | null;
  readonly passes: ShopPasses | null;
}

/**
 * Every call is one signed-in person's. What isn't theirs is not found, whatever it is.
 *
 * The app believes a "no" of ours, and somebody who reads that nothing was sent pays again. So a refusal is only for what is certain. What broke in the
 * middle is `personal_pay.internal`, which the front door passes on as "it may have gone through", and the app asks `OUTCOME_READ`.
 */
export function registerRoutes(server: FastifyInstance, app: App, only: ServiceOnly, partners: Partners): void {
  const { abroad } = partners;
  retainRawBody(server);
  const { who } = app;
  const written = writtenCalls(server, 'personal_pay');
  const turn = inTurn();
  const serve: Serve = (record, handle, bodyLimit) =>
    written(
      record,
      (one, reply) =>
        record.transport === 'http' && record.method === 'GET'
          ? handle(one, reply)
          : turn(`${who(one.req.headers).id} ${one.params.id ?? one.params.code ?? 'new'}`, () => handle(one, reply)),
      bodyLimit,
    );
  const idOf = (params: Record<string, string>): string => params.id ?? '';
  const codeOf = (params: Record<string, string>): string => params.code ?? '';

  /** What nobody can be called is asked of no one, and answers as a name that nobody has. */
  const nameOf = (params: Record<string, string>): string => {
    const typed = call.handleSchema.safeParse(params.handle);
    if (!typed.success) throw nobody();
    return typed.data;
  };

  serve(call.WALLET_CARD_READ, ({ req }) => readCard(app, who(req.headers)));
  serve(call.WALLET_CARD_CHANGE, ({ req, input }) => changeCard(app, who(req.headers), input));
  serve(call.HELD_CARDS_LIST, ({ req }) => listCards(app, who(req.headers)));
  serve(call.HELD_CARD_MAKE, ({ req, input }) => makeCard(app, who(req.headers), input));
  serve(call.HELD_CARD_END, ({ req, params, input }) => endCard(app, who(req.headers), idOf(params), input.signature));
  serve(call.HELD_CARD_SHARE, ({ req, input }) => shareCard(app, who(req.headers), input));
  serve(call.SHARED_CARDS_END, ({ req }) => endShared(app, who(req.headers)));
  serve(call.SHARED_CARDS_LEAVE_END, ({ req, input }) => endLeave(app, who(req.headers), input.signature));
  serve(call.CARD_ASK_ANSWER, ({ req, params, input }) => answerAsk(app, who(req.headers), idOf(params), input));
  /** The wallet whose dollars an overview speaks of. One they brought and can't pay from is named with the reason, and everything else of the overview stands. */
  const openOf = async (me: Who, from: string | undefined): Promise<Open> => {
    const { wallet: made } = await app.people.me(me);
    if (from === undefined) return { made, pays: made };
    const typed = call.addressSchema.safeParse(from);
    if (!typed.success) return { made, pays: null };
    const address = lowerHex(typed.data);
    try {
      return { made, pays: (await payerOf(app, me, address)).wallet, asked: { address } };
    } catch (err) {
      if (!(err instanceof Refusal)) throw err;
      // What lies in it is public, and it can pay as soon as they have connected it. One that never can is said now, and not after that.
      if (err.code === 'personal_pay.not_your_wallet') {
        const contract = await app.network.isContract(address).catch(() => null);
        if (contract === false) return { made, pays: address, asked: { address, cant: 'not_connected' } };
        return { made, pays: null, asked: { address, cant: contract ? 'contract' : 'unknown' } };
      }
      const cant = err.code === 'personal_pay.wallet_is_contract' ? 'contract' : 'unknown';
      return { made, pays: null, asked: { address, cant } };
    }
  };
  serve(call.OVERVIEW_READ, async ({ req, query }) => {
    const me = who(req.headers);
    return overviewOf(app, me.id, await openOf(me, query.from));
  });
  serve(call.OUTCOME_READ, ({ req, params }) => outcomeOf(app, who(req.headers), idOf(params)));
  serve(call.REVIEW_PRESSED, async ({ req, params, input }) => {
    const me = who(req.headers);
    return pressed(app, me, { id: idOf(params), open: await openOf(me, input?.from) });
  });
  serve(call.REVIEW_LEAVE, ({ req, params }) => leave(app, who(req.headers), idOf(params)));
  serve(call.PEOPLE_LOOKUP, async ({ req, params }): Promise<call.Lookup> => {
    const me = who(req.headers);
    const typed = call.handleSchema.safeParse(params.handle);
    return (typed.success ? await lookUp(app, me, typed.data) : null)?.lookup ?? { found: false };
  });

  serve(call.PEOPLE_WALLET, async ({ req, params }): Promise<call.PeopleWallet> => {
    const { row, changed } = await somebody(app, who(req.headers), nameOf(params));
    return { handle: row.handle, address: row.wallet, changed };
  });

  serve(call.SENDS_CREATE, ({ req, input }) => payments.createSend(app, who(req.headers), input));
  serve(call.ASKS_CREATE, ({ req, input }) => payments.createAsk(app, who(req.headers), input));
  serve(call.BILLS_CREATE, ({ req, input }) => payments.createBill(app, who(req.headers), input));
  serve(call.BILL_READ, ({ req, params }) => payments.readBill(app, who(req.headers), idOf(params)));
  serve(call.PAYMENT_READ, ({ req, params }) => payments.answer(app, who(req.headers), idOf(params)));
  serve(call.PAYMENT_WORDS, ({ req, params, input }) =>
    payments.wordsFor(app, who(req.headers), {
      id: idOf(params),
      from: input?.from,
      saw: input?.sawChange,
      savingsFirst: input?.savingsFirst,
    }),
  );
  serve(call.PAYMENT_SIGN, ({ req, params, input }) => payments.signPayment(app, who(req.headers), { id: idOf(params), ...input }));
  serve(call.PAYMENT_DECLINE, ({ req, params, input }) => payments.decline(app, who(req.headers), { id: idOf(params), ...input }));
  serve(call.PAYMENT_WITHDRAW, ({ req, params }) => payments.withdraw(app, who(req.headers), idOf(params)));
  serve(call.PAYMENT_REMIND, ({ req, params }) => payments.remind(app, who(req.headers), idOf(params)));
  serve(call.PAYMENT_HURRY, ({ req, params }) => payments.hurry(app, who(req.headers), idOf(params)));
  serve(call.PAYMENT_STOP_WORDS, async ({ req, params }) => ({ toSign: await payments.stopWordsOf(app, who(req.headers), idOf(params)) }));
  serve(call.PAYMENT_STOP, ({ req, params, input }) => payments.stopPayment(app, who(req.headers), { id: idOf(params), ...input }));

  serve(call.REPEATS_CREATE, ({ req, input }) => repeats.createRepeat(app, who(req.headers), input));
  serve(call.REPEAT_READ, ({ req, params }) => repeats.readRepeat(app, who(req.headers), idOf(params)));
  serve(call.REPEAT_SIGN, ({ req, params, input }) => repeats.signRepeat(app, who(req.headers), { id: idOf(params), ...input }));
  serve(call.REPEAT_STOP_WORDS, ({ req, params }) => repeats.repeatStopWords(app, who(req.headers), idOf(params)));
  serve(call.REPEAT_STOP, ({ req, params, input }) => repeats.stopRepeat(app, who(req.headers), { id: idOf(params), ...input }));

  // A payment to a partner. What a service asks for, it asks with its own signature, one thing at a time for each payment.
  const asked: Serve = (record, handle) =>
    written(record, (one, reply) => {
      only(one.req, record.access);
      return handle(one, reply);
    });
  asked(call.SPEND_OFFER, ({ input }) => turn(`spend ${input.id}`, () => spends.offer(app, input)));
  asked(call.SPEND_SEEN, ({ input }) => spends.seen(app, input));
  asked(call.SPEND_OFF, ({ input }) => turn(`spend ${input.id}`, () => spends.callOff(app, input.id)));
  asked(call.SPEND_SAID, ({ input }) => turn(`spend ${input.id}`, () => spends.said(app, input)));
  asked(call.SPEND_TOLD, ({ input }) => turn(`spend ${input.id}`, () => spends.told(app, input)));
  asked(call.SPEND_REFUND, ({ input }) => turn(`spend ${input.id}`, () => spends.refund(app, input)));
  asked(call.SPEND_REFUND_SIGNED, ({ input }) => turn(`refund ${input.refund}`, () => spends.refundSigned(app, input)));
  asked(call.SPEND_RETURNS, ({ input }) => spends.returns(app, input));
  serve(call.SPENDS_LIST, ({ req }) => spends.mySpends(app, who(req.headers)));
  serve(call.SPEND_READ, ({ req, params }) => spends.readSpend(app, who(req.headers), idOf(params)));
  serve(call.SPEND_WORDS, ({ req, params, input }) => spends.spendWords(app, who(req.headers), { id: idOf(params), ...input }));
  serve(call.SPEND_SIGN, ({ req, params, input }) => spends.signSpend(app, who(req.headers), { id: idOf(params), ...input }));

  // Shops in other countries, by the code at their till.
  const shops = (): ShopsAbroad => {
    if (abroad === null) throw shopsClosed();
    return abroad;
  };
  serve(call.ABROAD_SHOP, ({ req, input }) => shops().shop(who(req.headers), input.code));
  serve(call.ABROAD_PRICE, ({ req, input }) => {
    who(req.headers);
    return shops().price(input);
  });
  serve(call.ABROAD_PAY, ({ req, input }) => shops().pay(who(req.headers), input));
  serve(call.ABROAD_CODES, async ({ req }) => {
    who(req.headers);
    return abroad?.codes() ?? { codes: [] };
  });

  // Passes of shops that take nothing of ours.
  const passes = (): ShopPasses => {
    if (partners.passes === null) throw passesClosed();
    return partners.passes;
  };
  serve(call.PASS_SHOPS, async ({ req }) => {
    who(req.headers);
    return partners.passes?.shops() ?? { shops: [] };
  });
  serve(call.PASS_BUY, ({ req, input }) => passes().buy(who(req.headers), input));
  serve(call.PASSES_LIST, async ({ req }) => {
    const me = who(req.headers);
    return partners.passes?.list(me) ?? { passes: [] };
  });
  serve(call.PASS_CODE, ({ req, params }, reply) => {
    void reply.header('cache-control', 'no-store');
    return passes().code(who(req.headers), idOf(params));
  });
  serve(call.PASS_USED, ({ req, params, input }) => passes().used(who(req.headers), idOf(params), input));

  serve(call.LINKS_CREATE, ({ req, input }) => links.createLink(app, who(req.headers), input));
  serve(call.LINK_READ, ({ req, params }) => links.readLink(app, who(req.headers), codeOf(params)));
  serve(call.LINK_SIGN, ({ req, params, input }) => links.signLink(app, who(req.headers), { code: codeOf(params), ...input }));
  serve(call.LINK_COLLECT, ({ req, params, input }) => links.collect(app, who(req.headers), { code: codeOf(params), ...input }));
  serve(call.LINK_BACK_WORDS, ({ req, params }) => links.backWords(app, who(req.headers), codeOf(params)));
  serve(call.LINK_TAKE_BACK, ({ req, params, input }) => links.takeBack(app, who(req.headers), { code: codeOf(params), ...input }));
}
