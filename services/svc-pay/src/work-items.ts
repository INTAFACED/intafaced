import type { Sql } from 'postgres';
import { hasScope, requireScope } from '@intafaced/auth';
import { checkAccess } from '@intafaced/config';
import { TRPCError } from '@trpc/server';
import type { Context } from '@intafaced/contracts';
import { router } from '@intafaced/contracts/trpc';
import { PAY_WORK_ITEMS } from '@intafaced/contracts/home-work-items-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { workItemsOutputSchema, type WorkItem, type WorkItemsOutput } from '@intafaced/contracts/home-work-items';
import { formatAmount, parseAmount } from '@intafaced/ledger-client';
import { payRefusal } from './record-refusal.js';

const PAYOUT_WAITING_TITLE = 'pay.payout_waiting';
const PAYOUT_WAITING_LIMIT = 100;

interface WaitingPayout {
  settlementId: string;
  net: string;
  assetId: string;
  failureCode: string | null;
}

export interface PayoutWaitingSource {
  waiting(userId: string): Promise<WaitingPayout[]>;
}

export function payoutWaitingFromSql(sql: Sql): PayoutWaitingSource {
  return {
    async waiting(userId) {
      const rows = await sql<Array<{ id: string; net: string; asset_id: string; status: string; failure_code: string | null }>>`
        SELECT s.id, s.net::text AS net, s.asset_id, s.status, s.failure_code
          FROM pay.settlements s
          JOIN pay.merchants m ON m.id = s.merchant_id
         WHERE m.user_id = ${userId}
           AND m.status = 'active'
           AND (s.status = 'posted' OR (s.status = 'failed' AND s.failure_code IS DISTINCT FROM 'pay.settlement_released'))
           AND NOT EXISTS (
                 SELECT 1
                   FROM pay.payment_events inc
                   JOIN pay.payment_events created
                     ON created.payment_id = inc.payment_id AND created.event = 'created'
                  WHERE inc.event = 'settlement.included'
                    AND inc.payload->>'settlementId' = s.id::text
                    AND created.payload->>'sandbox' = 'true'
               )
         ORDER BY s.settled_at ASC NULLS LAST, s.id ASC
         LIMIT ${PAYOUT_WAITING_LIMIT}
      `;
      return rows.map((row) => ({
        settlementId: row.id,
        net: row.net,
        assetId: row.asset_id,
        failureCode: row.status === 'failed' ? (row.failure_code ?? 'pay.payout_failed') : null,
      }));
    },
  };
}

const CODE = /^[a-z][a-z0-9]*([._][a-z0-9]+)*$/;

function payoutWaitingItems(rows: readonly WaitingPayout[], canSend: boolean): WorkItem[] {
  return rows.map((row) => ({
    id: `payout_waiting:${row.settlementId}`,
    kind: 'payout_waiting',
    source: 'pay',
    severity: canSend ? 'action' : 'info',
    titleKey: PAYOUT_WAITING_TITLE,
    link: `/pay/payouts/${encodeURIComponent(row.settlementId)}`,
    amount: { value: formatAmount(parseAmount(row.net)), asset: row.assetId },
    ...(row.failureCode && CODE.test(row.failureCode) ? { reasonCode: row.failureCode } : {}),
  }));
}

const PAY_SCOPES = ['pay:onboard', 'pay:read'] as const;

async function mayReadOwnPayouts(ctx: Context & { principal: NonNullable<Context['principal']> }): Promise<boolean> {
  let held = false;
  for (const scope of PAY_SCOPES) {
    if (!hasScope(ctx.principal.scopes, scope)) continue;
    try {
      requireScope(ctx.principal, scope);
    } catch {
      continue;
    }
    if (ctx.ownerPayGrant) {
      try {
        await ctx.ownerPayGrant.assertStillGranted(ctx.principal, scope);
      } catch (err) {
        if (!(err instanceof TRPCError && err.message === 'pay.owner_grant_withdrawn')) throw err;
        continue;
      }
    }
    held = true;
    break;
  }
  if (!held) return false;
  return checkAccess({ module: 'pay', plane: 'fiat', region: ctx.region, kycTier: ctx.principal.tier }).allowed;
}

export function createWorkItemsRouter(source: PayoutWaitingSource) {
  return router({
    workItems: router({
      list: mountRecord(
        PAY_WORK_ITEMS,
        async ({ ctx }): Promise<WorkItemsOutput> => {
          if (ctx.principal.key_env === 'sandbox' || !(await mayReadOwnPayouts(ctx))) return { items: [] };
          const canSend = hasScope(ctx.principal.scopes, 'pay:payout');
          return workItemsOutputSchema.parse({ items: payoutWaitingItems(await source.waiting(ctx.principal.userId), canSend) });
        },
        payRefusal,
      ),
    }),
  });
}
