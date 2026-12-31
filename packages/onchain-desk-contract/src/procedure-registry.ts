// Written by `procedures:write` (scripts/procedure-registry.mjs) from every `defineProcedure` in src/. Do not edit by hand.
import * as m_procedures from './procedures.js';

import type { ProcedureRecord } from '@intafaced/contracts/procedure';

const part_procedures: readonly ProcedureRecord[] = [
  m_procedures.DESK_READ,
  m_procedures.WALLETS_LIST,
  m_procedures.WALLET_PROOF_START,
  m_procedures.WALLET_PROVE,
  m_procedures.PRACTICE_MONEY,
  m_procedures.QUOTES_CREATE,
  m_procedures.ORDERS_DRAFT,
  m_procedures.ORDERS_SUBMIT,
  m_procedures.OUTCOME_READ,
  m_procedures.ORDER_READ,
  m_procedures.ORDER_CANCEL_START,
  m_procedures.ORDER_CANCEL,
  m_procedures.REPEAT_DRAFT,
  m_procedures.STOP_DRAFT,
  m_procedures.PLAN_STOP,
  m_procedures.ACTING_READ,
  m_procedures.ACTING_END,
  m_procedures.ORDER_BEGIN,
  m_procedures.ORDER_PUT_AWAY,
  m_procedures.APPROVAL_DRAFT,
  m_procedures.WITHDRAW_DRAFT,
  m_procedures.WALLET_READ,
  m_procedures.WALLET_TRADES,
];

/** Every call recorded in this package. */
export const ONCHAIN_DESK_PROCEDURES: readonly ProcedureRecord[] = [...part_procedures];
