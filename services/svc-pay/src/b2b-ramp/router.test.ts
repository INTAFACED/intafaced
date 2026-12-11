import { randomUUID } from 'node:crypto';
import type { Sql } from 'postgres';
import { describe, expect, it, vi } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client';
import { createFounderAuthority } from '../founder-authority.js';
import { createPayNamespaces, findUnguardedFounderProcedures } from '../namespaces/index.js';
import { scriptedSql } from '../scripted-sql.testkit.js';
import { parsePositiveAmount } from './money.js';
import { BankStatementReconciliation } from './socket.js';

const id = () => randomUUID();
const merchantId = id();
const creditId = id();



const identity = { identityUrl: 'https://identity.invalid', serviceSecret: 's'.repeat(32) };




type Err = { code: string; message: string; cause?: { code?: string } };

async function call(run: () => Promise<unknown>): Promise<Err> {
  try {
    await run();
    throw new Error('expected a refusal');
  } catch (error) {
    if (error instanceof Error && error.message === 'expected a refusal') throw error;
    return error as Err;
  }
}

const on = { PAY_B2B_RAMP: 'on', APP_ENV: 'test' };



describe('b2b ramp route inventory', () => {

  it('is mounted on the pay namespaces, and founder status is guarded ahead of input', () => {
    const r = createPayNamespaces({ founderAuthority: createFounderAuthority({ ...identity, fetcher: vi.fn() }) });
    expect(findUnguardedFounderProcedures(r, ['b2bRamp.founderStatus'])).toEqual([]);
    const paths = Object.keys(r._def.procedures);
    expect(paths.filter((path) => path.startsWith('b2bRamp.')).sort()).toEqual([
      'b2bRamp.credit',
      'b2bRamp.founderStatus',
      'b2bRamp.get',
      'b2bRamp.status',
    ]);
  });

  it('does not post to the ledger from this module', async () => {
    const line = {
      id: 'line-pk-1',
      merchant_id: merchantId,
      amount: '12345678901234567.89',
      asset: 'USD',
      reference: 'ref-1',
      posted_at: new Date(),
    };
    const { sql, calls } = scriptedSql<Sql>((call) => {
      if (call.text.includes('INSERT INTO pay.b2b_ramp_bank_lines')) return [{ id: line.id }];
      if (call.text.includes('FROM pay.b2b_ramp_bank_lines')) return [line];
      if (call.text.includes('INSERT INTO pay.b2b_ramp_credits')) return [{ id: creditId }];
      return [];
    });
    const fetched = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('the ramp called out'));
    try {
      const socket = new BankStatementReconciliation(sql, on);
      await socket.recordBankLine({
        source: 'bank_statement',
        lineId: 'stmt-1',
        merchantId,
        amount: '12345678901234567.89',
        asset: 'USD',
        reference: 'ref-1',
        postedAt: line.posted_at.toISOString(),
      } as Parameters<BankStatementReconciliation['recordBankLine']>[0]);
      await expect(
        socket.credit({ merchantId, bankLineId: 'stmt-1', amount: '12345678901234567.890', asset: 'USD' }),
      ).resolves.toMatchObject({
        creditId,
        amount: '12345678901234567.89',
        reconciled: true,
        ledgerPosted: false,
      });
      await expect(socket.credit({ merchantId, bankLineId: 'stmt-1', amount: '12345678901234567.88', asset: 'USD' })).rejects.toMatchObject(
        {
          code: 'pay.b2b_ramp_unreconciled',
        },
      );
      expect(fetched).not.toHaveBeenCalled();
    } finally {
      fetched.mockRestore();
    }
    const writes = calls.map((c) => c.text.trim()).filter((text) => /^(INSERT|UPDATE|DELETE)\b/i.test(text));
    expect(writes.length).toBe(2);
    for (const write of writes) expect(write).toMatch(/^INSERT INTO pay\.b2b_ramp_(bank_lines|credits)\b/);
    expect(parsePositiveAmount('9007199254740993.000000000000000001')).toEqual({
      scaled: parseAmount('9007199254740993.000000000000000001'),
      canonical: '9007199254740993.000000000000000001',
    });
  });
});
