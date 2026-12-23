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
  shouldRegisterCardSandbox,
} from './posture.js';
import { MemoryBroadcastStore } from './broadcast-store.js';

const SECRET = 'posture-test-secret-at-least-32-chars-long';

const cardSandbox = () => new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300 });
const cryptoOn = (chain: MemoryChain | UnconfiguredChain) =>
  new CryptoNativeAdapter({ chain, secret: SECRET, minConfirmations: 6, toleranceSeconds: 300 });

describe('assertRailPosture — the process refuses to start rather than mislead', () => {
  const sandboxRegistry = () => new RailRegistry([cardSandbox(), cryptoOn(new MemoryChain())]);

  it.each(RAIL_POSTURE_ENFORCED_ENVS)('REFUSES TO BOOT in APP_ENV=%s with a sandbox rail registered', (appEnv) => {
    expect(() => assertRailPosture(sandboxRegistry(), { APP_ENV: appEnv })).toThrow(SandboxRailError);
  });
});

describe('PAY_REGISTER_CARD_SANDBOX stays off in ship postures', () => {
  it('defaults off in staging and prod', () => {
    expect(shouldRegisterCardSandbox({ APP_ENV: 'staging' })).toBe(false);
    expect(shouldRegisterCardSandbox({ APP_ENV: 'prod' })).toBe(false);
  });
});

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
    expect(build).not.toThrow();
    const chain = build();
    expect(chain.posture).toBe('live');
    await expect(chain.watchAddress('pay-1', 'ETH', '0x00000000000000000000000000000000000000aa')).resolves.toBeTruthy();
    await expect(chain.acceptanceAddress('deposit-user:u1', 'ETH')).rejects.toThrow('pay.deposit_source_unset');
  });
});

describe('PAY_ALLOW_SANDBOX_RAILS does not reach the public checkout', () => {
  it.each(RAIL_POSTURE_ENFORCED_ENVS)('keeps APP_ENV=%s public-live-only even with the override set', (appEnv) => {
    const posture = assertRailPosture(new RailRegistry([cardSandbox()]), {
      APP_ENV: appEnv,
      PAY_ALLOW_SANDBOX_RAILS: 'true',
    });

    expect(posture.sandboxOverride).toBe(true);
    expect(posture.policy).toBe('allow-sandbox');

    expect(posture.publicCheckoutPolicy).toBe('live-only');
    expect(() => assertRailMayAcceptPublicPayment(cardSandbox(), posture.publicCheckoutPolicy)).toThrow(PublicCheckoutUnavailable);
  });
});
