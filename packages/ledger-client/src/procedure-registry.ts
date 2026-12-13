// Written by `procedures:write` (scripts/procedure-registry.mjs) from every `defineProcedure` in src/. Do not edit by hand.
import * as m_history_page_record from './history-page-record.js';
import * as m_operator_reverse_record from './operator-reverse-record.js';
import * as m_post_recipe_record from './post-recipe-record.js';

import type { ProcedureRecord } from '@intafaced/contracts/procedure';

const part_history_page_record: readonly ProcedureRecord[] = [m_history_page_record.LEDGER_HISTORY_PAGE];

const part_operator_reverse_record: readonly ProcedureRecord[] = [m_operator_reverse_record.LEDGER_OPERATOR_REVERSE];

const part_post_recipe_record: readonly ProcedureRecord[] = [m_post_recipe_record.LEDGER_POST_RECIPE];

/** Every call recorded in this package. `procedures/<service>.schema.json` is written from this list. */
export const LEDGER_PROCEDURES: readonly ProcedureRecord[] = [
  ...part_history_page_record,
  ...part_operator_reverse_record,
  ...part_post_recipe_record,
];
