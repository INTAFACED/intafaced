import type { Sql } from 'postgres';
import { asAssetId } from '@intafaced/contracts/asset-id';
import { PAY_WORK_ITEMS } from '@intafaced/contracts/home-work-items-procedures';
import { PAY_WITHDRAWAL_TIER_LIMITS } from '@intafaced/contracts/pay-withdrawal-procedures';
import { mountRecord, type RefusalOf } from '@intafaced/contracts/procedure-mount';
import { router } from '@intafaced/contracts/trpc';
import { formatAmount, parseAmount } from '@intafaced/ledger-client';

const noRefusals: RefusalOf = () => undefined;

export function createPayRouter(sql: Sql, limits: { readonly enforced: boolean }) {
  return router({
    /** Payments and payouts wait in git (project-state decision PR #5314), so nothing in them can wait for a person. */
    workItems: router({ list: mountRecord(PAY_WORK_ITEMS, () => ({ items: [] }), noRefusals) }),
    withdrawal: router({
      tierLimits: mountRecord(
        PAY_WITHDRAWAL_TIER_LIMITS,
        async () => {
          const rows = await sql<Array<{ tier: string; asset_id: string; per_tx: string; rolling_24h: string }>>`
            SELECT tier, asset_id, per_tx, rolling_24h FROM pay.withdrawal_limits
             WHERE per_tx IS NOT NULL AND rolling_24h IS NOT NULL
             ORDER BY tier, asset_id`;
          return {
            enforced: limits.enforced,
            limits: rows.map((r) => ({
              tier: r.tier,
              assetId: asAssetId(r.asset_id),
              perTx: formatAmount(parseAmount(r.per_tx)),
              rolling24h: formatAmount(parseAmount(r.rolling_24h)),
            })),
          };
        },
        noRefusals,
      ),
    }),
  });
}
export type PayRouter = ReturnType<typeof createPayRouter>;
