import { describe, expect, it } from 'vitest';
import { MemoryBroadcastStore } from './broadcast-store.js';
import { tryLiveChainFromEnv } from './posture.js';

const ENV = {
  PAY_CRYPTO_RPC_URL: 'http://127.0.0.1:8545',
  PAY_CRYPTO_CHAIN_ID: '31337',
  PAY_CRYPTO_DEPOSIT_SOURCE: 'testnet',
  PAY_CRYPTO_ASSETS: 'ETH:native',
  PAY_MIN_CONFIRMATIONS: '6',
};


describe('signer choice from settings', () => {
  it('refuses when no signer is chosen and the custody layer is on', () => {
    expect(() => tryLiveChainFromEnv({ APP_ENV: 'dev', LEDGER_CUSTODY_LAYER: 'on', ...ENV })).toThrow(/pay\.signer_unset/);
    expect(() =>
      tryLiveChainFromEnv(
        { APP_ENV: 'prod', LEDGER_CUSTODY_LAYER: 'on', ...ENV, PAY_CRYPTO_DEPOSIT_SOURCE: '' },
        new MemoryBroadcastStore(),
      ),
    ).toThrow(/pay\.signer_unset/);
  });

  it('with the custody layer off a chosen signer is still checked: an unknown or testnet one in prod refuses', () => {
    const offProd = { APP_ENV: 'prod', LEDGER_CUSTODY_LAYER: 'off', ...ENV, PAY_CRYPTO_DEPOSIT_SOURCE: '' };
    expect(() => tryLiveChainFromEnv({ ...offProd, PAY_CRYPTO_SIGNER: 'hsm' }, new MemoryBroadcastStore())).toThrow(/pay\.signer_unset/);
    expect(() => tryLiveChainFromEnv({ ...offProd, PAY_CRYPTO_SIGNER: 'testnet' }, new MemoryBroadcastStore())).toThrow(
      /pay\.signer_unset.*refused in/,
    );
  });



});
