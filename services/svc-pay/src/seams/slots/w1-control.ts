import type { Sql } from 'postgres';
import type { PartialPayGuards } from '../guards.js';
import { createControlGuards } from '../../control/guards.js';
import { resolveMerchantControlsMode, type MerchantControlsMode } from '../../control/mode.js';
import type { SettlementBookReader } from '../../settlement-book.js';

export function createW1ControlGuards(deps: {
  sql: Sql;
  merchantControls?: MerchantControlsMode;
  ledger?: SettlementBookReader;
}): PartialPayGuards {
  const mode = deps.merchantControls ?? resolveMerchantControlsMode(process.env.PAY_MERCHANT_CONTROLS, process.env.APP_ENV);
  return createControlGuards({ sql: deps.sql, mode, ledger: deps.ledger });
}
