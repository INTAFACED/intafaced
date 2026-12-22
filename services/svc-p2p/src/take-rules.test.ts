import { expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client';
import { partial } from '@intafaced/service-kit/testing';
import { createTakeGate, TakeGateError, type TakeGateContext } from './take-eligibility.js';
import { parseVerificationLimits, verificationBuyRefusal } from './verification-limits.js';

const ctx = partial<TakeGateContext>({ principal: { userId: 'u-1', tier: 'basic' }, region: 'DE' });

// Catches: someone taking an ad with an email address they never confirmed, or while nobody could say whether they did; only a browser walk tried it.
it('an ad is taken only with a confirmed email address', async () => {
  const gate = (emailConfirmed: () => Promise<boolean>) => createTakeGate({ contact: { emailConfirmed } });
  await expect(gate(async () => true).assertCanTake(ctx)).resolves.toBeUndefined();
  await expect(gate(async () => false).assertCanTake(ctx)).rejects.toMatchObject({ code: 'p2p.contact_required' });
  const noAnswer = async (): Promise<boolean> => {
    throw new TakeGateError('nobody answered', 'p2p.contact_unverifiable');
  };
  await expect(gate(noAnswer).assertCanTake(ctx)).rejects.toMatchObject({ code: 'p2p.contact_unverifiable' });
});

// Catches: an order above what the person's level allows, in one order, in a day or in all; only a browser walk reached these four lines.
it('each limit of the level a person holds stops the order that passes it', () => {
  const caps = { orderMin: '10', orderMax: '100', dailyMax: '150', lifetimeMax: '300' };
  const config = parseVerificationLimits({ currency: 'EUR', tiers: { none: caps, basic: caps, full: caps, institutional: caps } });
  const ask = (fiat: string, daily = '0', lifetime = '0', over: { tier?: string; currency?: string } = {}) =>
    verificationBuyRefusal(config, {
      tier: over.tier ?? 'basic',
      fiatCurrency: over.currency ?? 'EUR',
      fiatAmount: parseAmount(fiat),
      dailyUsed: parseAmount(daily),
      lifetimeUsed: parseAmount(lifetime),
    });
  expect([ask('10'), ask('100'), ask('100', '50', '200')]).toEqual([null, null, null]);
  expect(ask('9.99')).toBe('p2p.verification_order_min');
  expect(ask('100.01')).toBe('p2p.verification_order_max');
  expect(ask('100', '50.01')).toBe('p2p.verification_daily_limit');
  expect(ask('100', '50', '200.01')).toBe('p2p.verification_lifetime_limit');
  expect(ask('50', '0', '0', { currency: 'USD' })).toBe('p2p.verification_limit_currency');
  expect(ask('50', '0', '0', { tier: 'unknown' })).toBe('p2p.verification_level_unwired');
});
