import { describe, expect, it } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, formatAmount, parseAmount as amt, recipes } from '@intafaced/ledger-client';
import { DEFAULT_BUYBACK_PARAMS } from './economics/buyback.js';
import { DEFAULT_EMISSION_PARAMS } from './economics/emission.js';
import { recordingSql } from './sql-recorder.testkit.js';
import { TokenService } from './token-service.js';
import { tokenLedgerOver } from './ledger-client.js';

const USER = '11111111-1111-4111-8111-111111111111';
const STAKE_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const STAKE_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

/** Two funded stake pots on the ledger (1000 and 500); the table rows are whatever the test claims. */
async function serviceWith(active: Array<{ id: string; amount: string }>) {
  const ledger = new MemoryLedger();
  for (const [stakeId, amount] of [
    [STAKE_A, '1000'],
    [STAKE_B, '500'],
  ] as const) {
    await ledger.post(
      recipes.deposit({ userId: USER, assetId: 'IFC', amount: amt(amount), rail: 'test', railRef: `${stakeId}:${amount}` }),
    );
    await ledger.post(recipes.stake({ stakeId, userId: USER, assetId: 'IFC', amount: amt(amount), tier: 'flex' }));
  }
  const { sql, queries } = recordingSql((q) => (q.text.includes('FROM token.stakes') ? active : []));
  const token = new TokenService(sql, tokenLedgerOver(ledger), new MemoryEventBus('svc-token'), {
    assetId: 'IFC',
    emission: DEFAULT_EMISSION_PARAMS,
    buyback: DEFAULT_BUYBACK_PARAMS,
    loadParamsFromDb: false,
    feeScheduleTtlMs: 0,
  });
  return { token, queries };
}

describe('token.stakeOf is ledger-backed', () => {
  it('counts only claimed pots: a funded pot with no active claim counts for nothing', async () => {
    const { token } = await serviceWith([{ id: STAKE_B, amount: '500' }]);
    expect(formatAmount(await token.stakeOf(USER))).toBe('500');
    const none = await serviceWith([]);
    expect(formatAmount(await none.token.stakeOf(USER))).toBe('0');
  });
});
