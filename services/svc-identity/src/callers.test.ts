import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import { SESSION_SCOPES, type Principal } from '@intafaced/auth';
import { procedureCallers } from '@intafaced/contracts/trpc';
import type { CallerRule, Context } from '@intafaced/contracts';
import { bootIdentity } from './boot.testkit.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const stub: unknown = new Proxy(function stub() {}, {
  get: (_t, key) => (key === 'then' ? undefined : key === Symbol.toPrimitive ? () => '' : stub),
  apply: () => stub,
});

const USER = '11111111-1111-4111-8111-111111111111';
const session = {
  sub: USER,
  userId: USER,
  sid: '22222222-2222-4222-8222-222222222222',
  scopes: [...SESSION_SCOPES],
  tier: 'full',
  mfa: true,
  expiresAt: new Date(TEST_NOW_MS + 60_000),
} as Principal;
const key = { ...session, kid: 'key-1' } as Principal;
const subAccount = { ...session, sub_account: '33333333-3333-4333-8333-333333333333' } as Principal;

function ctx(principal: Principal): Context {
  return { principal, service: null, region: 'GB', requestId: 'callers' };
}

async function outcome(api: unknown, principal: Principal, path: string): Promise<string> {
  const caller = (api as { createCaller(c: Context): unknown }).createCaller(ctx(principal));
  const fn = path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], caller) as (i?: unknown) => Promise<unknown>;
  try {
    await fn(undefined);
    return 'ran';
  } catch (err) {
    return (err as { code?: string }).code ?? 'threw';
  }
}

describe('svc-identity callers', async () => {
  const { appRouter: api } = await bootIdentity();
  const rows = procedureCallers(api);
  const named = (rule: CallerRule) => rows.filter((r) => r.caller === rule).map((r) => r.path);

  it.each(named('person'))('%s refuses an API key and a sub-account token before it runs', async (path) => {
    expect(await outcome(api, key, path)).toBe('FORBIDDEN');
    expect(await outcome(api, subAccount, path)).toBe('FORBIDDEN');
  });

  it.each(named('operator'))('%s refuses an ordinary session and an API key', async (path) => {
    expect(await outcome(api, session, path)).toBe('FORBIDDEN');
    expect(await outcome(api, key, path)).toBe('FORBIDDEN');
  });
});
