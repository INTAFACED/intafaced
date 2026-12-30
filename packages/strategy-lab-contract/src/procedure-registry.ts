// Written by `procedures:write` (scripts/procedure-registry.mjs) from every `defineProcedure` in src/. Do not edit by hand.
import * as m_procedures from './procedures.js';

import type { ProcedureRecord } from '@intafaced/contracts/procedure';

const part_procedures: readonly ProcedureRecord[] = [
  m_procedures.LAB_DRAFT,
  m_procedures.LAB_CONFIRM,
  m_procedures.LAB_STRATEGIES,
  m_procedures.LAB_MARKET,
  m_procedures.LAB_CREATE_IDEA,
  m_procedures.LAB_IDEAS,
  m_procedures.LAB_DELETE_IDEA,
  m_procedures.LAB_TRY,
  m_procedures.LAB_FINAL,
  m_procedures.LAB_TESTS,
  m_procedures.LAB_TEST,
  m_procedures.LAB_ELSEWHERE,
  m_procedures.LAB_MARKETS,
];

/** Every call recorded in this package. */
export const STRATEGY_LAB_PROCEDURES: readonly ProcedureRecord[] = [...part_procedures];
