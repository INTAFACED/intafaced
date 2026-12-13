import { describe, expect, it } from 'vitest';
import { CardSandboxAdapter } from './rails/card-sandbox.js';
import { MemoryChain } from './rails/chain-port.js';
import { CryptoNativeAdapter } from './rails/crypto-native.js';

describe('PAY_WEBHOOK_TOLERANCE_SECONDS unset refuse', () => {
  it('inbound rails take the window they are given — never 300 of their own', () => {
    const now = new Date('2026-11-28T12:00:00.000Z');
    const secret = 'webhook-tolerance-secret-at-least-32-chars';
    const payload = { id: 'evt_1', ref: 'ch_1', type: 'captured', amount: '1' };
    const ago = (seconds: number) => new Date(now.getTime() - seconds * 1000);
    for (const windowSeconds of [60, 600]) {
      const card = new CardSandboxAdapter({ secret, toleranceSeconds: windowSeconds, now: () => now });
      const crypto = new CryptoNativeAdapter({
        chain: new MemoryChain(),
        secret,
        minConfirmations: 6,
        toleranceSeconds: windowSeconds,
        now: () => now,
      });
      for (const rail of [card, crypto]) {
        expect(
          rail.verifyWebhook(rail.signWebhook(payload, ago(windowSeconds - 10))),
          `${rail.id} inside ${windowSeconds}s`,
        ).not.toBeNull();
        expect(rail.verifyWebhook(rail.signWebhook(payload, ago(windowSeconds + 10))), `${rail.id} past ${windowSeconds}s`).toBeNull();
      }
    }
    const cardOptions = { secret, toleranceSeconds: 300, now: () => now };
    const cryptoOptions = { chain: new MemoryChain(), secret, minConfirmations: 6, toleranceSeconds: 300, now: () => now };
    Reflect.deleteProperty(cardOptions, 'toleranceSeconds');
    Reflect.deleteProperty(cryptoOptions, 'toleranceSeconds');
    const unset = expect.objectContaining({ name: 'WebhookToleranceUnsetError', code: 'pay.webhook_tolerance_unset' });
    expect(() => new CardSandboxAdapter(cardOptions)).toThrow(unset);
    expect(() => new CryptoNativeAdapter(cryptoOptions)).toThrow(unset);
  });
});
