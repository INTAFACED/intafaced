/**
 * A LIQUIDATION RUNG IS A STATE MACHINE ON ONE POSITION ROW.
 *
 * Every test below is a reproduced money defect (or its neighbour) from the
 * review of the first stored-plan attempt. The harness models what the real
 * ledger will soon enforce: a reused idempotency key carrying a DIFFERENT body is
 * refused, so a rung that is re-planned at a new mark wedges instead of
 * silently double-booking.
 *
 * The memory rung store models the SQL store's lock semantic (each of `begin` /
 * `apply` is one atomic step), so interleaved ticks here meet the outcomes
 * Postgres produces; `liquidation-rung-store.pg.test.ts` runs the same laws
 * against a real database.
 */
import { describe, expect, it } from 'vitest';
import { parseAmount as amt, type PostRequest } from '@intafaced/ledger-client';
import { decodeRungPlan, encodeRungPlan, type RungPlan } from './liquidation-rungs.js';
import { postRecipeRequest } from '@intafaced/ledger-client/post-recipe';
import { futuresLossCall, futuresReleaseCall } from './close-calls.js';

const USER = '11111111-1111-4111-8111-111111111111';

/** The posts the door builds for a plan's calls. */
const built = (plan: RungPlan) => plan.calls.map((c) => postRecipeRequest(c).request);
const body = (req: PostRequest) => JSON.stringify(req, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v));

describe('plan codec', () => {
  /** A plan as a rung stored before rungs kept door calls wrote it: the built bodies, amounts as decimal-integer strings. */
  const storedBodies = (bodies: PostRequest[]) => ({
    recipes: bodies.map((b) => ({ ...b, entries: b.entries.map((e) => ({ ...e, amount: e.amount.toString() })) })),
    sizeClosed: amt('10').toString(),
    marginRemaining: '0',
    marginTaken: amt('70').toString(),
    releaseShort: '0',
    lossShort: '0',
    reason: 'ladder_full_close',
    fromInsurance: amt('5').toString(),
    marginAsset: 'USDT',
  });

  it('#12346: a stored insurance-only loss (two house entries, no user entry) decodes to its door call with the position owner', () => {
    const call = futuresLossCall({
      lossId: 'liq:pos-1:rung:r1:loss',
      positionId: 'pos-1',
      userId: USER,
      assetId: 'USDT',
      fromMargin: 0n,
      fromInsurance: amt('160'),
    });
    const loss = postRecipeRequest(call).request;
    expect(loss.entries.map((e) => e.account.ownerType)).toEqual(['house', 'house']);
    const back = decodeRungPlan(JSON.parse(JSON.stringify(storedBodies([loss]))), USER);
    expect(back.calls).toEqual([call]);
    expect(back.bodiesNotCalls).toBeUndefined();
    // Without the owner the body cannot be named as a call: it refuses for an operator, never replays with a guessed user.
    expect(decodeRungPlan(JSON.parse(JSON.stringify(storedBodies([loss])))).bodiesNotCalls).toEqual([loss.idempotencyKey]);
  });

  /**
   * The previous release's rung reader: it maps `recipes` unconditionally and posts each body as stored. A rollback onto
   * that release must read every rung this code writes.
   */
  const previousReleaseReader = (encoded: {
    recipes: (Omit<PostRequest, 'entries'> & { entries: (Omit<PostRequest['entries'][number], 'amount'> & { amount: string })[] })[];
  }): PostRequest[] => encoded.recipes.map((r) => ({ ...r, entries: r.entries.map((e) => ({ ...e, amount: BigInt(e.amount) })) }));

  it('#12346: a rung this code writes is read by the reader before #12262 as the exact bodies the door builds', () => {
    const plan: RungPlan = {
      calls: [
        futuresLossCall({
          lossId: 'liq:pos-1:rung:r1:loss',
          positionId: 'pos-1',
          userId: USER,
          assetId: 'USDT',
          fromMargin: amt('70'),
          fromInsurance: 0n,
        }),
        futuresReleaseCall({ releaseId: 'rung:r1', positionId: 'pos-1', userId: USER, assetId: 'USDT', amount: amt('30'), fee: amt('1') }),
      ],
      sizeClosed: amt('10'),
      marginRemaining: 0n,
      marginTaken: amt('70'),
      releaseShort: 0n,
      lossShort: 0n,
      reason: 'ladder_full_close',
      fromInsurance: 0n,
      marginAsset: 'USDT',
    };
    const stored = JSON.parse(JSON.stringify(encodeRungPlan(plan)));
    expect(previousReleaseReader(stored).map(body)).toEqual(built(plan).map(body));
    // And this reader still takes the calls, never re-reading the bodies written beside them.
    expect(decodeRungPlan(stored)).toEqual(plan);
  });
});
