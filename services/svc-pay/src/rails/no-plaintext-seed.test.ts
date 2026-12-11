import { describe, expect, it } from 'vitest';
import { MemoryBroadcastStore } from './broadcast-store.js';
import { tryLiveChainFromEnv } from './posture.js';
import { DepositSourceUnsetError } from './deposit-source.js';


// Public anvil dev phrase. A test fixture, never a real value.
const FIXTURE_PHRASE = 'test test test test test test test test test test test junk';

const LIVE_ENV = {
  APP_ENV: 'dev',
  PAY_CRYPTO_RPC_URL: 'http://127.0.0.1:8545',
  PAY_CRYPTO_CHAIN_ID: '31337',
  PAY_CRYPTO_SIGNER: 'testnet',
  PAY_CRYPTO_ASSETS: 'ETH:native',
  PAY_MIN_CONFIRMATIONS: '6',
};

describe('the plaintext deposit seed phrase path is gone', () => {




  it('a phrase left in the environment is ignored: with custody on and no source chosen the live rail refuses', () => {
    expect(() =>
      tryLiveChainFromEnv(
        { ...LIVE_ENV, LEDGER_CUSTODY_LAYER: 'on', PAY_CRYPTO_DEPOSIT_MNEMONIC: FIXTURE_PHRASE },
        new MemoryBroadcastStore(),
      ),
    ).toThrow(/pay\.deposit_source_unset/);
  });

  it('a phrase left in the environment is ignored: with custody off and no source chosen no address of ours is handed out', async () => {
    const chain = tryLiveChainFromEnv(
      { ...LIVE_ENV, LEDGER_CUSTODY_LAYER: 'off', PAY_CRYPTO_DEPOSIT_MNEMONIC: FIXTURE_PHRASE },
      new MemoryBroadcastStore(),
    )!;
    await expect(chain.acceptanceAddress('deposit-user:u1', 'ETH')).rejects.toBeInstanceOf(DepositSourceUnsetError);
    await expect(
      chain.restoreRecordedDepositAddress({
        paymentId: 'pay-1',
        assetId: 'ETH',
        recordedAddress: '0x00000000000000000000000000000000000000aa',
      }),
    ).rejects.toThrow(/pay\.deposit_source_unset/);
  });




});
