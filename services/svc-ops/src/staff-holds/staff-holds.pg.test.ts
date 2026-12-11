import { describe, expect, it } from 'vitest';
import { asAssetId } from '@intafaced/contracts/asset-id';
import postgres from 'postgres';
import { createTestDatabase } from '@intafaced/db';
import { LedgerError, MemoryLedger, parseAmount, recipes } from '@intafaced/ledger-client';
import { staffHoldTargetId, type ActionApproval } from '@intafaced/contracts';
import { recipePosterOver } from '@intafaced/ledger-client/post-recipe';
import { migrateOutreach } from '../db/migrate.js';
import { approvalPayloadHash } from '../operator-desks.js';
import { StaffHoldDesk, type StaffHoldLedger } from './desk.js';
import { SqlStaffHoldStore } from './store.js';

const FOUNDER = '11111111-1111-4111-8111-111111111111';
const APPROVER = '44444444-4444-4444-8444-444444444444';
const CUSTOMER = '55555555-5555-4555-8555-555555555555';

function approvals() {
  let n = 0;
  const spent = new Set<string>();
  const fields = new Map<string, { actionType: string; holdNo: string; hash: string }>();
  return {
    propose(actionType: string, holdNo: string, f: Record<string, string>) {
      n += 1;
      fields.set(`ap_${n}`, { actionType, holdNo, hash: approvalPayloadHash(actionType, f) });
      return { approvalId: `ap_${n}`, operationId: `op_${n}` };
    },
    async consume(input: { approvalId: string; payloadHash: string }): Promise<ActionApproval> {
      const row = fields.get(input.approvalId);
      if (!row || row.hash !== input.payloadHash) throw new Error('action_approval.payload_mismatch');
      if (spent.has(input.approvalId)) throw new Error('action_approval.consumed');
      spent.add(input.approvalId);
      return {
        approvalId: input.approvalId,
        operationId: `op_${input.approvalId.slice(3)}`,
        payloadHash: row.hash,
        targetService: 'svc-ops',
        targetId: staffHoldTargetId(row.holdNo),
        expectedVersion: '1',
        actionType: row.actionType,
        requesterId: FOUNDER,
        approverId: APPROVER,
        approverIsFounder: true,
        requesterIsFounder: true,
        policyVersion: 'p1',
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
        status: 'CONSUMED',
      };
    },
  };
}

async function keyOf(book: MemoryLedger, key: string) {
  const tx = await book.getTxByKey(key);
  return tx ? { txId: tx.id, module: tx.module, reason: tx.reason } : null;
}

