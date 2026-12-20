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
  // Catches: a refusal leaving the door with a status its record does not declare (a blank value as a 500, a stale write
  // as BAD_REQUEST), or the editor recorded as someone other than the founder the authority named; the mapping is a
  // runtime table that types do not tie to the record, and PROCEDURE_REFUSALS_STRICT turns a mismatch into a failure here.
  it('answers a founder, records the founder it names, and refuses each blank and each bad write with its declared status', async () => {
    const { api } = mount();
    const none = await refused(api.quote({ providerId: 'test-acquirer', assetCode: 'USD', amount: '1' }));
    expect([none.code, none.cause?.code]).toEqual(['PRECONDITION_FAILED', 'pay.provider_terms_unset']);

    const saved = await api.set({ ...SIGNED, reserve: null });
    expect(saved).toMatchObject({ version: 1, updatedBy: 'founder-a' });
    const reserve = await refused(api.quote({ providerId: 'test-acquirer', assetCode: 'USD', amount: '1' }));
    expect([reserve.code, reserve.cause?.code]).toEqual(['PRECONDITION_FAILED', 'pay.provider_reserve_terms_unset']);
    const precision = await refused(api.quote({ providerId: 'test-acquirer', assetCode: 'USD', amount: '1.001' }));
    expect([precision.code, precision.cause?.code]).toEqual(['BAD_REQUEST', 'pay.provider_amount_precision']);

    await api.set({ ...SIGNED, expectedVersion: 1 });
    expect(await api.quote({ providerId: 'test-acquirer', assetCode: 'USD', amount: '100' })).toMatchObject({
      fee: '3.2',
      net: '96.8',
      reserve: { kind: 'rolling', held: '9.68' },
    });
    const exists = await refused(api.set(SIGNED));
    expect([exists.code, exists.cause?.code]).toEqual(['CONFLICT', 'pay.provider_terms_exists']);
    const stale = await refused(api.set({ ...SIGNED, rounding: 'up', expectedVersion: 1 }));
    expect([stale.code, stale.cause?.code]).toEqual(['CONFLICT', 'pay.provider_terms_version_conflict']);
    const missing = await refused(api.set({ ...SIGNED, providerId: 'test-other', expectedVersion: 1 }));
    expect([missing.code, missing.cause?.code]).toEqual(['NOT_FOUND', 'pay.provider_terms_not_found']);
    const same = await refused(api.set({ ...SIGNED, expectedVersion: 2 }));
    expect([same.code, same.cause?.code]).toEqual(['BAD_REQUEST', 'pay.provider_terms_unchanged']);
    expect((await api.history({ providerId: 'test-acquirer' })).map((e) => e.version)).toEqual([2, 1]);
  });

  // Catches: a provider's contract terms read or rewritten by someone who is not a founder; the guard is middleware
  // that types cannot see, and a router built without it still compiles.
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
  // Catches: the doors missing from the running service (mounted only when a dependency nobody passes is set) or the
  // database touched while mounting, which would make a blank setting fail at start-up; nothing else builds the namespaces with a database.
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
});
