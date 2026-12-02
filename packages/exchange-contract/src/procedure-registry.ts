// Written by `procedures:write` (scripts/procedure-registry.mjs) from every `defineProcedure` in src/. Do not edit by hand.
import { MATCHING_SUBMIT_ORDER } from './matching-submit-order.js';

import { TRADE_LIFECYCLE_ADMISSION_PROOF } from './trade-lifecycle-admission-proof.js';

import type { ProcedureRecord } from '@intafaced/contracts/procedure';

const part_matching_submit_order: readonly ProcedureRecord[] = [MATCHING_SUBMIT_ORDER];

const part_trade_lifecycle_admission_proof: readonly ProcedureRecord[] = [TRADE_LIFECYCLE_ADMISSION_PROOF];

/** Every call recorded in this package. `procedures/<service>.schema.json` is written from this list. */
export const EXCHANGE_PROCEDURES: readonly ProcedureRecord[] = [...part_matching_submit_order, ...part_trade_lifecycle_admission_proof];
