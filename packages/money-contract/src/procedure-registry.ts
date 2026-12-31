// Written by `procedures:write` (scripts/procedure-registry.mjs) from every `defineProcedure` in src/. Do not edit by hand.
import * as m_procedures from './procedures.js';

import type { ProcedureRecord } from '@intafaced/contracts/procedure';

const part_procedures: readonly ProcedureRecord[] = [
  m_procedures.MONEY_TAKE,
  m_procedures.MONEY_CARRY,
  m_procedures.MONEY_PROMISE_READ,
  m_procedures.MONEY_LET_GO,
  m_procedures.MONEY_PURSE,
];

/** Every call recorded in this package. */
export const MONEY_PROCEDURES: readonly ProcedureRecord[] = [...part_procedures];
