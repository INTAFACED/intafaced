// Written by `procedures:write` (scripts/procedure-registry.mjs) from every `defineProcedure` in src/. Do not edit by hand.
import * as m_procedures from './procedures.js';

import type { ProcedureRecord } from '@intafaced/contracts/procedure';

const part_procedures: readonly ProcedureRecord[] = [
  m_procedures.SAVINGS_READ,
  m_procedures.SAVINGS_DAY,
  m_procedures.SAVINGS_WORDS,
  m_procedures.SAVINGS_SIGN,
  m_procedures.SAVINGS_OFF,
  m_procedures.SAVINGS_OFF_WORDS,
  m_procedures.SAVINGS_OFF_SIGN,
  m_procedures.SAVINGS_FILL,
  m_procedures.SAVINGS_BESIDE,
  m_procedures.SAVINGS_TRY,
  m_procedures.SAVINGS_FILL_READ,
];

/** Every call recorded in this package. */
export const SAVINGS_PROCEDURES: readonly ProcedureRecord[] = [...part_procedures];
