import type { Sql } from 'postgres';
import type { SettlementBookReader } from '../../settlement-book.js';
import { createHaltGuards } from '../../halts/guards.js';
import { loadTreasuryLimits, loadTreasuryMode } from '../../treasury/config.js';
import { UNWIRED_CONVERSION_INVENTORY, type ConversionInventorySource } from '../../treasury/exposure.js';
import { createTreasuryGuards } from '../../treasury/guards.js';
import { composeGuards, type PartialPayGuards } from '../guards.js';

export function createW5HaltsGuards(deps: {
  sql: Sql;
  env?: Record<string, string | undefined>;
  conversionInventory?: ConversionInventorySource;
  ledger?: SettlementBookReader;
}): PartialPayGuards {
  const env = deps.env ?? process.env;
  const halts = createHaltGuards({ sql: deps.sql, ledger: deps.ledger });
  const treasury = createTreasuryGuards({
    mode: loadTreasuryMode(env),
    limits: loadTreasuryLimits(env),
    inventory: deps.conversionInventory ?? UNWIRED_CONVERSION_INVENTORY,
  });
  return composeGuards(halts, treasury);
}
