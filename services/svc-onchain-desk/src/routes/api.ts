import { fieldOf, hexOf, person, type SignedIn, type SignedInOf } from '@intafaced/feature-kit';
import * as calls from '@intafaced/onchain-desk-contract';
import { NETWORK, REFUSAL_HTTP_STATUS, type ProcedureRecord } from '@intafaced/onchain-desk-contract';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import type { App } from '../app.js';
import { readCursor } from '../chain/scanner.js';
import { CHAIN, TOKENS } from '../chain/network.js';
import { away, begin } from '../domain/begun.js';
import { quote } from '../domain/market.js';
import { cancellation, cancelOrder, draftOrder, readOrder, submitOrder } from '../domain/orders.js';
import { outcomeOf } from '../domain/outcomes.js';
import { linkedOf, ownOrder, ownWallet, prove, startProof } from '../domain/owners.js';
import { actingOf, endActing } from '../domain/acting.js';
import { setApprovals, draftRepeat, draftStop, readWallet, stopPlan, withdraw } from '../domain/plans.js';
import { tradesOf } from '../domain/trades.js';
import { Refusal } from '../errors.js';
import { must } from '../must.js';
import { within } from '../within.js';
import type { Limits } from './limits.js';

/** What orders can be made hangs on no block, so a slow network doesn't hold that up. */
const DESK_WITHIN_MS = 3_000;

interface Request<I> {
  input: I;
  /** A part of the call's path, by the name its record gives it. */
  params: (name: string) => string;
  who: SignedIn;
}

/** These cost us a little at our node. The others that are counted also cost something at CoW. */
const READS: readonly ProcedureRecord[] = [
  calls.DESK_READ,
  calls.WALLETS_LIST,
  calls.WALLET_READ,
  calls.WALLET_TRADES,
  calls.ACTING_READ,
  calls.ACTING_END,
  calls.ORDER_READ,
  calls.OUTCOME_READ,
  calls.ORDER_CANCEL_START,
  calls.ORDER_CANCEL,
  calls.PLAN_STOP,
  calls.WITHDRAW_DRAFT,
  calls.APPROVAL_DRAFT,
  calls.ORDER_BEGIN,
  calls.ORDER_PUT_AWAY,
];

/** Checks something against its schema and keeps the type of that schema. */
const checkedBy = <S extends z.ZodType>(schema: S, value: unknown): z.ZodSafeParseResult<z.output<S>> => schema.safeParse(value);
/** The name of a refusal stands at the top as well: the app reads it there. */
export const refusalBody = (code: string, message: string) => ({ code, error: { code, message } });