describe('staff holds on real PostgreSQL', () => {
  it('reads a lost place again from SQL, brings its hold back when the post is found, and lets a lost row change in no other way', async () => {
    const database = await createTestDatabase({ service: 'ops' });
    const sql = postgres(database.url, { max: 6, onnotice: () => undefined });
    try {
      await migrateOutreach(sql);
      const book = new MemoryLedger();
      await book.post(
        recipes.deposit({
          userId: CUSTOMER,
          assetId: asAssetId('USD'),
          amount: parseAmount('100'),
          rail: 'bank-sandbox',
          railRef: 'dep-pg-3',
        }),
      );
      let timeouts = 2;
      const reads: string[] = [];
      const ledger: StaffHoldLedger = {
        postRecipe: async (call) => {
          if (timeouts > 0) {
            timeouts -= 1;
            throw new Error('svc-ledger timed out');
          }
          return recipePosterOver(book).postRecipe(call);
        },
        findByKey: async (key) => {
          reads.push(key);
          return keyOf(book, key);
        },
      };
      let clock = Date.parse('2026-10-24T08:00:00.000Z');
      const store = new SqlStaffHoldStore(sql);
      const desk = new StaffHoldDesk({
        store,
        ledger,
        approvals: approvals(),
        settings: { confirmAccount: 'held-funds', expiryMaxHours: 24 },
        now: () => new Date(clock),
      });
      const hold = (amount: string, key: string) =>
        desk.place(FOUNDER, { userId: CUSTOMER, assetId: asAssetId('USD'), amount, reason: 'review', idempotencyKey: key });
      const first = (await hold('40', 'console:place:pg-l1')).hold.holdNo;
      const second = (await hold('10', 'console:place:pg-l2')).hold.holdNo;
      clock += 5_000;
      await desk.resolve(1);
      clock += 5_000;
      await desk.resolve(1);
      expect(reads).toEqual([`ops:hold:${first}`, `ops:hold:${second}`]);
      clock += 8 * 60_000;
      await desk.resolve();
      expect((await desk.list(CUSTOMER)).holds.map((h) => h.state)).toEqual(['refused', 'refused']);

      await book.post(recipes.staffHoldPlace({ holdNo: first, userId: CUSTOMER, assetId: asAssetId('USD'), amount: parseAmount('40') }));
      expect(await store.lost(new Date(clock - 86_400_000).toISOString(), new Date(clock - 600_000).toISOString(), 10)).toEqual([]);
      clock += 10 * 60_000;
      expect(await desk.recheckLost()).toBe(1);
      const holds = (await desk.list(CUSTOMER)).holds;
      expect(holds.find((h) => h.holdNo === first)).toMatchObject({ state: 'active', remaining: '40', movements: [{ status: 'posted' }] });
      expect(holds.find((h) => h.holdNo === second)).toMatchObject({
        state: 'refused',
        movements: [{ status: 'refused', code: 'ledger.post_lost' }],
      });
      expect(await store.lost(new Date(clock - 86_400_000).toISOString(), new Date(clock - 600_000).toISOString(), 10)).toEqual([]);

      await expect(sql`UPDATE ops.staff_hold_movements SET status = 'settling' WHERE hold_no = ${second}`).rejects.toThrow(
        /only becomes posted/,
      );
      await expect(sql`UPDATE ops.staff_hold_movements SET attempts = 9 WHERE hold_no = ${second}`).rejects.toThrow(/keeps its request/);
      await expect(
        sql`UPDATE ops.staff_hold_movements SET status = 'refused', code = 'ledger.other' WHERE hold_no = ${second}`,
      ).rejects.toThrow(/only becomes posted/);
      await expect(sql`UPDATE ops.staff_hold_movements SET checked_at = now() WHERE hold_no = ${first}`).rejects.toThrow(/never changes/);
      await expect(sql`UPDATE ops.staff_hold_movements SET status = 'posted', tx_id = 'tx-x' WHERE hold_no = ${second}`).rejects.toThrow(
        /only becomes posted/,
      );
      await expect(sql`UPDATE ops.staff_hold_movements SET uncertain = false WHERE hold_no = ${second}`).rejects.toThrow(
        /keeps its request/,
      );

      timeouts = 0;
      const frozen = new StaffHoldDesk({
        store,
        ledger: {
          postRecipe: async () => {
            throw new LedgerError('ledger is frozen', 'ledger.frozen');
          },
          findByKey: (key) => keyOf(book, key),
        },
        approvals: approvals(),
        settings: { confirmAccount: 'held-funds', expiryMaxHours: 24 },
        now: () => new Date(clock),
      });
      const third = (
        await frozen.place(FOUNDER, {
          userId: CUSTOMER,
          assetId: asAssetId('USD'),
          amount: '5',
          reason: 'review',
          idempotencyKey: 'console:place:pg-l3',
        })
      ).hold.holdNo;
      expect(await store.unsettled(new Date(clock + 4_999).toISOString(), 10)).toEqual([]);
      expect(await store.unsettled(new Date(clock + 5_000).toISOString(), 10)).toEqual([third]);
      await migrateOutreach(sql, 'down');
    } finally {
      await sql.end();
      await database.drop();
    }
  });
});
