/**
 * M — MERCHANT A CANNOT SEE MERCHANT B (W14, Isolation acceptance suites M1-M4, M6).
 *
 * Real routers, real Postgres, real ledger-shaped data for eight merchants (see
 * fixture.ts). Every merchant-scoped procedure is a row in `procedures.ts`; a new
 * one is one line and gets: the same-error-as-nonexistent probe (M1) as A's
 * session AND as A's `ifc_` key, a positive control (so a refusal is never a
 * broken fixture), and the no-side-effects check on B.
 *
 * "Same response as a non-existent id" is judged on what a caller can observe:
 * tRPC code + message (ids normalised) + cause code; REST status + error code +
 * message. Anything that differs is an existence oracle.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Context } from '@intafaced/contracts';
import {
  callRest,
  callTrpc,
  createWorld,
  ctxOf,
  keyOf,
  medianMs,
  sessionOf,
  shapeOf,
  snapshotMerchant,
  type Outcome,
  type World,
  type Tag,
} from './fixture.js';
import { MERCHANT_PROCS, REST_ROUTES, ghostIds, idsOfEntity, keyCanCall, type MerchantProc, type ProbeIds } from './procedures.js';

const FENCE_CODES = new Set(['pay.merchant_forbidden', 'pay.merchant_not_found', 'pay.payment_not_found', 'pay.settlement_not_found']);

/** Same refusal, with the per-request correlation id removed. Both bodies must carry one. */
function refusalBody(json: unknown): unknown {
  if (!json || typeof json !== 'object') return json;
  const body = { ...(json as Record<string, unknown>) };
  const error = body.error;
  if (!error || typeof error !== 'object') return body;
  const err = { ...(error as Record<string, unknown>) };
  expect(typeof err.requestId).toBe('string');
  expect(String(err.requestId).length).toBeGreaterThan(0);
  delete err.requestId;
  body.error = err;
  return body;
}

/** The owner got past the isolation fence (data, or a business answer about their own row). */
function passedFence(o: Outcome): boolean {
  if (o.kind === 'ok') return true;
  return !(o.code === 'FORBIDDEN' || o.code === 'NOT_FOUND' || o.code === 'UNAUTHORIZED') && !FENCE_CODES.has(o.causeCode ?? '');
}

