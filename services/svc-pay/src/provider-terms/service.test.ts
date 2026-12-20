import { describe, expect, it } from 'vitest';
import type { ProviderTermsSetInput } from '@intafaced/contracts/pay-provider-terms-procedures';
import { ProviderTermsError } from './errors.js';
import { MemoryProviderTermsStore } from './memory-store.testkit.js';
import { ProviderTermsService } from './service.js';

const FOUNDER = 'founder-a';

const SIGNED: ProviderTermsSetInput = {
  providerId: 'test-acquirer',
  fees: [
    { assetCode: 'USD', decimals: 2, percent: '2.90', fixed: '0.30' },
    { assetCode: 'EUR', decimals: 2, percent: '1.4', fixed: '0.25' },
  ],
  rounding: 'half_up',
  reserve: { kind: 'rolling', percent: '10.00', holdDays: 90, basis: 'gross' },
  expectedVersion: null,
  reason: 'TEST record the signed terms',
};

const BLANK: ProviderTermsSetInput = {
  providerId: 'test-acquirer',
  fees: null,
  rounding: null,
  reserve: null,
  expectedVersion: null,
  reason: 'TEST provider named, terms not yet signed',
};

function fresh() {
  const store = new MemoryProviderTermsStore();
  return { store, service: new ProviderTermsService(store) };
}

async function refusal(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    if (err instanceof ProviderTermsError) return err.code;
    throw err;
  }
  throw new Error('expected a typed refusal');
}

describe('provider terms are owner settings', () => {
  it('starts with nothing recorded and refuses only when a blank value is used', async () => {
    const { service } = fresh();
    expect(await service.list()).toEqual({ providers: [] });
    expect(await refusal(service.contractedFee('test-acquirer', 'USD', '100'))).toBe('pay.provider_terms_unset');
    expect(await refusal(service.reserveHeld('test-acquirer', 'USD', '100'))).toBe('pay.provider_terms_unset');
    expect(await refusal(service.terms('test-acquirer'))).toBe('pay.provider_terms_unset');
  });

  it('records a provider with every part blank, and each blank refuses by name', async () => {
    const { service } = fresh();
    const saved = await service.set(FOUNDER, BLANK);
    expect(saved).toMatchObject({ providerId: 'test-acquirer', fees: null, rounding: null, reserve: null, version: 1, updatedBy: FOUNDER });
    expect(await refusal(service.contractedFee('test-acquirer', 'USD', '100'))).toBe('pay.provider_fee_schedule_unset');

    const withFees = await service.set(FOUNDER, { ...BLANK, fees: SIGNED.fees, expectedVersion: 1, reason: 'TEST fees signed' });
    expect(await refusal(service.contractedFee('test-acquirer', 'USD', '100'))).toBe('pay.provider_rounding_unset');
    expect(await refusal(service.contractedFee('test-acquirer', 'GBP', '100'))).toBe('pay.provider_fee_asset_unset');

    await service.set(FOUNDER, {
      ...BLANK,
      fees: SIGNED.fees,
      rounding: 'half_up',
      expectedVersion: withFees.version,
      reason: 'TEST rounding',
    });
    expect(await service.contractedFee('test-acquirer', 'USD', '100')).toEqual({
      providerId: 'test-acquirer',
      termsVersion: 3,
      assetCode: 'USD',
      fee: '3.2',
    });
    expect(await refusal(service.reserveHeld('test-acquirer', 'USD', '100'))).toBe('pay.provider_reserve_terms_unset');
    expect(await refusal(service.quote({ providerId: 'test-acquirer', assetCode: 'USD', amount: '100' }))).toBe(
      'pay.provider_reserve_terms_unset',
    );
  });

  it('quotes the contracted fee, the net and the reserve from the recorded terms', async () => {
    const { service } = fresh();
    await service.set(FOUNDER, SIGNED);
    expect(await service.quote({ providerId: 'test-acquirer', assetCode: 'USD', amount: '100.00' })).toEqual({
      providerId: 'test-acquirer',
      termsVersion: 1,
      assetCode: 'USD',
      amount: '100',
      fee: '3.2',
      net: '96.8',
      reserve: { kind: 'rolling', held: '10', holdDays: 90, basis: 'gross' },
    });
    expect(await service.quote({ providerId: 'test-acquirer', assetCode: 'USD', amount: '0.1' })).toMatchObject({
      fee: '0.3',
      net: '-0.2',
      reserve: { kind: 'rolling', held: '0.01' },
    });
    expect(await service.reserveHeld('test-acquirer', 'EUR', '50')).toEqual({
      providerId: 'test-acquirer',
      termsVersion: 1,
      kind: 'rolling',
      held: '5',
      holdDays: 90,
      basis: 'gross',
    });
  });

  it('says when a provider holds no reserve instead of showing a zero', async () => {
    const { service } = fresh();
    await service.set(FOUNDER, { ...SIGNED, reserve: { kind: 'none' } });
    expect(await service.reserveHeld('test-acquirer', 'USD', '100')).toEqual({
      providerId: 'test-acquirer',
      termsVersion: 1,
      kind: 'none',
    });
    expect((await service.quote({ providerId: 'test-acquirer', assetCode: 'USD', amount: '100' })).reserve).toEqual({ kind: 'none' });
  });

  it('refuses an amount finer than the provider settles, a negative amount and one that does not fit the ledger', async () => {
    const { service } = fresh();
    await service.set(FOUNDER, SIGNED);
    expect(await refusal(service.contractedFee('test-acquirer', 'USD', '1.001'))).toBe('pay.provider_amount_precision');
    expect(await refusal(service.contractedFee('test-acquirer', 'USD', '-1'))).toBe('pay.provider_amount_invalid');
    expect(await refusal(service.contractedFee('test-acquirer', 'USD', '1'.repeat(30)))).toBe('pay.provider_amount_invalid');
    expect(await refusal(service.contractedFee('test-acquirer', 'USD', 'abc'))).toBe('pay.provider_amount_invalid');
  });
});

