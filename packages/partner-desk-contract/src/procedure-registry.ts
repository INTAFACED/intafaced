// Written by `procedures:write` (scripts/procedure-registry.mjs) from every `defineProcedure` in src/. Do not edit by hand.
import * as m_procedures from './procedures.js';

import type { ProcedureRecord } from '@intafaced/contracts/procedure';

const part_procedures: readonly ProcedureRecord[] = [
  m_procedures.PARTNER_DESK_SESSION_CHALLENGE,
  m_procedures.PARTNER_DESK_SESSION_OPEN,
  m_procedures.PARTNER_DESK_SESSION_END,
  m_procedures.PARTNER_DESK_CREATE,
  m_procedures.PARTNER_DESK_NEW_SPLIT,
  m_procedures.PARTNER_DESK_READ,
  m_procedures.PARTNER_DESK_ME,
  m_procedures.PARTNER_DESK_INVITE,
  m_procedures.PARTNER_DESK_JOIN,
  m_procedures.PARTNER_DESK_APPROVE,
  m_procedures.PARTNER_DESK_ACCEPT_SPLIT,
  m_procedures.PARTNER_DESK_LEAVE,
  m_procedures.PARTNER_DESK_PREPARE_ORDER,
  m_procedures.PARTNER_DESK_SUBMIT_ORDER,
  m_procedures.PARTNER_DESK_READ_ORDER,
  m_procedures.PARTNER_DESK_STATEMENT,
  m_procedures.PARTNER_DESK_HEALTH,
  m_procedures.PARTNER_DESK_READY,
];

/** Every call recorded in this package. */
export const PARTNER_DESK_PROCEDURES: readonly ProcedureRecord[] = [...part_procedures];
