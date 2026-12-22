import assert from 'node:assert/strict';
import { test } from 'node:test';
import { journeyTier, planTierUpsert } from './local-test-merchant-pricing.mjs';

const MERCHANT = '1b2c3d4e-0000-4000-8000-000000000001';

test('a tier is written when missing or when any term differs, the payout fee included; an equal tier is left alone', () => {
  const tier = journeyTier(MERCHANT, 'priced', false);
  assert.deepEqual(planTierUpsert({ listed: [], tier }), { kind: 'upsert', expectedVersion: '0' });
  const view = {
    ...tier,
    caps: [
      { kind: 'beneficiaries_per_day', limit: 500 },
      { kind: 'daily_payout', assetCode: 'USDT', limit: '500.00' },
      { kind: 'per_payment', assetCode: 'USDT', limit: '1000.000' },
      { kind: 'daily_intake', assetCode: 'USDT', limit: '10000' },
      { kind: 'monthly_intake', assetCode: 'USDT', limit: '100000.0' },
    ],
    approvalThresholds: [{ assetCode: 'USDT', amount: '10.0' }],
    payoutFee: null,
    version: '3',
  };
  assert.deepEqual(planTierUpsert({ listed: [view], tier }), { kind: 'exists', version: '3' });
  assert.deepEqual(planTierUpsert({ listed: [{ ...view, caps: view.caps.slice(0, 2) }], tier }), {
    kind: 'upsert',
    expectedVersion: '3',
  });
  assert.deepEqual(planTierUpsert({ listed: [{ ...view, payoutFee: { kind: 'not_charged' } }], tier }), {
    kind: 'upsert',
    expectedVersion: '3',
  });
  const published = journeyTier(MERCHANT, 'priced', true);
  assert.deepEqual(planTierUpsert({ listed: [view], tier: published }), { kind: 'upsert', expectedVersion: '3' });
  assert.deepEqual(planTierUpsert({ listed: [{ ...view, payoutFee: { kind: 'not_charged' } }], tier: published }), {
    kind: 'exists',
    version: '3',
  });
  for (const drift of [
    { name: 'TEST other' },
    { merchantVisible: true },
    { approvalTtlSeconds: 60 },
    { caps: [{ kind: 'daily_payout', assetCode: 'USDT', limit: '501' }] },
    { founderThresholds: [{ assetCode: 'USDT', amount: '999' }] },
    { reserve: { rollingReserveBps: 100, holdDays: 7 } },
  ])
    assert.equal(planTierUpsert({ listed: [{ ...view, ...drift }], tier }).kind, 'upsert', JSON.stringify(drift));
});
