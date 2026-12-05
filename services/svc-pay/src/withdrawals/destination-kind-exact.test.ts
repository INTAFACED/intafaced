import { describe, expect, it } from 'vitest';
import type { Sql } from 'postgres';
import { scriptedSql } from '../scripted-sql.testkit.js';
import { MemoryLedger, parseAmount } from '@intafaced/ledger-client';
import { payLedgerOver } from '../ledger-client.js';
import { assertPayoutDestinationKind } from '../payout-destination.js';
import { MemoryChain } from '../rails/chain-port.js';
import { CryptoNativeAdapter } from '../rails/crypto-native.js';
import { RailRegistry } from '../rails/registry.js';
import { UserMoneyService } from '../user-money-service.js';

/**
 * A withdrawal whose destination kind is padded (" crypto") is refused before a row is claimed or anything is held. The
 * rail's kind gate used to read the kind trimmed and so accept it as a chain send, while the allowlist and the
 * platform-address check compare it as sent and waved it through as "not crypto". TEST figures only.
 */
const USER = '11111111-1111-4111-8111-111111111111';
const ADDRESS = '0x1111111111111111111111111111111111111111';
const PADDED = [' crypto', 'crypto ', '\tcrypto', 'crypto\n'];

function money(): UserMoneyService {
  const rail = new CryptoNativeAdapter({
    chain: new MemoryChain(),
    secret: 'test-only-crypto-native-secret-0000',
    minConfirmations: 6,
    toleranceSeconds: 300,
  });
  return new UserMoneyService(scriptedSql<Sql>().sql, payLedgerOver(new MemoryLedger()), new RailRegistry([rail]), {
    operatorCreditRails: [],
  });
}

const ask = (kind: string) => ({
  userId: USER,
  assetId: 'USDC',
  amount: parseAmount('1000'),
  rail: 'crypto-native',
  destination: { kind, ref: ADDRESS },
  clientRef: 'w-padded-kind',
});

describe('a payout destination kind is used exactly as written', () => {
  for (const kind of PADDED) {
    it(`the rail gate refuses ${JSON.stringify(kind)}`, () => {
      expect(() => assertPayoutDestinationKind('crypto-native', { kind, ref: ADDRESS })).toThrow(/written exactly/);
    });

    it(`a withdrawal to ${JSON.stringify(kind)} is refused before anything is claimed or held`, async () => {
      await expect(money().preflightWithdrawal(ask(kind))).rejects.toMatchObject({ code: 'pay.destination_kind_mismatch' });
    });
  }

  it('a held withdrawal stored with a padded kind before kinds had to be exact still resumes on its stored destination', async () => {
    const { sql } = scriptedSql<Sql>((call) => (call.text.includes('SELECT status FROM pay.withdrawals') ? [{ status: 'held' }] : []));
    const rail = new CryptoNativeAdapter({
      chain: new MemoryChain(),
      secret: 'test-only-crypto-native-secret-0000',
      minConfirmations: 6,
      toleranceSeconds: 300,
    });
    const held = new UserMoneyService(sql, payLedgerOver(new MemoryLedger()), new RailRegistry([rail]), { operatorCreditRails: [] });
    await expect(held.preflightWithdrawal(ask(' crypto'))).resolves.toBeDefined();
  });

  it('control: the exact kind "crypto" passes the rail gate and the preflight', async () => {
    expect(() => assertPayoutDestinationKind('crypto-native', { kind: 'crypto', ref: ADDRESS })).not.toThrow();
    await expect(money().preflightWithdrawal(ask('crypto'))).resolves.toBeDefined();
  });
});
