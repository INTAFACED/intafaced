import type { Queryable } from '@intafaced/db';
import type { Sql } from 'postgres';
import { ZERO, formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import type { TreasuryLimits } from './config.js';

export interface ConversionInventorySource {
  readonly wired: boolean;
  openInventory(conn: Queryable, assetId: string): Promise<Amount>;
}

export const UNWIRED_CONVERSION_INVENTORY: ConversionInventorySource = Object.freeze({
  wired: false,
  openInventory: async () => ZERO,
});

async function pendingPayoutExposure(conn: Queryable, assetId: string): Promise<Amount> {
  const rows = await conn<Array<{ total: string }>>`
    SELECT COALESCE(SUM(a.net), 0)::text AS total
      FROM pay.payout_admissions a
     WHERE a.asset_id = ${assetId}
       AND NOT EXISTS (
         SELECT 1 FROM pay.payout_outcomes o
          WHERE o.admission_id = a.id AND o.kind IN ('settled', 'reversed', 'identity_cancelled')
       )
  `;
  const withdrawals = await conn<Array<{ total: string }>>`
    SELECT COALESCE(SUM(amount), 0)::text AS total
      FROM pay.withdrawals
     WHERE asset_id = ${assetId} AND status IN ('pending', 'held') AND rail <> 'internal'
  `;
  return parseAmount(rows[0]!.total) + parseAmount(withdrawals[0]!.total);
}

export interface AssetExposure {
  readonly assetId: string;
  readonly openConversionInventory: Amount | null;
  readonly pendingPayouts: Amount;
  readonly limit: Amount | null;
}

export async function assetExposure(
  conn: Queryable,
  assetId: string,
  limits: TreasuryLimits,
  inventory: ConversionInventorySource,
): Promise<AssetExposure> {
  return {
    assetId,
    openConversionInventory: inventory.wired ? await inventory.openInventory(conn, assetId) : null,
    pendingPayouts: await pendingPayoutExposure(conn, assetId),
    limit: limits.byAsset.get(assetId) ?? null,
  };
}

export async function treasuryExposureView(sql: Sql, limits: TreasuryLimits, inventory: ConversionInventorySource) {
  const pending = await sql<Array<{ asset_id: string }>>`
    SELECT asset_id FROM pay.payout_admissions UNION SELECT asset_id FROM pay.withdrawals WHERE status IN ('pending', 'held') AND rail <> 'internal'
  `;
  const assets = [...new Set([...limits.byAsset.keys(), ...pending.map((r) => r.asset_id)])].sort();
  const perAsset = [];
  for (const assetId of assets) {
    const e = await assetExposure(sql, assetId, limits, inventory);
    perAsset.push({
      assetCode: assetId,
      openConversionInventory: e.openConversionInventory === null ? null : formatAmount(e.openConversionInventory),
      pendingPayouts: formatAmount(e.pendingPayouts),
      limit: e.limit === null ? null : formatAmount(e.limit),
    });
  }
  return perAsset;
}
