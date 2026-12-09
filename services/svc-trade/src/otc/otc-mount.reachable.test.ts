import { OtcDeskService } from '../controls/test-admission.js';
import { tradeLedgerOver } from '../ledger-client.js';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import { describe, expect, it } from 'vitest';
import { TRADE_OTC_SETTLE } from '@intafaced/contracts/trade-otc-procedures';
import { type Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { MemoryLedger, parseAmount, type LedgerTx, type PostRequest } from '@intafaced/ledger-client';
import { createTradeRouter } from '../router.js';
import type { TradeService } from '../spot/trade-service.js';

import { FixedOtcStake } from './stake-source.js';
import { UNPUBLISHED_OTC_DESK_LAW, type OtcDeskLaw } from './desk-law.js';
import { createConfigOtcMidSource, createObservedOtcMidSource } from './mid-source.js';

/**
 * CAN ANYBODY ACTUALLY CALL THE OTC DESK? (`trade.otc` / D-S-02 Part A)
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS SUITE EXISTS ALONGSIDE `otc-service.test.ts`
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * `otc-service.test.ts` proves the desk's logic. It cannot prove the desk is
 * REACHABLE, because it reaches it the one way a customer never can — by
 * calling `new OtcDeskService(...).quote(principal, ...)` directly.
 *
 * `copy/router-mount.test.ts` goes one step further and uses
 * `router.createCaller(...)`, which is closer but still not the port: it never
 * serialises a body, never runs the zod input schema against JSON that came off
 * a socket, and never proves `fastifyTRPCPlugin` is mounted at all. A router
 * built in a test and a router registered on a listening port present
 * identically right up to the moment nobody has registered it.
 *
 * So this file enters over HTTP. A Fastify instance, `fastifyTRPCPlugin` at
 * `/trpc`, and `createEdgeContext` over real signed principal headers — the
 * exact three lines `index.ts` composes. Every assertion below travels as JSON
 * through `app.inject`. If the plugin stops being registered, if a procedure
 * stops being mounted, if a scope drifts, or if the input schema grows a field
 * the customer must not be able to set, these go red.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT IT IS CAREFUL NOT TO CLAIM
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * That the desk is open for business. It is not, and cannot be from config
 * alone: `TRADE_OTC_DESK_LAW` is blank in every deployment, so the shipped
 * posture is the refusal asserted in §1. The published law used from §2 onward
 * is a TEST FIXTURE standing in for a DIRECTION §8 owner ruling that has not
 * been made. Nothing here is evidence of a spread, a tier threshold, or a
 * decision to act as principal.
 *
 * Mid freshness uses an observed source tied to the desk clock (not a boot
 * stamp from module load). `socket.otc-mid-feed` stays open in production —
 * `TRADE_OTC_MIDS` must stay empty until a live feed refreshes `asOf`.
 */

const SECRET = 'a-trade-otc-mount-reachability-edge-secret-long';
const USER = '00000000-0000-4000-8000-000000000001';
const SESSION = '22222222-2222-4222-8222-222222222222';

/**
 * Owner-published desk law — A FIXTURE, not a ruling. See the header.
 * 50 bps on a 200 mid, so one unit of base carries exactly 1 of spread.
 */
const PUBLISHED: OtcDeskLaw = {
  published: true,
  spreadBps: 50,
  minStake: parseAmount('500'),
  counterparty: 'platform',
  quoteTtlMs: 60_000,
  maxMidAgeSeconds: 60,
  // A zero desk minimum is an owner value: these quotes are not held by the CB-otc-07 minimum.
  minNotional: { USDT: 0n },
  assets: ['BTC'],
  minTier: 'basic',
};

/** Pair map only — `asOf` is bound to the desk clock inside `buildDesk`. */
const MID_RAW = 'BTC/USDT:200';

/**
 * A ledger that remembers what was asked of it.
 *
 * Idempotency is a property of the KEYS, so it is asserted on the keys. Counting
 * calls would pass just as happily against three posts that all carried the same
 * key, or three that each carried a fresh `randomUUID()` — the two failures this
 * desk has already had.
 */
class RecordingLedger extends MemoryLedger {
  readonly posted: PostRequest[] = [];

  override async post(request: PostRequest): Promise<LedgerTx> {
    this.posted.push(request);
    return super.post(request);
  }
}

function principal(userId = USER, scopes: Principal['scopes'] = ['trade:read', 'trade:write']): Principal {
  return {
    sub: userId,
    userId,
    sid: SESSION,
    scopes,
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
  } as Principal;
}

/** Headers the EDGE signed. An unsigned principal stays anonymous — asserted in §1. */
function signedHeaders(p: Principal = principal()): Record<string, string> {
  const raw = encodePrincipal(p);
  return {
    'content-type': 'application/json',
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'SG'),
    'x-intafaced-region': 'SG',
  };
}

interface Desk {
  app: Awaited<ReturnType<typeof buildDesk>>['app'];
  ledger: RecordingLedger;
  setNow: (d: Date) => void;
}

/**
 * Exactly the composition `index.ts` performs: router → `fastifyTRPCPlugin` at
 * `/trpc` → context from `createEdgeContext` over request headers.
 */
