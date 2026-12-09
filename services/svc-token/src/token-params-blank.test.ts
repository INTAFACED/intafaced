import { describe, expect, it } from 'vitest';
import type { Sql } from 'postgres';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger } from '@intafaced/ledger-client';
import { TokenService } from './token-service.js';
import { tokenLedgerOver } from './ledger-client.js';

/**
 * The migration used to insert a supply, an emission amount, a buyback split,
 * and a fee ladder, then ON CONFLICT DO NOTHING froze them. Those figures were
 * never decided. A blank column refuses the action that needs it.
 */

const USER = '11111111-1111-4111-8111-111111111111';

function blankParamsSql(row: Record<string, unknown>): Sql {
  const fn = (strings: TemplateStringsArray) => {
    const q = strings.join(' ');
    if (q.includes('FROM token.token_params')) return Promise.resolve([row]);
    if (q.includes('FROM token.stakes')) return Promise.resolve([]);
    throw new Error(`unexpected query: ${q}`);
  };
  return fn as Sql;
}

function service(row: Record<string, unknown>) {
  return new TokenService(blankParamsSql(row), tokenLedgerOver(new MemoryLedger()), new MemoryEventBus('svc-token'), {
    assetId: 'IFC',
    loadParamsFromDb: true,
    feeScheduleTtlMs: 0,
  });
}

const BLANK_ROW = {
  fee_discount_schedule: null,
  buyback_bps: null,
  burn_split_bps: null,
  total_supply: null,
  halving_interval: null,
  emission_curve: null,
};

describe('undecided token schedule stays blank', () => {
  // The stake read behind every stake gate reads the stake with a blank ladder; only the discount stays unset.
  it('still reads the stake when the fee schedule is blank, with no discount', async () => {
    const token = service(BLANK_ROW);
    const access = await token.stakeAccessOf(USER);
    expect(access.staked).toBe(0n);
    expect(access.tier.name).toBe('Base');
    expect(access.feeDiscountBps).toBeNull();
  });
});
