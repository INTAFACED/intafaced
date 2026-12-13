// Written by `procedures:write` (scripts/procedure-registry.mjs) from every `defineProcedure` in src/. Do not edit by hand.
import * as m_matching_submit_order from './matching-submit-order.js';

import type { ProcedureRecord } from '@intafaced/contracts/procedure';

const part_matching_submit_order: readonly ProcedureRecord[] = [m_matching_submit_order.MATCHING_SUBMIT_ORDER];

/** Every call recorded in this package. `procedures/<service>.schema.json` is written from this list. */
export const EXCHANGE_PROCEDURES: readonly ProcedureRecord[] = [...part_matching_submit_order];
