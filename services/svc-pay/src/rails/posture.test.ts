import { describe, expect, it } from 'vitest';
import { CardSandboxAdapter } from './card-sandbox.js';
import { CryptoNativeAdapter } from './crypto-native.js';
import { MemoryChain, UnconfiguredChain } from './chain-port.js';
import { RailRegistry } from './registry.js';
import {
  PublicCheckoutUnavailable,
  RAIL_POSTURE_ENFORCED_ENVS,
  SandboxRailError,
  assertRailMayAcceptPublicPayment,
  assertRailPosture,
  defaultChainFor,
} from './posture.js';
import { MemoryBroadcastStore } from './broadcast-store.js';

/**
 * RAILS THAT ARE HONEST ABOUT NOT BEING REAL.
 *
 * WHAT WAS WRONG. `index.ts` wired `new MemoryChain()` unconditionally and
 * registered `card-sandbox` beside it. Both declare `payout`. Nothing anywhere
 * distinguished a rail with a counterparty from a rail with a `Map`, so on any
 * deployment a user could call `withdrawal.create` with `railId: 'crypto-native'`
 * and be told `sent` against a transaction hash this process made up.
 *
 * WHAT EACH TEST HERE IS FOR. Every one of them fails if the platform regains
 * the ability to tell somebody their money moved when it did not. That is the
 * only bug in this service with no recovery path: it is not detectable from
 * inside the books, because a fabricated settlement satisfies double entry
 * exactly as well as a real one, and the user has been believing it the whole
 * time.
 */

const SECRET = 'posture-test-secret-at-least-32-chars-long';

const cardSandbox = () => new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300 });
const cryptoOn = (chain: MemoryChain | UnconfiguredChain) =>
  new CryptoNativeAdapter({ chain, secret: SECRET, minConfirmations: 6, toleranceSeconds: 300 });

// ══ THE DECLARATION ═════════════════════════════════════════════════════════

// ══ THE CHAIN THAT REFUSES ══════════════════════════════════════════════════

// ══ THE BOOT GATE ═══════════════════════════════════════════════════════════

describe('assertRailPosture — the process refuses to start rather than mislead', () => {
  const sandboxRegistry = () => new RailRegistry([cardSandbox(), cryptoOn(new MemoryChain())]);

  it.each(RAIL_POSTURE_ENFORCED_ENVS)('REFUSES TO BOOT in APP_ENV=%s with a sandbox rail registered', (appEnv) => {
    expect(() => assertRailPosture(sandboxRegistry(), { APP_ENV: appEnv })).toThrow(SandboxRailError);
  });
});

// ══ THE RUNTIME GATE ════════════════════════════════════════════════════════

// ══ WHAT AN OPERATOR IS TOLD ════════════════════════════════════════════════

// ══ THE PRODUCTION WIRING ═══════════════════════════════════════════════════

describe('defaultChainFor — what index.ts actually gets', () => {
  it.each(RAIL_POSTURE_ENFORCED_ENVS)('gives APP_ENV=%s a chain that REFUSES, not one that simulates', (appEnv) => {
    const chain = defaultChainFor({ APP_ENV: appEnv });
    expect(chain.posture).toBe('absent');
    expect(chain).toBeInstanceOf(UnconfiguredChain);
  });
});

describe('a watch-only live chain when the custody layer is off', () => {
  it('prod with a chain node and custody off builds a live chain for payments to a business’s own wallet', async () => {
    const build = () =>
      defaultChainFor(
        {
          APP_ENV: 'prod',
          LEDGER_CUSTODY_LAYER: 'off',
          PAY_CRYPTO_RPC_URL: 'https://rpc.example',
          PAY_CRYPTO_CHAIN_ID: '8453',
          PAY_CRYPTO_ASSETS: 'ETH:native',
          PAY_MIN_CONFIRMATIONS: '12',
        },
        new MemoryBroadcastStore(),
      );
    // No signer and no deposit source: building it must not refuse with pay.signer_unset.
    expect(build).not.toThrow();
    const chain = build();
    expect(chain.posture).toBe('live');
    await expect(chain.watchAddress('pay-1', 'ETH', '0x00000000000000000000000000000000000000aa')).resolves.toBeTruthy();
    // Nothing here may hand out an address of ours while custody is off.
    await expect(chain.acceptanceAddress('deposit-user:u1', 'ETH')).rejects.toThrow('pay.deposit_source_unset');
  });
});

// ══ THE PUBLIC INBOUND GATE ═════════════════════════════════════════════════
//
// `assertRailMayMoveValue` deliberately lets a SANDBOX authorize and capture
// through, and `rail-adapter.ts` argues for that: a sandbox capture leaves the
// PLATFORM short, reconciliation against the rail boundary is the figure that
// exists to catch it, and nobody has been told their own money left.
//
// THAT ARGUMENT ASSUMES THE PAYER IS THE MERCHANT'S OWN INTEGRATION. On a hosted
// checkout the payer is an anonymous third party shown "paid" by a page carrying
// our name, and the merchant is credited clearing they can settle and then
// withdraw — so a fabricated inbound becomes a real outbound one hop later.
// Every test below fails if the public surface loses the stricter gate.

describe('PAY_ALLOW_SANDBOX_RAILS does not reach the public checkout', () => {
  /**
   * The override's documented meaning is "no USER OF THIS DEPLOYMENT is being
   * told anything true about their money" — a statement an operator can make
   * about a pilot, a demo or a load test, because everyone it covers is inside
   * the exercise.
   *
   * A hosted checkout is reachable by STRANGERS who followed a link and agreed
   * to nothing. Their consent is not an operator's to give with an environment
   * variable, so the public path follows the ENVIRONMENT and not the flag.
   */
  it.each(RAIL_POSTURE_ENFORCED_ENVS)('keeps APP_ENV=%s public-live-only even with the override set', (appEnv) => {
    const posture = assertRailPosture(new RailRegistry([cardSandbox()]), {
      APP_ENV: appEnv,
      PAY_ALLOW_SANDBOX_RAILS: 'true',
    });

    // The override did what it says for payouts: the process booted, and a
    // sandbox may move value.
    expect(posture.sandboxOverride).toBe(true);
    expect(posture.policy).toBe('allow-sandbox');

    // And it did NOT reach the public surface.
    expect(posture.publicCheckoutPolicy).toBe('live-only');
    expect(() => assertRailMayAcceptPublicPayment(cardSandbox(), posture.publicCheckoutPolicy)).toThrow(PublicCheckoutUnavailable);
  });
});