export function registerApi(
  server: FastifyInstance,
  { app, signedIn, limits, reads }: { app: App; signedIn: SignedInOf; limits: Limits; reads: Limits },
): void {
  /** Serves one written call: checks what comes in against its record, and what goes out as well. */
  function serve<R extends ProcedureRecord>(
    record: R,
    handle: (request: Request<z.output<R['input']>>) => Promise<z.input<R['output']>>,
  ): void {
    if (record.transport !== 'http') throw new Error(`${record.name} is not an http call`);
    server.route({
      method: record.method,
      url: record.path,
      handler: async (req: FastifyRequest, reply) => {
        let who: SignedIn;
        try {
          who = person(signedIn, 'onchain_desk', req.headers);
        } catch {
          return reply.status(401).send(refusalBody('onchain_desk.sign_in', 'Please sign in first.'));
        }
        const input = checkedBy<R['input']>(record.input, record.method === 'GET' ? undefined : (req.body ?? undefined));
        if (!input.success) {
          const issue = input.error.issues[0];
          const message = `${issue?.path.join('.') || 'body'}: ${issue?.message ?? 'not understood'}`;
          return reply.status(400).send(refusalBody('onchain_desk.input_invalid', message));
        }
        try {
          (READS.includes(record) ? reads : limits).spend(who.id);
          return record.output.parse(
            await handle({ input: input.data, params: (name) => String(must(fieldOf(req.params, name), `${name} in the path`)), who }),
          );
        } catch (err) {
          if (!(err instanceof Refusal)) throw err;
          const status = record.refusals[err.code];
          if (status === undefined) throw new Error(`${record.name} refused with ${err.code}, which its record does not name`);
          return reply.status(REFUSAL_HTTP_STATUS[status]).send(refusalBody(err.code, err.message));
        }
      },
    });
  }
  const { settings } = app;

  serve(calls.DESK_READ, async () => {
    const [head, cursor] = await Promise.all([within(DESK_WITHIN_MS, app.chain.latest()).catch(() => null), readCursor(app.sql)]);
    return {
      chainId: CHAIN.id,
      testnet: true as const,
      fee: settings.fee,
      tokens: [...TOKENS],
      contracts: {
        ...NETWORK.cow,
        stopOrder: settings.stops ? NETWORK.ours.stopOrder : null,
        repeatOrder: settings.repeat?.address ?? null,
      },
      limits: {
        maxOffMarketBps: settings.maxOffMarketBps,
        maxToleranceBps: settings.repeat?.maxToleranceBps ?? null,
        maxOpenForSeconds: settings.repeat?.maxOpenFor ?? null,
        maxParts: 1_000,
      },
      head: head && { block: head.number.toString(), time: Number(head.time) },
      countedTo: cursor?.number.toString() ?? null,
      relay: settings.relay ? ('on' as const) : ('off' as const),
      practice: app.practice && { gives: [...app.practice.gives] },
    };
  });

  /** The input with the wallet, once it is shown to be this person's. */
  const own = async <T extends { wallet: string }>(who: SignedIn, input: T) => ({
    ...input,
    wallet: await ownWallet(app, who.id, input.wallet),
  });
  serve(calls.WALLETS_LIST, ({ who }) => linkedOf(app, who.id));
  serve(calls.WALLET_PROOF_START, async ({ who, params }) => startProof(who.id, params('wallet')));
  serve(calls.WALLET_PROVE, ({ who, params, input }) =>
    prove(app, { person: who.id, text: params('wallet'), input: { at: input.at, signature: hexOf(input.signature) } }),
  );
  serve(calls.PRACTICE_MONEY, async ({ who, params }) => {
    if (app.practice === null) throw new Refusal('onchain_desk.not_practice', 'Test coins are given only on our practice network.');
    return { given: await app.practice.fill(await ownWallet(app, who.id, params('wallet'))) };
  });
  serve(calls.QUOTES_CREATE, async ({ who, input }) => quote(app, await own(who, input)));
  serve(calls.ORDERS_DRAFT, async ({ who, input }) => draftOrder(app, await own(who, input)));
  serve(calls.ORDERS_SUBMIT, async ({ who, input }) => submitOrder(app, { ...(await own(who, input)), signature: hexOf(input.signature) }));
  serve(calls.OUTCOME_READ, async ({ who, params }) => outcomeOf(app, await ownWallet(app, who.id, params('wallet')), params('key')));
  serve(calls.ORDER_READ, async ({ who, params }) => readOrder(app, await ownOrder(app, who.id, params('uid'))));
  serve(calls.ORDER_CANCEL_START, async ({ who, params }) => cancellation(app, await ownOrder(app, who.id, params('uid'))));
  serve(calls.ORDER_CANCEL, async ({ who, params, input }) =>
    cancelOrder(app, await ownOrder(app, who.id, params('uid')), hexOf(input.signature)),
  );
  serve(calls.REPEAT_DRAFT, async ({ who, input }) => draftRepeat(app, await own(who, input)));
  serve(calls.STOP_DRAFT, async ({ who, input }) => draftStop(app, await own(who, input)));
  serve(calls.PLAN_STOP, async ({ who, params, input }) =>
    stopPlan(app, { id: params('id'), walletText: await ownWallet(app, who.id, input.wallet), after: input.after }),
  );
  serve(calls.ACTING_READ, ({ who }) => actingOf(app, who.id));
  serve(calls.ACTING_END, async ({ who, params, input }) => endActing(app, await ownWallet(app, who.id, params('wallet')), input));
  serve(calls.APPROVAL_DRAFT, async ({ who, params, input }) => setApprovals(app, await ownWallet(app, who.id, params('wallet')), input));
  serve(calls.WITHDRAW_DRAFT, async ({ who, params, input }) => withdraw(app, await ownWallet(app, who.id, params('wallet')), input));
  serve(calls.ORDER_BEGIN, async ({ who, params, input }) => begin(app, await ownWallet(app, who.id, params('wallet')), input));
  serve(calls.ORDER_PUT_AWAY, async ({ who, params }) => away(app, await ownWallet(app, who.id, params('wallet')), params('id')));
  serve(calls.WALLET_READ, async ({ who, params }) => readWallet(app, await ownWallet(app, who.id, params('wallet'))));
  serve(calls.WALLET_TRADES, async ({ who, params }) => tradesOf(app, await ownWallet(app, who.id, params('wallet'))));
}