describe('changing provider terms', () => {
  it('keeps every version as an event with who, why, before and after', async () => {
    const { service } = fresh();
    await service.set(FOUNDER, SIGNED);
    await service.set('founder-b', { ...SIGNED, rounding: 'down', expectedVersion: 1, reason: '  TEST amended rounding  ' });
    const history = await service.history('test-acquirer');
    expect(history.map((e) => [e.seq, e.version, e.actorId, e.reason])).toEqual([
      [2, 2, 'founder-b', 'TEST amended rounding'],
      [1, 1, FOUNDER, 'TEST record the signed terms'],
    ]);
    expect(history[0]!.before?.rounding).toBe('half_up');
    expect(history[0]!.after.rounding).toBe('down');
    expect(history[1]!.before).toBeNull();
    expect(await service.history(undefined, 1)).toHaveLength(1);
    expect(await service.history('test-other')).toEqual([]);
  });

  it('stores percentages and amounts in one canonical form, fee lines sorted by asset', async () => {
    const { service } = fresh();
    const saved = await service.set(FOUNDER, SIGNED);
    expect(saved.fees).toEqual([
      { assetCode: 'EUR', decimals: 2, percent: '1.4', fixed: '0.25' },
      { assetCode: 'USD', decimals: 2, percent: '2.9', fixed: '0.3' },
    ]);
    expect(saved.reserve).toEqual({ kind: 'rolling', percent: '10', holdDays: 90, basis: 'gross' });
  });

  it('refuses a new record over an existing one, an edit of a missing one, a stale version and a no-op', async () => {
    const { service } = fresh();
    expect(await refusal(service.set(FOUNDER, { ...SIGNED, expectedVersion: 1 }))).toBe('pay.provider_terms_not_found');
    await service.set(FOUNDER, SIGNED);
    expect(await refusal(service.set(FOUNDER, SIGNED))).toBe('pay.provider_terms_exists');
    expect(await refusal(service.set(FOUNDER, { ...SIGNED, rounding: 'up', expectedVersion: 7 }))).toBe(
      'pay.provider_terms_version_conflict',
    );
    expect(
      await refusal(
        service.set(FOUNDER, {
          ...SIGNED,
          fees: [
            { assetCode: 'USD', decimals: 2, percent: '2.9', fixed: '0.300' },
            { assetCode: 'EUR', decimals: 2, percent: '1.40', fixed: '0.25' },
          ],
          expectedVersion: 1,
        }),
      ),
    ).toBe('pay.provider_terms_unchanged');
  });

  it('refuses an asset listed twice, a fixed fee finer than the asset’s minor unit, a 0% rolling reserve and an oversized fixed fee', async () => {
    const { service, store } = fresh();
    const usd = { assetCode: 'USD', decimals: 2, percent: '1', fixed: '0' };
    expect(await refusal(service.set(FOUNDER, { ...SIGNED, fees: [usd, usd] }))).toBe('pay.provider_fee_asset_twice');
    expect(await refusal(service.set(FOUNDER, { ...SIGNED, fees: [{ ...usd, fixed: '0.001' }] }))).toBe('pay.provider_fee_fixed_precision');
    expect(
      await refusal(service.set(FOUNDER, { ...SIGNED, reserve: { kind: 'rolling', percent: '0.00', holdDays: 30, basis: 'net' } })),
    ).toBe('pay.provider_reserve_percent_zero');
    expect(await refusal(service.set(FOUNDER, { ...SIGNED, fees: [{ ...usd, fixed: '9'.repeat(25) }] }))).toBe(
      'pay.provider_amount_invalid',
    );
    expect(store.events).toEqual([]);
  });
});
