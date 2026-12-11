import { describe, expect, it } from 'vitest';
import { TRPCError } from '@trpc/server';
import { fetchRequestHandler } from '@trpc/server/adapters/fetch';
import { algoRefusalDetails, publicProcedure, retryAfterSecondsOf, conflictProfile, router, type Context } from './trpc.js';

class FakeAuthError extends Error {
  constructor(
    readonly code: string,
    readonly details?: { retryAfterSeconds?: number; accountState?: unknown },
  ) {
    super('refused');
  }
}

const app = router({
  lockedOut: publicProcedure.query(() => {
    throw new TRPCError({
      code: 'TOO_MANY_REQUESTS',
      message: 'x',
      cause: new FakeAuthError('auth.too_many_attempts', { retryAfterSeconds: 842 }),
    });
  }),
  kycLockedOut: publicProcedure.query(() => {
    throw new TRPCError({
      code: 'TOO_MANY_REQUESTS',
      message: 'x',
      cause: new FakeAuthError('kyc.attempts_exhausted', { retryAfterSeconds: 3599.2 }),
    });
  }),
  liftTooSoon: publicProcedure.query(() => {
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message: 'x',
      cause: { code: 'identity.self_freeze_lift_too_soon', availableAt: '2026-10-29T16:00:00.000Z', details: { retryAfterSeconds: 29.4 } },
    });
  }),
  otherWithDetails: publicProcedure.query(() => {
    throw new TRPCError({
      code: 'UNAUTHORIZED',
      message: 'x',
      cause: new FakeAuthError('auth.invalid_credentials', { retryAfterSeconds: 5 }),
    });
  }),
  closedAccount: publicProcedure.query(() => {
    throw new TRPCError({ code: 'FORBIDDEN', message: 'x', cause: new FakeAuthError('auth.account_frozen', { accountState: 'closed' }) });
  }),
  frozenNoState: publicProcedure.query(() => {
    throw new TRPCError({ code: 'FORBIDDEN', message: 'x', cause: new FakeAuthError('auth.account_frozen') });
  }),
});

async function wireData(path: string): Promise<Record<string, unknown>> {
  const res = await fetchRequestHandler({
    endpoint: '/trpc',
    req: new Request(`http://localhost/trpc/${path}`),
    router: app,
    createContext: () => ({}) as Context,
  });
  return ((await res.json()) as { error: { data: Record<string, unknown> } }).error.data;
}

describe('errorFormatter retryAfterSeconds', () => {
  it('reaches the client for auth.too_many_attempts, alongside the code', async () => {
    const data = await wireData('lockedOut');
    expect(data.retryAfterSeconds).toBe(842);
    expect(data.cause).toEqual({ code: 'auth.too_many_attempts' });
    expect(data.httpStatus).toBe(429);
  });



  it('is not added to any other error, even one that carries the same field', async () => {
    const data = await wireData('otherWithDetails');
    expect(data).not.toHaveProperty('retryAfterSeconds');
  });


  it('ignores junk values', () => {
    expect(retryAfterSecondsOf(new FakeAuthError('auth.too_many_attempts', { retryAfterSeconds: Number.NaN }))).toBeUndefined();
    expect(retryAfterSecondsOf(new FakeAuthError('auth.too_many_attempts', { retryAfterSeconds: -3 }))).toBeUndefined();
    expect(retryAfterSecondsOf(new FakeAuthError('auth.too_many_attempts'))).toBeUndefined();
    expect(retryAfterSecondsOf(undefined)).toBeUndefined();
    expect(retryAfterSecondsOf(new FakeAuthError('auth.too_many_attempts', { retryAfterSeconds: 1.2 }))).toBe(2);
    expect(retryAfterSecondsOf(new FakeAuthError('auth.email_confirm_rate_limited', { retryAfterSeconds: 90 }))).toBe(90);
    expect(retryAfterSecondsOf(new FakeAuthError('identity.resend_too_soon', { retryAfterSeconds: 25 }))).toBe(25);
    expect(retryAfterSecondsOf(new FakeAuthError('auth.invalid_credentials', { retryAfterSeconds: 90 }))).toBeUndefined();
  });

  it('returns the current profile only on a version conflict', async () => {
    const conflict = router({
      stale: publicProcedure.query(() => {
        const cause = new FakeAuthError('identity.profile_version_conflict');
        Object.assign(cause, { profile: { displayName: 'Ada', locale: 'en', region: 'DE', version: 2 } });
        throw new TRPCError({ code: 'CONFLICT', message: 'stale', cause });
      }),
    });
    const res = await fetchRequestHandler({
      endpoint: '/trpc',
      req: new Request('http://localhost/trpc/stale'),
      router: conflict,
      createContext: () => ({}) as Context,
    });
    const data = ((await res.json()) as { error: { data: Record<string, unknown> } }).error.data;
    expect(data.profile).toEqual({ displayName: 'Ada', locale: 'en', region: 'DE', version: 2 });
    expect(conflictProfile(undefined)).toBeUndefined();
  });
});


