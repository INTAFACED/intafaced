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
  // Catches: a blank owner value turned into a guessed default (a zero fee, no reserve) or a start-up failure instead of
  // a named refusal at the call (floor 8); each part is nullable on purpose, so types and schemas accept every blank.
  it('refuses each blank part by name only where it is used', async () => {
    const { service } = fresh();
    expect(await service.list()).toEqual({ providers: [] });
    expect(await refusal(service.contractedFee('test-acquirer', 'USD', '100'))).toBe('pay.provider_terms_unset');
    expect(await refusal(service.reserveHeld('test-acquirer', 'USD', '100'))).toBe('pay.provider_terms_unset');

    await service.set(FOUNDER, BLANK);
    expect(await refusal(service.contractedFee('test-acquirer', 'USD', '100'))).toBe('pay.provider_fee_schedule_unset');
    await service.set(FOUNDER, { ...BLANK, fees: SIGNED.fees, expectedVersion: 1, reason: 'TEST fees signed' });
    expect(await refusal(service.contractedFee('test-acquirer', 'USD', '100'))).toBe('pay.provider_rounding_unset');
    expect(await refusal(service.contractedFee('test-acquirer', 'GBP', '100'))).toBe('pay.provider_fee_asset_unset');
    await service.set(FOUNDER, { ...BLANK, fees: SIGNED.fees, rounding: 'half_up', expectedVersion: 2, reason: 'TEST rounding' });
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

  // Catches: a quote that picks the wrong asset's line, loses the fee from the net, shows a zero hold for a provider
  // that holds no reserve, or reads stale terms; the parts are separately correct, so only the assembled answer shows it.
  it('quotes the fee, the net and the reserve from the current terms, and says "none" rather than a zero hold', async () => {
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
    expect((await service.reserveHeld('test-acquirer', 'EUR', '50')).termsVersion).toBe(1);
    await service.set(FOUNDER, { ...SIGNED, reserve: { kind: 'none' }, expectedVersion: 1, reason: 'TEST reserve waived' });
    expect(await service.reserveHeld('test-acquirer', 'USD', '100')).toEqual({
      providerId: 'test-acquirer',
      termsVersion: 2,
      kind: 'none',
    });
  });

  // Catches: an amount finer than the provider settles silently rounded, or one past the ledger's numeric(38,18)
  // overflowing later in a posting; the wire schema accepts any 18-place decimal, so only this check refuses them.
  it('refuses an amount finer than the provider settles, a negative amount and one that does not fit the ledger', async () => {
    const { service } = fresh();
    await service.set(FOUNDER, SIGNED);
    expect(await refusal(service.contractedFee('test-acquirer', 'USD', '1.001'))).toBe('pay.provider_amount_precision');
    expect(await refusal(service.contractedFee('test-acquirer', 'USD', '-1'))).toBe('pay.provider_amount_invalid');
    expect(await refusal(service.contractedFee('test-acquirer', 'USD', '1'.repeat(30)))).toBe('pay.provider_amount_invalid');
  });
});

describe('changing provider terms', () => {
  // Catches: a lost update between two founders, a contract term overwritten without a trace, or a no-op edit that
  // bumps the version (percent "2.90" against stored "2.9"); the version is a plain number and the history a plain list,
  // so nothing but the store's decision keeps them honest.
  it('keeps every version with who, why, before and after, and refuses an existing, missing, stale or unchanged write', async () => {
    const { service } = fresh();
    expect(await refusal(service.set(FOUNDER, { ...SIGNED, expectedVersion: 1 }))).toBe('pay.provider_terms_not_found');
    await service.set(FOUNDER, SIGNED);
    expect(await refusal(service.set(FOUNDER, SIGNED))).toBe('pay.provider_terms_exists');
    expect(await refusal(service.set(FOUNDER, { ...SIGNED, rounding: 'up', expectedVersion: 7 }))).toBe(
      'pay.provider_terms_version_conflict',
    );
    const reordered = [
      { assetCode: 'USD', decimals: 2, percent: '2.9', fixed: '0.300' },
      { assetCode: 'EUR', decimals: 2, percent: '1.40', fixed: '0.25' },
    ];
    expect(await refusal(service.set(FOUNDER, { ...SIGNED, fees: reordered, expectedVersion: 1 }))).toBe('pay.provider_terms_unchanged');

    await service.set('founder-b', { ...SIGNED, rounding: 'down', expectedVersion: 1, reason: '  TEST amended rounding  ' });
    const history = await service.history('test-acquirer');
    expect(history.map((e) => [e.seq, e.version, e.actorId, e.reason, e.before?.rounding ?? null, e.after.rounding])).toEqual([
      [2, 2, 'founder-b', 'TEST amended rounding', 'half_up', 'down'],
      [1, 1, FOUNDER, 'TEST record the signed terms', null, 'half_up'],
    ]);
  });

  // Catches: terms that could never price a payment (an asset listed twice, a fixed fee finer than its minor unit, a 0%
  // "rolling" reserve that should be none, a fixed fee past numeric(38,18)) accepted and only failing at settlement;
  // each value passes its own schema, the fault is in how they combine.
  it('refuses terms that contradict themselves before anything is stored', async () => {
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
