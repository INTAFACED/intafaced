// Written by `procedures:write` (scripts/procedure-registry.mjs) from every `defineProcedure` in src/. Do not edit by hand.
import * as m_procedures from './procedures.js';

import type { ProcedureRecord } from '@intafaced/contracts/procedure';

const part_procedures: readonly ProcedureRecord[] = [
  m_procedures.RECORDS_CREATE,
  m_procedures.PACE,
  m_procedures.RECORD_READ,
  m_procedures.RECORD_DELETE,
  m_procedures.RECORD_EVENTS,
  m_procedures.RECORD_FILE,
  m_procedures.RECORD_OVERVIEW,
  m_procedures.VERIFY_KEY,
  m_procedures.VERIFY_FILE,
];

/** Every call recorded in this package. */
export const TRADER_RECORD_PROCEDURES: readonly ProcedureRecord[] = [...part_procedures];
