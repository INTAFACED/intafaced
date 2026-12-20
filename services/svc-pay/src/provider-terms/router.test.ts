import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSION_SCOPES, type Principal } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { MerchantControlError } from '../merchant-account-controls.js';
import { createPayNamespaces, findUnguardedFounderProcedures, FOUNDER_ONLY_PREFIXES } from '../namespaces/index.js';
import { MemoryProviderTermsStore } from './memory-store.testkit.js';
import { createProviderTermsRouter } from './router.js';

const principal: Principal = {
  userId: 'founder-a',
  sub: 'founder-a',
  sid: 'session-a',
  scopes: [...SESSION_SCOPES],
  mfa: true,
  tier: 'full',
  expiresAt: new Date('2099-01-01T00:00:00.000Z'),
};
const ctx: Context = { principal, service: null, region: 'DE', requestId: 'r-1' };

const SIGNED = {
  providerId: 'test-acquirer',
  fees: [{ assetCode: 'USD', decimals: 2, percent: '2.9', fixed: '0.30' }],
  rounding: 'half_up' as const,
  reserve: { kind: 'rolling' as const, percent: '10', holdDays: 90, basis: 'net' as const },
  expectedVersion: null,
  reason: 'TEST record the signed terms',
};

type Refused = { code: string; cause?: { code?: string } };
async function refused(p: Promise<unknown>): Promise<Refused> {
  try {
    await p;
  } catch (err) {
    return err as Refused;
  }
  throw new Error('expected the call to be refused');
}

beforeEach(() => vi.stubEnv('PROCEDURE_REFUSALS_STRICT', '1'));
afterEach(() => vi.unstubAllEnvs());

function mount(authority: (ctx: Context) => Promise<string> = async () => 'founder-a') {
  const store = new MemoryProviderTermsStore();
  const api = createProviderTermsRouter({ founderAuthority: authority, store }).createCaller(ctx);
  return { store, api };
}

describe('founderAdmin.providerTerms', () => {
  it('a founder records terms and quotes from them; the actor is the founder the authority names', async () => {
    const { api } = mount();
    const saved = await api.set(SIGNED);
    expect(saved).toMatchObject({ providerId: 'test-acquirer', version: 1, updatedBy: 'founder-a' });
    expect(await api.list({})).toEqual({ providers: [saved] });
    expect(await api.quote({ providerId: 'test-acquirer', assetCode: 'USD', amount: '100' })).toEqual({
      providerId: 'test-acquirer',
      termsVersion: 1,
      assetCode: 'USD',
      amount: '100',
      fee: '3.2',
      net: '96.8',
      reserve: { kind: 'rolling', held: '9.68', holdDays: 90, basis: 'net' },
    });
    expect((await api.history({ providerId: 'test-acquirer' })).map((e) => e.version)).toEqual([1]);
  });

  it('a blank value refuses at the call with its typed code, as the record declares', async () => {
    const { api } = mount();
    const none = await refused(api.quote({ providerId: 'test-acquirer', assetCode: 'USD', amount: '1' }));
    expect(none.code).toBe('PRECONDITION_FAILED');
    expect(none.cause?.code).toBe('pay.provider_terms_unset');

    await api.set({ ...SIGNED, reserve: null });
    const reserve = await refused(api.quote({ providerId: 'test-acquirer', assetCode: 'USD', amount: '1' }));
    expect(reserve.code).toBe('PRECONDITION_FAILED');
    expect(reserve.cause?.code).toBe('pay.provider_reserve_terms_unset');

    const precision = await refused(api.quote({ providerId: 'test-acquirer', assetCode: 'USD', amount: '1.001' }));
    expect(precision.code).toBe('BAD_REQUEST');
    expect(precision.cause?.code).toBe('pay.provider_amount_precision');
  });

  it('a stale or repeated change refuses with the status its record declares', async () => {
    const { api } = mount();
    await api.set(SIGNED);
    const exists = await refused(api.set(SIGNED));
    expect([exists.code, exists.cause?.code]).toEqual(['CONFLICT', 'pay.provider_terms_exists']);
    const stale = await refused(api.set({ ...SIGNED, rounding: 'up', expectedVersion: 4 }));
    expect([stale.code, stale.cause?.code]).toEqual(['CONFLICT', 'pay.provider_terms_version_conflict']);
    const missing = await refused(api.set({ ...SIGNED, providerId: 'test-other', expectedVersion: 1 }));
    expect([missing.code, missing.cause?.code]).toEqual(['NOT_FOUND', 'pay.provider_terms_not_found']);
    const same = await refused(api.set({ ...SIGNED, expectedVersion: 1 }));
    expect([same.code, same.cause?.code]).toEqual(['BAD_REQUEST', 'pay.provider_terms_unchanged']);
  });

  it('refuses money sent as a JSON number before anything is stored', async () => {
    const { api, store } = mount();
    const asNumber: unknown = { ...SIGNED, fees: [{ ...SIGNED.fees[0]!, fixed: 0.3 }] };
    // oxlint-disable-next-line typescript/consistent-type-assertions -- sends money as a JSON number on purpose, past the compile-time type
    const err = await refused(api.set(asNumber as typeof SIGNED));
    expect(err.code).toBe('BAD_REQUEST');
    expect(store.events).toEqual([]);
  });

  it('someone the founder authority refuses reads and changes nothing', async () => {
    const { api, store } = mount(async () => {
      throw new MerchantControlError('founder.denied');
    });
    expect((await refused(api.list({}))).code).toBe('FORBIDDEN');
    expect((await refused(api.set(SIGNED))).code).toBe('FORBIDDEN');
    expect(store.rows.size).toBe(0);
  });
});

describe('mounting', () => {
  it('mounts under founderAdmin behind founder authority whenever the service has its database, without touching it', () => {
    const sql = new Proxy(
      {},
      {
        get: () => {
          throw new Error('the database was touched while mounting');
        },
      },
    );
    const routes = createPayNamespaces({ founderAuthority: async () => 'founder-a', sql: sql as never });
    const paths = Object.keys(routes._def.procedures);
    expect(paths.filter((p) => p.startsWith('founderAdmin.providerTerms.')).sort()).toEqual([
      'founderAdmin.providerTerms.history',
      'founderAdmin.providerTerms.list',
      'founderAdmin.providerTerms.quote',
      'founderAdmin.providerTerms.set',
    ]);
    expect(findUnguardedFounderProcedures(routes, FOUNDER_ONLY_PREFIXES)).toEqual([]);
  });

  it('is absent, not half-mounted, without a database', () => {
    const routes = createPayNamespaces({ founderAuthority: async () => 'founder-a' });
    const paths = Object.keys(routes._def.procedures);
    expect(paths.some((p) => p.startsWith('founderAdmin.providerTerms.'))).toBe(false);
  });
});
