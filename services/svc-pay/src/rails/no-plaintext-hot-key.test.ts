import { describe, expect, it } from 'vitest';
import { BroadcastClosedError, MemoryBroadcastStore } from './broadcast-store.js';
import { tryLiveChainFromEnv } from './posture.js';
import { CryptoNativeAdapter } from './crypto-native.js';
import { SignerUnsetError } from './evm-signer.js';


// Test-only fixture key (public anvil dev account). Never a real value.
const FIXTURE_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';

const LIVE_ENV = {
  APP_ENV: 'dev',
  PAY_CRYPTO_RPC_URL: 'http://127.0.0.1:8545',
  PAY_CRYPTO_CHAIN_ID: '31337',
  PAY_CRYPTO_DEPOSIT_SOURCE: 'testnet',
  PAY_CRYPTO_ASSETS: 'ETH:native',
  PAY_MIN_CONFIRMATIONS: '6',
};

describe('the plaintext hot-wallet key path is gone', () => {




  it('a key left in the environment is ignored: with custody on and no signer chosen the live rail refuses', () => {
    expect(() =>
      tryLiveChainFromEnv({ ...LIVE_ENV, LEDGER_CUSTODY_LAYER: 'on', PAY_CRYPTO_HOT_WALLET_KEY: FIXTURE_KEY }, new MemoryBroadcastStore()),
    ).toThrow(/pay\.signer_unset/);
  });

  it('a key left in the environment is ignored: with custody off and no signer chosen the chain is watch-only and sends nothing', async () => {
    const broadcasts = new MemoryBroadcastStore();
    const chain = tryLiveChainFromEnv({ ...LIVE_ENV, LEDGER_CUSTODY_LAYER: 'off', PAY_CRYPTO_HOT_WALLET_KEY: FIXTURE_KEY }, broadcasts)!;
    expect(() => chain.hotWalletAddress()).toThrow(/pay\.signer_unset/);
    await expect(
      chain.send({ idempotencyKey: 'payout:watch-only:1', to: '0x00000000000000000000000000000000000000aa', assetId: 'ETH', amount: 1n }),
    ).rejects.toThrow(/pay\.signer_unset/);
    // The refusal closes the key, so no replica that does hold a signer can send under it afterwards.
    expect(await broadcasts.claim('payout:watch-only:1')).toEqual({ kind: 'closed' });
    await expect(broadcasts.putSigned('payout:watch-only:1', '0x02f8')).rejects.toBeInstanceOf(BroadcastClosedError);
  });

  it('a watch-only chain never calls a send a signer journalled earlier refused: its outcome stays unknown', async () => {
    const broadcasts = new MemoryBroadcastStore();
    await broadcasts.claim('payout:signed-before:1');
    await broadcasts.putSigned('payout:signed-before:1', '0x02f8');
    const chain = tryLiveChainFromEnv({ ...LIVE_ENV, LEDGER_CUSTODY_LAYER: 'off' }, broadcasts)!;
    const sent = chain.send({
      idempotencyKey: 'payout:signed-before:1',
      to: '0x00000000000000000000000000000000000000aa',
      assetId: 'ETH',
      amount: 1n,
    });
    await expect(sent).rejects.toThrow(/outcome is unknown/);
    await expect(sent).rejects.not.toBeInstanceOf(SignerUnsetError);
  });

  it('the crypto rail reads a watch-only refusal as nothing sent: a payout refuses pay.signer_unset, never an unknown outcome', async () => {
    const chain = tryLiveChainFromEnv({ ...LIVE_ENV, LEDGER_CUSTODY_LAYER: 'off' }, new MemoryBroadcastStore())!;
    const adapter = new CryptoNativeAdapter({
      chain,
      secret: 'watch-only-webhook-secret-at-least-32-chars!!',
      minConfirmations: 1,
      toleranceSeconds: 300,
    });
    const result = await adapter.payout({
      settlementId: 'settle-watch-only-1',
      merchantId: 'm1',
      amount: 1n,
      assetId: 'ETH',
      window: '2026-12-04',
      destination: { kind: 'crypto', ref: '0x00000000000000000000000000000000000000aa' },
    });
    expect(result).toMatchObject({ ok: false, failureCode: 'pay.signer_unset' });
  });
});
