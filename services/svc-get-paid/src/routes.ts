import { retainRawBody } from '@intafaced/contracts/raw-body';
import { s2sFromEnv } from '@intafaced/contracts/s2s-env';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import { lowerHex, Refusal, writtenCalls, type Serve } from '@intafaced/feature-kit';
import * as call from '@intafaced/get-paid-contract';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { App } from './app.js';
import type { Doorman } from './doorman.js';
import type { Example } from './example.js';
import * as backs from './backs.js';
import { bookOf } from './book.js';
import * as address from './address.js';
import * as buys from './buys.js';
import * as cards from './cards.js';
import * as counter from './counter.js';
import { walletCardSale } from './wallet-card.js';
import { takeByHand } from './by-hand.js';
import * as offers from './offers.js';
import { agree, pauseLinks, paidIntoOf, payInto, payIntoOurs, stopNext } from './paid-into.js';
import { buyerOf, strangerOf, type Buyer } from './people.js';
import { toSend } from './own-send.js';
import { myReceipt, theirReceipt } from './receipt.js';
import type { Practice } from './practice.js';
import { NOBODY, type GroupRow, type OfferRow } from './rows.js';
import * as door from './shop-door.js';
import type { Trading } from './trading.js';
import { inTurn } from './turns.js';
import { morningOf, movedOf, pageOf, purchaseOf } from './views.js';

const DAY_MS = 86_400_000;
const LONGEST_MS = 366 * DAY_MS;

/**
 * What isn't somebody's own is not found, whatever it is. A refusal is only for what is certain: whoever reads that nothing was sent pays again. What
 * broke in the middle is `get_paid.internal`, and then the purchase itself says what became of it.
 */