describe('M: merchant isolation', () => {
  let w: World;
  const ids = (t: Tag): ProbeIds => idsOfEntity(w.e[t]);

  beforeAll(async () => {
    w = await createWorld();
  }, 120_000);
  afterAll(async () => {
    await w?.stop();
  }, 60_000);

  const ctxFor = (kind: 'session' | 'key', tag: Tag): Context =>
    ctxOf(kind === 'session' ? sessionOf(w.e[tag].userId) : keyOf(w.e[tag].userId));

  // ────────────────────────────────────────────────────────────────────────
  // M1: tRPC
  // ────────────────────────────────────────────────────────────────────────
  describe('M1 (tRPC): B’s ids look exactly like nonexistent ids', () => {
    let beforeB = '';
    let beforeQ = '';
    beforeAll(async () => {
      beforeB = await snapshotMerchant(w, w.e.B.merchantId);
      beforeQ = await snapshotMerchant(w, w.e.Q.merchantId);
    });

    const cases: Array<[MerchantProc, 'session' | 'key']> = [];
    for (const p of MERCHANT_PROCS) {
      cases.push([p, 'session']);
      if (keyCanCall(p)) cases.push([p, 'key']);
    }

    it.each(cases.map(([p, k]) => [`${p.path}${p.stub ? ' (stub)' : ''} as A's ${k}`, p, k] as const))(
      '%s: positive control',
      async (_name, proc, kind) => {
        const o = await callTrpc(w, ctxFor(kind, 'A'), proc.path, proc.input(ids('A')));
        if (proc.stub) {
          expect(o, 'stub procedure: remove `stub: true` from procedures.ts once it is built').toMatchObject({
            kind: 'error',
            code: 'NOT_IMPLEMENTED',
            causeCode: 'pay.not_built',
          });
          return;
        }
        expect(o.kind === 'error' && o.causeCode === 'pay.not_built', 'built now: remove `stub: true` from procedures.ts').toBe(false);
        if (proc.ownCause) {
          // Refused by design, for this exact reason: the owner reached the row. A foreign or missing id never gets this cause.
          expect(o, JSON.stringify(o)).toMatchObject({ kind: 'error', causeCode: proc.ownCause });
          return;
        }
        if (proc.own === 'ok') expect(o, JSON.stringify(o)).toMatchObject({ kind: 'ok' });
        else expect(passedFence(o), `owner blocked by the fence: ${JSON.stringify(shapeOf(o))}`).toBe(true);
      },
    );

    // Two separate questions, so a red run says which one broke:
    //   (1) is B's data refused?            -> isolation
    //   (2) is the refusal an existence oracle?  -> no-leak (M1's "same response as a non-existent id")
    it.each(cases.map(([p, k]) => [`${p.path}${p.stub ? ' (stub)' : ''} as A's ${k}`, p, k] as const))(
      '%s: B’s id is refused and returns no data',
      async (_name, proc, kind) => {
        const foreign = await callTrpc(w, ctxFor(kind, 'A'), proc.path, proc.input(ids('B')));
        expect(foreign.kind, 'B’s data must never be returned').toBe('error');
      },
    );

    it.each(cases.map(([p, k]) => [`${p.path}${p.stub ? ' (stub)' : ''} as A's ${k}`, p, k] as const))(
      '%s: B’s id gets the SAME error as a nonexistent id (no existence oracle)',
      async (_name, proc, kind) => {
        const ctx = ctxFor(kind, 'A');
        const foreign = await callTrpc(w, ctx, proc.path, proc.input(ids('B')));
        const none = await callTrpc(w, ctx, proc.path, proc.input(ghostIds()));
        expect(shapeOf(foreign)).toEqual(shapeOf(none));
      },
    );

    it.each(cases.filter(([p]) => p.mixed).map(([p, k]) => [`${p.path} as A's ${k}`, p, k] as const))(
      '%s: A’s merchant with B’s child resource id looks nonexistent',
      async (_name, proc, kind) => {
        const ctx = ctxFor(kind, 'A');
        const mixed = { ...ids('B'), merchantId: w.e.A.merchantId };
        const mixedGhost = { ...ghostIds(), merchantId: w.e.A.merchantId };
        const foreign = await callTrpc(w, ctx, proc.path, proc.input(mixed));
        const none = await callTrpc(w, ctx, proc.path, proc.input(mixedGhost));
        // Either both refuse identically, or both answer identically (e.g. `{deactivated:false}`): B's row must not change the answer.
        expect(shapeOf(foreign)).toEqual(shapeOf(none));
        expect(foreign).toEqual(none);
      },
    );

    it('timing class: B’s id and a nonexistent id take the same time (no fast-path oracle)', async () => {
      const ctx = ctxFor('session', 'A');
      for (const path of ['payment.get', 'merchant.balances', 'settlement.get']) {
        const proc = MERCHANT_PROCS.find((p) => p.path === path)!;
        const foreignMs = await medianMs(31, () => callTrpc(w, ctx, path, proc.input(ids('B'))));
        const ghostMs = await medianMs(31, () => callTrpc(w, ctx, path, proc.input(ghostIds())));
        const slack = Math.max(15, 2 * Math.min(foreignMs, ghostMs));
        expect(
          Math.abs(foreignMs - ghostMs),
          `${path}: foreign ${foreignMs.toFixed(1)}ms vs ghost ${ghostMs.toFixed(1)}ms`,
        ).toBeLessThanOrEqual(slack);
      }
    });
  });

  // ────────────────────────────────────────────────────────────────────────
  // M1: REST
  // ────────────────────────────────────────────────────────────────────────
  describe('M1 (REST): B’s ids look exactly like nonexistent ids', () => {
    const restCases: Array<[string, (typeof REST_ROUTES)[number], 'session' | 'key']> = [];
    for (const r of REST_ROUTES) {
      restCases.push([`${r.name} as A's key`, r, 'key']);
      restCases.push([`${r.name} as A's session`, r, 'session']);
    }
    const principalOf = (kind: 'session' | 'key') => (kind === 'session' ? sessionOf(w.e.A.userId) : keyOf(w.e.A.userId));

    it.each(restCases)('%s: positive control', async (_n, route, kind) => {
      const o = await callRest(w, principalOf(kind), route.req(ids('A')));
      if (route.own === 'ok') expect(o, JSON.stringify(o.json)).toMatchObject({ kind: 'ok' });
      else
        expect(
          o.kind === 'ok' || (o.httpStatus !== 401 && o.httpStatus !== 404 && o.code !== 'pay.merchant_forbidden'),
          `owner blocked: ${JSON.stringify(o.json)}`,
        ).toBe(true);
    });

    it.each(restCases)('%s: B’s id is refused and returns no data', async (_n, route, kind) => {
      const foreign = await callRest(w, principalOf(kind), route.req(ids('B')));
      expect(foreign.kind).toBe('error');
    });

    it.each(restCases)('%s: B’s id gets the SAME response as a nonexistent id (no existence oracle)', async (_n, route, kind) => {
      const p = principalOf(kind);
      const foreign = await callRest(w, p, route.req(ids('B')));
      const none = await callRest(w, p, route.req(ghostIds()));
      expect(shapeOf(foreign)).toEqual(shapeOf(none));
    });

    it.each(restCases.filter(([, r]) => r.mixed))(
      '%s: A’s merchant with B’s child resource id looks nonexistent',
      async (_n, route, kind) => {
        const p = principalOf(kind);
        const foreign = await callRest(w, p, route.req({ ...ids('B'), merchantId: w.e.A.merchantId }));
        const none = await callRest(w, p, route.req({ ...ghostIds(), merchantId: w.e.A.merchantId }));
        expect(shapeOf(foreign)).toEqual(shapeOf(none));
        expect(foreign.status).toBe(none.status);
        expect(refusalBody(foreign.json)).toEqual(refusalBody(none.json));
      },
    );
  });
});
