// Written by `procedures:write` (scripts/procedure-registry.mjs) from every `defineProcedure` in src/. Do not edit by hand.
import * as m_procedures from './procedures.js';

import type { ProcedureRecord } from '@intafaced/contracts/procedure';

const part_procedures: readonly ProcedureRecord[] = [
  m_procedures.MONEY_TAKE,
  m_procedures.MONEY_CARRY,
  m_procedures.MONEY_PROMISE_READ,
  m_procedures.MONEY_LET_GO,
  m_procedures.MONEY_GIVES_BACK,
  m_procedures.MONEY_CAME_BACK,
  m_procedures.MONEY_CARD_ASKS,
  m_procedures.MONEY_PURSE,
  m_procedures.MONEY_DAY_TAKE,
  m_procedures.MONEY_DAY_BACK,
  m_procedures.MONEY_DAY_READ,
  m_procedures.MONEY_LEAVES,
  m_procedures.MONEY_RECEIPTS,
  m_procedures.MONEY_FOR,
  m_procedures.MONEY_OPEN,
  m_procedures.MONEY_OFF,
  m_procedures.MONEY_ON,
  m_procedures.MONEY_DAY,
];

/** Every call recorded in this package. */
export const MONEY_PROCEDURES: readonly ProcedureRecord[] = [...part_procedures];