export function registerRoutes(
  server: FastifyInstance,
  app: App,
  { example, arrive }: { example: Pick<Example, 'looked'>; arrive: Doorman['arrive'] },
): void {
  const { who, settings } = app;
  retainRawBody(server);
  const written = writtenCalls(server, 'get_paid');
  const turn = inTurn();
  /** Whoever asks, for one thing at a time. Somebody without an account is their key, and one without a key waits for nobody. */
  const caller = (req: FastifyRequest, open: boolean): string | null => {
    if (!open) return who(req.headers).id;
    const key = req.headers[call.BUYER_KEY_HEADER];
    return typeof key === 'string' ? key : null;
  };
  const serve: Serve = (record, handle, bodyLimit) =>
    written(
      record,
      (one, reply) => {
        if (record.transport !== 'http' || record.method === 'GET') return handle(one, reply);
        const whose = caller(one.req, record.path.startsWith('/v1/open/'));
        return whose === null
          ? handle(one, reply)
          : turn(`${whose} ${one.params.id ?? one.params.code ?? 'new'}`, () => handle(one, reply));
      },
      bodyLimit,
    );
  const idOf = (params: Record<string, string>): string => params.id ?? '';
  const codeOf = (params: Record<string, string>): string => params.code ?? '';
  const practice = (): Practice => {
    if (app.practice === null) throw new Refusal('get_paid.practice_only', 'This is only for trying things out.');
    return app.practice;
  };

  serve(call.MORNING_READ, async ({ req, query }) => {
    const me = who(req.headers);
    // So that whoever opens this once has a name and a first day here, which their buyers are shown.
    await app.people.me(me);
    const asked = Date.parse(query.since ?? '');
    const now = Date.now();
    return morningOf(app, me.id, new Date(Number.isFinite(asked) ? Math.min(now, Math.max(now - LONGEST_MS, asked)) : now - DAY_MS));
  });
  const trading = (): Trading => {
    if (app.trading === null) throw new Refusal('get_paid.trading_unset', 'Trading records can’t be read here right now.');
    return app.trading;
  };
  serve(call.TRADING_SHOW, ({ req, input }) => trading().show(app, who(req.headers), { ...input, wallet: lowerHex(input.wallet) }));
  serve(call.TRADING_HIDE, ({ req }) => trading().hide(who(req.headers).id));
  serve(call.BY_HAND_TAKE, ({ req, params, input }) => takeByHand(app, who(req.headers), { code: codeOf(params), ...input }));
  serve(call.PAID_INTO_READ, ({ req }) => paidIntoOf(app, who(req.headers).id));
  serve(call.PAID_INTO_SET, ({ req, input }) => payInto(app, who(req.headers), { ...input, wallet: lowerHex(input.wallet) }));
  serve(call.PAID_INTO_OURS, ({ req, input }) => payIntoOurs(app, who(req.headers), input));
  serve(call.PAID_INTO_AGREE, ({ req, input }) => agree(app, who(req.headers), input));
  serve(call.PAID_INTO_STOP, ({ req, input }) => stopNext(app, who(req.headers), input.id));
  serve(call.LINKS_PAUSE, ({ req, input }) => pauseLinks(app, who(req.headers), input.paused));
  serve(call.OFFERS_CREATE, ({ req, input }) => offers.createOffer(app, who(req.headers), input));
  serve(call.OFFER_CHANGE, ({ req, params, input }) => offers.changeOffer(app, who(req.headers), { id: idOf(params), change: input }));
  serve(call.OFFER_SIGN, ({ req, params, input }) => offers.signOffer(app, who(req.headers), { id: idOf(params), ...input }));
  serve(call.SALE_READ, ({ req, params }) => offers.readSale(app, who(req.headers), codeOf(params)));
  serve(call.BOOK_READ, ({ req, params }) => bookOf(app, who(req.headers).id, params));
  serve(call.MOVED_READ, ({ req }) => movedOf(app, who(req.headers)));
  serve(call.MEMBERS_READ, ({ req, params }) => offers.membersOf(app, who(req.headers), idOf(params)));
  serve(call.MEMBERS_BRING, ({ req, params, input }) => offers.bring(app, who(req.headers), { id: idOf(params), people: input.people }));
  serve(call.MEMBER_INVITE, ({ req, params }) => offers.inviteAgain(app, who(req.headers), idOf(params)));
  serve(call.BACKS_CREATE, ({ req, params, input }) => backs.createBack(app, who(req.headers), { payment: idOf(params), ...input }));
  serve(call.BACKS_WAITING, async ({ req }) => ({ waiting: await backs.waitingBacks(app, who(req.headers)) }));
  serve(call.BACK_SIGN, ({ req, params, input }) => backs.signBack(app, who(req.headers), { id: idOf(params), ...input }));
  serve(call.BACK_CANCEL, ({ req, params }) => backs.cancelBack(app, who(req.headers), idOf(params)));
  serve(call.BACK_SEND, ({ req, params }) => backs.sendBack(app, who(req.headers), idOf(params)));
  serve(call.GROUPS_CREATE, ({ req, input }) => offers.createGroup(app, who(req.headers), input));
  serve(call.GROUP_ARRIVE, ({ req, input }) => arrive(input.chat, { ...input, owner: who(req.headers).id }));
  serve(call.OPEN_ARRIVE, ({ input }) => arrive(input.chat, { ...input, owner: null }));
  serve(call.GROUP_READ, ({ req, params }) => offers.readGroup(app, who(req.headers), idOf(params)));

  serve(call.PAGE_READ, async ({ params }) => {
    const [offer] = await app.sql<OfferRow[]>`SELECT * FROM offers WHERE code = ${codeOf(params)}`;
    if (!offer) throw offers.notFound();
    example.looked(offer);
    const [group] = offer.group_id === null ? [] : await app.sql<GroupRow[]>`SELECT * FROM groups WHERE id = ${offer.group_id}`;
    return pageOf(app, offer, {
      group: group ?? null,
      shut: await buys.shutNow(app, app.sql, offer),
      backTo: await door.backTo(app.sql, offer),
    });
  });

  serve(call.SHOPS_CREATE, ({ req, input }) => door.createShop(app, who(req.headers), input));
  serve(call.SHOPS_READ, ({ req }) => door.shopsOf(app, who(req.headers)));
  serve(call.SHOP_END, ({ req, params }) => door.endShop(app, who(req.headers), idOf(params)));
  serve(call.SHOP_ORDERS_READ, ({ req }) => door.ordersOf(app, who(req.headers)));
  // A shop's computer has no account and no browser's key. Each order takes its turn in the database.
  serve(call.SHOP_ORDER_CREATE, async ({ req, input }) => door.createOrder(app, await door.shopBy(app, req.headers), input));
  serve(call.SHOP_ORDER_READ, async ({ req, params }) => door.readOrder(app, await door.shopBy(app, req.headers), params.order ?? ''));
  serve(call.SHOP_ORDER_END, async ({ req, params }) => door.endOrder(app, await door.shopBy(app, req.headers), params.order ?? ''));

  serve(call.WALLET_CARD_BUY, ({ req, params, input }) => walletCardSale(app, who(req.headers), codeOf(params), input));
  serve(call.BUYS_CREATE, ({ req, params, input }) => {
    const me = who(req.headers);
    return buys.buySignedIn(app, { who: me, buyer: buyerOf(me) }, { ...input, code: codeOf(params) });
  });
  serve(call.OPEN_BUYS_CREATE, ({ req, params, input }) =>
    buys.buy(app, strangerOf(req.headers), {
      ...input,
      wallet: lowerHex(input.wallet),
      name: input.name ?? NOBODY,
      code: codeOf(params),
    }),
  );
  serve(call.OPEN_BUY_FIND, ({ req, params, input }) =>
    buys.find(app, strangerOf(req.headers), { ...input, wallet: lowerHex(input.wallet), code: codeOf(params) }),
  );
  const mine = (req: FastifyRequest): Buyer => buyerOf(who(req.headers));
  const theirs = (req: FastifyRequest): Buyer => strangerOf(req.headers);
  const read = async (buyer: Buyer, id: string) => purchaseOf(app, await buys.whole(app, buyer, id));
  serve(call.OPEN_BUY_REKEY, ({ req, params, input }) => buys.rekey(app, theirs(req), { id: idOf(params), ...input }));
  serve(call.BUY_READ, ({ req, params }) => read(mine(req), idOf(params)));
  serve(call.OPEN_BUY_READ, ({ req, params }) => read(theirs(req), idOf(params)));
  serve(call.BUY_RECEIPT, ({ req, params }) => theirReceipt(app, mine(req), idOf(params)));
  serve(call.OPEN_BUY_RECEIPT, ({ req, params }) => theirReceipt(app, theirs(req), idOf(params)));
  serve(call.CAME_RECEIPT, ({ req, params }) => myReceipt(app, who(req.headers), idOf(params)));
  serve(call.BUY_SIGN, ({ req, params, input }) => buys.sign(app, mine(req), { id: idOf(params), ...input }));
  serve(call.OPEN_BUY_SIGN, ({ req, params, input }) => buys.sign(app, theirs(req), { id: idOf(params), ...input }));
  serve(call.OPEN_BUY_SEND, ({ req, params }) => toSend(app, theirs(req), idOf(params)));
  serve(call.BUY_WORDS, ({ req, params }) => buys.words(app, mine(req), idOf(params)));
  serve(call.OPEN_BUY_WORDS, ({ req, params }) => buys.words(app, theirs(req), idOf(params)));
  serve(call.BUY_STOP, ({ req, params }) => buys.stop(app, mine(req), idOf(params)));
  serve(call.OPEN_BUY_STOP, ({ req, params }) => buys.stop(app, theirs(req), idOf(params)));
  serve(call.BUY_STOP_SIGN, ({ req, params, input }) => buys.stopSigned(app, mine(req), { id: idOf(params), ...input }));
  serve(call.OPEN_BUY_STOP_SIGN, ({ req, params, input }) => buys.stopSigned(app, theirs(req), { id: idOf(params), ...input }));
  serve(call.BUY_STAY, ({ req, params }) => buys.stay(app, mine(req), idOf(params)));
  serve(call.OPEN_BUY_STAY, ({ req, params }) => buys.stay(app, theirs(req), idOf(params)));
  serve(call.BUY_DOOR, ({ req, params }) => buys.newDoor(app, mine(req), idOf(params)));
  serve(call.OPEN_REST_CREATE, ({ req, params, input }) => address.createRest(app, theirs(req), { ...input, purchase: idOf(params) }));
  serve(call.OPEN_REST_SIGN, ({ req, params, input }) => address.signRest(app, theirs(req), { id: idOf(params), ...input }));
  serve(call.OPEN_BUY_DOOR, ({ req, params }) => buys.newDoor(app, theirs(req), idOf(params)));

  const { serviceVerifier: verifier, s2sMode: mode } = s2sFromEnv(settings, 'svc-get-paid');
  /** Whose signature it is, and never what the call says. */
  const bank = (req: FastifyRequest): void => {
    const { service } = verifyServiceRequest(req, {
      verifier,
      mode,
      legacySecret: settings.INTERNAL_SERVICE_SECRET,
      bodyBindMode: 'require',
    });
    if (service !== 'svc-bank') throw new Refusal('get_paid.service_only', 'Only whoever keeps the cards and the tills can ask this.');
  };
  // These wait for nobody by name: each takes the turn of its sale in the database.
  written(call.CARD_HOLD, async ({ req, input }) => (bank(req), cards.hold(app, input)));
  written(call.CARD_SETTLE, async ({ req, input }) => (bank(req), cards.settle(app, input)));
  written(call.CARD_BACK, async ({ req, input }) => (bank(req), cards.back(app, input)));
  written(call.COUNTER_SELL, async ({ req, input }) => (bank(req), counter.sell(app, input)));
  written(call.COUNTER_END, async ({ req, input }) => (bank(req), counter.end(app, input)));
  written(call.COUNTER_READ, async ({ req, input }) => (bank(req), counter.read(app, input)));

  serve(call.PRACTICE_DOLLARS, ({ input }) => practice().dollars(lowerHex(input.wallet), input.amount));
  serve(call.PRACTICE_NETWORK, async ({ input }) => ({ result: await practice().asks(input.method, input.params) }));
  serve(call.PRACTICE_PEOPLE, async ({ req, params }) => {
    const town = practice();
    const offer = await offers.myOffer(app.sql, who(req.headers), idOf(params));
    return town.people(offer);
  });
  serve(call.PRACTICE_CHAT, ({ input }) => practice().chat(input));
}
