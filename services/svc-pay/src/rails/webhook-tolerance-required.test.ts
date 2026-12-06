import { describe, expect, it } from 'vitest';
import { BankTransferSandboxAdapter } from './bank-transfer-sandbox.js';
import { CardSandboxAdapter } from './card-sandbox.js';
import { MemoryChain } from './chain-port.js';
import { CryptoNativeAdapter } from './crypto-native.js';
import { verifySignature, signPayload } from './webhook-signature.js';

/**
 * A webhook rail with no replay window would accept a delivery of any age, because `age > undefined` is never true.
 * Boot refuses a blank window (`PAY_WEBHOOK_TOLERANCE_SECONDS`), and a rail built anywhere else refuses too: there is
 * no unguarded rail to build.
 */

const SECRET = 'webhook-tolerance-required-secret-32-chars';
/** The typed refusal, read by its name and code so this file loads on code that has none. */
const UNSET = expect.objectContaining({ name: 'WebhookToleranceUnsetError', code: 'pay.webhook_tolerance_unset' });

const BAD_WINDOWS: readonly unknown[] = [undefined, null, 0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '300'];

const builders = {
  'card-sandbox': (toleranceSeconds: unknown) => new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: toleranceSeconds as number }),
  'crypto-native': (toleranceSeconds: unknown) =>
    new CryptoNativeAdapter({
      chain: new MemoryChain(),
      secret: SECRET,
      minConfirmations: 6,
      toleranceSeconds: toleranceSeconds as number,
    }),
  'bank-transfer-sandbox': (toleranceSeconds: unknown) =>
    new BankTransferSandboxAdapter({ secret: SECRET, toleranceSeconds: toleranceSeconds as number }),
};

describe('a webhook rail refuses to build without a positive replay window', () => {
  for (const [rail, build] of Object.entries(builders)) {
    it(`${rail} refuses a missing or non-positive window with a typed error`, () => {
      for (const window of BAD_WINDOWS) {
        expect(() => build(window), `${rail} with ${String(window)}`).toThrow(UNSET);
      }
      expect(build(300).id).toBe(rail);
    });
  }

  it('verifySignature itself refuses every delivery when the window is not a positive integer', () => {
    const now = new Date('2026-11-30T12:00:00.000Z');
    const timestamp = String(Math.floor(now.getTime() / 1000) - 10 * 365 * 24 * 3600);
    const body = '{"id":"evt_old"}';
    const signature = signPayload(SECRET, timestamp, body);
    for (const window of BAD_WINDOWS) {
      expect(
        verifySignature({ body, signature, timestamp, secret: SECRET, now, toleranceSeconds: window as number }),
        `window ${String(window)}`,
      ).toBe(false);
    }
  });
});