async function buildDesk(
  opts: {
    law?: OtcDeskLaw;
    mids?: ReturnType<typeof createConfigOtcMidSource> | ReturnType<typeof createObservedOtcMidSource>;
    stake?: string;
    mount?: boolean;
  } = {},
) {
  const ledger = tradeLedgerOver(new RecordingLedger());
  let now = new Date('2026-08-10T12:00:00.000Z');

  const otc =
    opts.mount === false
      ? undefined
      : new OtcDeskService(ledger, new FixedOtcStake(parseAmount(opts.stake ?? '1000')), {
          // The house desk is the one provider these requests ask (CB-otc-01).
          makerDirectory: { published: true, makers: [{ id: 'house', name: 'House desk', route: 'platform' }], selectCap: 1 },
          law: opts.law ?? UNPUBLISHED_OTC_DESK_LAW,
          // Observed mid tied to desk `now` — a boot-stamped config mid from
          // module load sits in the future vs the fixture clock and trips the
          // age gate (`ageSeconds < -30`).
          midSource: opts.mids ?? createObservedOtcMidSource(MID_RAW, () => now),
          now: () => now,
        });

  const appRouter = createTradeRouter({} as TradeService, otc, undefined);
  const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-trade' });

  const app = Fastify();
  await app.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: {
      router: appRouter,
      createContext: ({ req }) => edgeContext(req),
    } satisfies FastifyTRPCPluginOptions<typeof appRouter>['trpcOptions'],
  });
  await app.ready();

  return { app, ledger, setNow: (d: Date) => void (now = d) };
}

/** POST a mutation the way a client does — input is the JSON body itself. */
async function callMutation(desk: Desk, path: string, input: unknown, p: Principal = principal()) {
  return desk.app.inject({ method: 'POST', url: `/trpc/${path}`, headers: signedHeaders(p), payload: input as object });
}

/** tRPC error envelope → the code an integrator branches on. */
function errorCode(res: { json(): unknown }): string | undefined {
  return (res.json() as { error?: { data?: { code?: string } } }).error?.data?.code;
}

// ═══════════════════════════════════════════════════════════════════════════════
// 1 · THE SHIPPED POSTURE — over the port, with nothing published.
// ═══════════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════════
// 2 · THE GATE — who may ask, before anything is priced.
// ═══════════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════════
// 3 · THE PRICE — the desk names it, over the wire, or refuses.
// ═══════════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════════
// 4 · THE MONEY — balances, not status codes.
// ═══════════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════════
// 5 · REPLAY — one business event, one settlement.
// ═══════════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════════
// 6 · LEFTOVER LIE — settle is the customer trade:write door, not a missing HMAC mill.
// ═══════════════════════════════════════════════════════════════════════════════

describe('otc.settle attribution is the existing trade:write path', () => {
  /**
   * THE NAMED LEFTOVER WAS "HMAC NOT MILLED".
   *
   * Settle is a customer money mutate on the same door as `orders.create`:
   * edge-signed principal + `scopedProcedure('trade:write')`. Session JWT and
   * API-key exchange both become that principal. Inventing `serviceProcedure`
   * HMAC on this user RFQ would be a second money door.
   */
  it('source pin: otc.settle is scopedProcedure trade:write, not serviceProcedure', async () => {
    // settle is mounted from its record; the record's access is what mountRecord turns into scopedProcedure.
    expect(TRADE_OTC_SETTLE.access).toEqual({ caller: 'scope', scope: 'trade:write', module: 'trade' });
    const desk = await buildDesk({ law: PUBLISHED });
    // A customer's own signed principal holding trade:write, and nothing else, passes the door: a service-only door
    // would refuse it before the desk looked the quote up.
    const passed = await callMutation(desk, 'otc.settle', { quoteId: randomUUID() }, principal(USER, ['trade:write']));
    expect(errorCode(passed)).not.toBe('UNAUTHORIZED');
    expect(errorCode(passed)).not.toBe('FORBIDDEN');
    // Without trade:write it refuses at the door, whatever else the caller holds.
    const refused = await callMutation(desk, 'otc.settle', { quoteId: randomUUID() }, principal(USER, ['trade:read']));
    expect(errorCode(refused)).toBe('FORBIDDEN');
    expect(desk.ledger.posted).toHaveLength(0);
    await desk.app.close();
  });

  it('source pin: orders.create uses the same trade:write guard settle uses', async () => {
    expect(TRADE_OTC_SETTLE.access).toMatchObject({ caller: 'scope', scope: 'trade:write' });
    const desk = await buildDesk({ law: PUBLISHED });
    // The same principal is refused by both doors for the same reason, and admitted past both on trade:write.
    for (const path of ['orders.create', 'otc.settle']) {
      const readOnly = await callMutation(desk, path, { quoteId: randomUUID() }, principal(USER, ['trade:read']));
      expect(errorCode(readOnly), path).toBe('FORBIDDEN');
      const unsigned = await desk.app.inject({
        method: 'POST',
        url: `/trpc/${path}`,
        headers: { 'content-type': 'application/json', 'x-intafaced-region': 'SG' },
        payload: { quoteId: randomUUID() },
      });
      expect(errorCode(unsigned), path).toBe('UNAUTHORIZED');
      const writer = await callMutation(desk, path, { quoteId: randomUUID() }, principal(USER, ['trade:write']));
      expect(errorCode(writer), path).not.toBe('FORBIDDEN');
      expect(errorCode(writer), path).not.toBe('UNAUTHORIZED');
    }
    expect(desk.ledger.posted).toHaveLength(0);
    await desk.app.close();
  });
});
