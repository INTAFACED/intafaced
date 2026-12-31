// Written by `procedures:write` (scripts/procedure-registry.mjs) from every `defineProcedure` in src/. Do not edit by hand.
import * as m_procedures from './procedures.js';

import type { ProcedureRecord } from '@intafaced/contracts/procedure';

const part_procedures: readonly ProcedureRecord[] = [
  m_procedures.LOOK_CREATE,
  m_procedures.LOOKS_LIST,
  m_procedures.LOOK_READ,
  m_procedures.DRAWN_LIST,
  m_procedures.LOOK_FORGET,
  m_procedures.FOLLOW_MAKE,
  m_procedures.FOLLOW_GET,
  m_procedures.FOLLOW_BESIDE,
];

/** Every call recorded in this package. */
export const FOLLOW_PROCEDURES: readonly ProcedureRecord[] = [...part_procedures];
