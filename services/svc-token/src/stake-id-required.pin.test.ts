import { describe, expect, it, vi } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, formatAmount, parseAmount as amt } from '@intafaced/ledger-client';
import { DEFAULT_BUYBACK_PARAMS } from './economics/buyback.js';
import { DEFAULT_EMISSION_PARAMS } from './economics/emission.js';
import { recordingSql } from './sql-recorder.testkit.js';
import { TokenService } from './token-service.js';
import { tokenLedgerOver } from './ledger-client.js';

const USER = '11111111-1111-4111-8111-111111111111';
const STAKE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function service(sql: ReturnType<typeof recordingSql>['sql'], loadParamsFromDb = false) {
  const ledger = new MemoryLedger();
  const post = vi.spyOn(ledger, 'post');
  const token = new TokenService(sql, tokenLedgerOver(ledger), new MemoryEventBus('svc-token'), {
    assetId: 'IFC',
    emission: DEFAULT_EMISSION_PARAMS,
    buyback: DEFAULT_BUYBACK_PARAMS,
    loadParamsFromDb,
    feeScheduleTtlMs: 0,
  });
  return { token, post };
}

describe('token.stake requires a caller stakeId', () => {
  it('a given stakeId is the claim key the service writes, trimmed, never replaced', async () => {
    const { sql, queries } = recordingSql(() => {
      throw new Error('stop after the claim');
    });
    const { token } = service(sql);
    await expect(token.stake({ userId: USER, amount: amt('10'), tier: 'flex', stakeId: `  ${STAKE_ID}  ` })).rejects.toThrow(
      'stop after the claim',
    );
    expect(queries.length).toBeGreaterThan(0);
    expect(queries[0]!.values).toContain(STAKE_ID);
  });

  it('emission curve initialEpochReward is a decimal string, not a JSON number', async () => {
    const row = (initialEpochReward: unknown) => [
      { total_supply: '1000000000', halving_interval: 210, emission_curve: { initialEpochReward } },
    ];
    const answer = (initialEpochReward: unknown) => recordingSql(() => row(initialEpochReward)).sql;

    await expect(service(answer(68000), true).token.emissionParams()).rejects.toMatchObject({
      code: 'token.params_invalid',
      message: 'token_params.emission_curve.initialEpochReward must be a decimal string, not a JSON number',
    });
    for (const odd of [true, null, '  ', { amount: '1' }]) {
      await expect(service(answer(odd), true).token.emissionParams()).rejects.toMatchObject({ code: 'token.params_unset' });
    }
    const params = await service(answer('68000'), true).token.emissionParams();
    expect(formatAmount(params.initialEpochReward)).toBe('68000');
    expect(params.halvingIntervalEpochs).toBe(210);
    expect(formatAmount(params.maxSupply)).toBe('1000000000');
  });
});