describe('errorFormatter algo creation amounts', () => {
  it('copies exact decimal strings for an insufficient-balance refusal and keeps the code', async () => {
    const cause = Object.assign(new Error('short'), {
      code: 'trade.algo_insufficient_balance',
      data: {
        asset: 'USDT',
        required: '60000000',
        available: '100',
        fee: '2',
        feeAsset: 'BTC',
        sliceQty: '1000',
        note: 'AlgoMarkPolicy.maxAgeSeconds is unset',
      },
    });
    const refused = router({
      short: publicProcedure.query(() => {
        throw new TRPCError({ code: 'BAD_REQUEST', message: cause.message, cause });
      }),
    });
    const res = await fetchRequestHandler({
      endpoint: '/trpc',
      req: new Request('http://localhost/trpc/short'),
      router: refused,
      createContext: () => ({}) as Context,
    });
    const data = ((await res.json()) as { error: { data: Record<string, unknown> } }).error.data;
    expect(data.cause).toEqual({ code: 'trade.algo_insufficient_balance' });
    expect(data.algo).toEqual({
      asset: 'USDT',
      required: '60000000',
      available: '100',
      fee: '2',
      feeAsset: 'BTC',
      sliceQty: '1000',
    });
    expect(JSON.stringify(data.algo)).not.toMatch(/AlgoMarkPolicy/);
  });

  it('drops amounts that are not decimal strings, and ignores other codes', () => {
    expect(
      algoRefusalDetails({ code: 'trade.algo_insufficient_balance', data: { asset: 'USDT', required: 'not-a-number' } }),
    ).toBeUndefined();
    expect(algoRefusalDetails({ code: 'trade.algo_price_band', data: { asset: 'USDT', required: '1' } })).toBeUndefined();
    expect(algoRefusalDetails(undefined)).toBeUndefined();
  });
});






describe('errorFormatter never sends the server stack (#10604)', () => {
  const failing = router({
    refused: publicProcedure.query(() => {
      throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Invalid credentials', cause: new FakeAuthError('auth.invalid_credentials') });
    }),
    crashed: publicProcedure.mutation(() => {
      throw new Error('boom');
    }),
  });

  async function body(path: string, method: 'GET' | 'POST'): Promise<string> {
    const res = await fetchRequestHandler({
      endpoint: '/trpc',
      req: new Request(`http://localhost/trpc/${path}`, method === 'POST' ? { method, body: '{}' } : undefined),
      router: failing,
      createContext: () => ({}) as Context,
    });
    return res.text();
  }

  for (const [path, method] of [
    ['refused', 'GET'],
    ['crashed', 'POST'],
  ] as const) {
    it(`${path}: the reply carries its code and message, and no stack or file path`, async () => {
      const text = await body(path, method);
      const error = (JSON.parse(text) as { error: { message: string; data: Record<string, unknown> } }).error;
      expect(error.data).not.toHaveProperty('stack');
      expect(text).not.toMatch(/\bat\s+\S+\s+\(|file:\/\/|\.[cm]?[jt]s:\d+/);
      expect(typeof error.data.code).toBe('string');
      expect(error.message.length).toBeGreaterThan(0);
    });
  }
});
