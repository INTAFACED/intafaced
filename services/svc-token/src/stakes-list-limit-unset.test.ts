import { describe, expect, it } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, type AccountRef, type Balance, type MemoryLedgerBook } from '@intafaced/ledger-client';
import { DEFAULT_BUYBACK_PARAMS } from './economics/buyback.js';
import { DEFAULT_EMISSION_PARAMS } from './economics/emission.js';
import { recordingSql } from './sql-recorder.testkit.js';
import { TokenError, TokenService, assertStakesListLimit } from './token-service.js';
import { userCopy } from './user-copy.js';
import { tokenLedgerOver } from './ledger-client.js';

function service(sql: ReturnType<typeof recordingSql>['sql'], ledger: MemoryLedgerBook = new MemoryLedger()) {
  return new TokenService(sql, tokenLedgerOver(ledger), new MemoryEventBus('svc-token'), {
    assetId: 'IFC',
    emission: DEFAULT_EMISSION_PARAMS,
    buyback: DEFAULT_BUYBACK_PARAMS,
    loadParamsFromDb: false,
  });
}

describe('listStakes limit unset refuse', () => {
  it('assertStakesListLimit refuses blank / NaN / 0 — never invents 50', () => {
    expect(() => assertStakesListLimit(undefined)).toThrow(TokenError);
    expect(() => assertStakesListLimit(Number.NaN)).toThrow(TokenError);
    expect(() => assertStakesListLimit(0)).toThrow(TokenError);
    try {
      assertStakesListLimit(undefined);
      throw new Error('expected refuse');
    } catch (e) {
      expect(e).toBeInstanceOf(TokenError);
      expect((e as TokenError).code).toBe('token.stakes_list_limit_unset');
      expect((e as TokenError).message).toBe('Stake list limit is unset');
      expect((e as TokenError).message).not.toMatch(/50-row|default 50/i);
      expect(userCopy((e as TokenError).code)).toBe('The stake list size is not set.');
      expect(userCopy((e as TokenError).code)).not.toMatch(/50/);
    }
  });

  it('yield job active-stake work set stays unbounded (not this mill)', async () => {
    const { sql, queries } = recordingSql();
    const ledger = new (class extends MemoryLedger {
      override async balance(ref: AccountRef): Promise<Balance> {
        return { ...(await super.balance(ref)), amount: 10n ** 30n };
      }
    })();
    const token = service(sql, ledger);
    await token
      .distributeRevenue({ windowId: 'w-unbounded', sources: [{ module: 'trade', amount: 100n }] } as never)
      .catch(() => undefined);
    const work = queries.find((q) => /FROM token\.stakes WHERE status = 'active'/.test(q.text));
    expect(work, 'the yield plan reads the active stakes').toBeDefined();
    expect(work!.text).toBe("SELECT id, user_id, amount, tier, multiplier_bps FROM token.stakes WHERE status = 'active' ORDER BY id ASC");
    expect(work!.values).toEqual([]);
  });
});
