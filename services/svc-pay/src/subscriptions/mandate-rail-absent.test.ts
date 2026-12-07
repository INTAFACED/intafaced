import { describe, expect, it } from 'vitest';
import { shouldRegisterCardSandbox } from '../rails/posture.js';
import { BankPayoutAbsentAdapter } from '../rails/bank-payout.js';
import { CardSandboxAdapter } from '../rails/card-sandbox.js';
import { MemoryChain } from '../rails/chain-port.js';
import { CryptoNativeAdapter } from '../rails/crypto-native.js';

describe('registered rails have no mandate pull', () => {
  it('no adapter declares mandate or implements charge-against-mandate', () => {
    const secret = 'mandate-rail-absent-secret-at-least-32-chars';
    const adapters = [
      new CardSandboxAdapter({ secret, toleranceSeconds: 300 }),
      new CryptoNativeAdapter({ chain: new MemoryChain(), secret, minConfirmations: 6, toleranceSeconds: 300 }),
      new BankPayoutAbsentAdapter(),
    ];
    expect(adapters.map((a) => a.id)).toEqual(['card-sandbox', 'crypto-native', 'bank-payout']);
    for (const adapter of adapters) {
      expect(adapter.capabilities, adapter.id).not.toContain('mandate');
      for (const pull of ['chargeAgainstMandate', 'chargeMandate', 'pullMandate']) {
        expect(Reflect.get(adapter, pull), `${adapter.id}.${pull}`).toBeUndefined();
      }
    }
  });
});

describe('the fire path and the mandate product hold no pull helper', () => {
  it('neither the subscription service nor the mandate product offers a pull, approve or charge-against-mandate', async () => {
    // Every export of both modules, and every method of the subscription service, by name: a pull added later is held.
    const pull = /chargeAgainstMandate|chargeMandate|pullMandate|cryptoPull|onchainPull|^approve$/i;
    const product: object = await import('./mandate-product.js');
    const fire: object = await import('./subscription-service.js');
    const { SubscriptionService } = await import('./subscription-service.js');
    const names = [...Object.keys(product), ...Object.keys(fire), ...Object.getOwnPropertyNames(SubscriptionService.prototype)];
    expect(names).toEqual(expect.arrayContaining(['mandateChargeDisposition', 'SubscriptionService', 'runDueSubscriptions']));
    expect(names.filter((name) => pull.test(name))).toEqual([]);
  });
});

describe('PAY_REGISTER_CARD_SANDBOX stays off in ship postures', () => {
  it('defaults off in staging and prod', () => {
    expect(shouldRegisterCardSandbox({ APP_ENV: 'staging' })).toBe(false);
    expect(shouldRegisterCardSandbox({ APP_ENV: 'prod' })).toBe(false);
  });
});
