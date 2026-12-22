import { ZERO, type Amount } from '@intafaced/ledger-client/money';
import { amt, arr, int, obj, type Json } from './wire-json.js';

export interface LeverageTier {
  readonly from: Amount;
  readonly maxLeverage: number;
}
export type MarginTables = ReadonlyMap<number, readonly LeverageTier[]>;

const FIRST_LISTED_TABLE = 50;

export function marginTablesOf(raw: Json | undefined): MarginTables {
  const tables = new Map<number, { from: Amount; maxLeverage: number }[]>();
  if (raw === undefined) return tables;
  for (const entry of arr(raw, 'marginTables')) {
    const [id, table] = arr(entry, 'marginTables[]');
    const tiers = arr(obj(table, 'margin table').marginTiers, 'marginTiers').map((t) => {
      const tier = obj(t, 'margin tier');
      return { from: amt(tier.lowerBound, 'lowerBound'), maxLeverage: int(tier.maxLeverage, 'tier maxLeverage') };
    });
    tables.set(int(id, 'margin table id'), tiers);
  }
  return tables;
}

/** External: a table id below 50 is not listed; it is itself the one leverage the market allows. */
export function leverageTiersOf(entry: { [key: string]: Json }, tables: MarginTables): readonly LeverageTier[] | null {
  if (typeof entry.marginTableId !== 'number') return null;
  const id = int(entry.marginTableId, 'marginTableId');
  const table = tables.get(id) ?? (id > 0 && id < FIRST_LISTED_TABLE ? [{ from: ZERO, maxLeverage: id }] : null);
  return table && table.length > 0 ? table : null;
}
