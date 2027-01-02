// Written by `procedures:write` (scripts/procedure-registry.mjs) from every `defineProcedure` in src/. Do not edit by hand.
import * as m_procedures from './procedures.js';
import * as m_service_procedures from './service-procedures.js';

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
  m_procedures.PARTNER_DESK_CLOSE_TODAY,
  m_procedures.PARTNER_DESK_HEALTH,
  m_procedures.PARTNER_DESK_READY,
];

const part_service_procedures: readonly ProcedureRecord[] = [
  m_service_procedures.PARTNER_DESK_TERMS_OF_ACCOUNT,
  m_service_procedures.PARTNER_DESK_PLACED_ELSEWHERE,
  m_service_procedures.PARTNER_DESK_GROUP_BY_CODE,
  m_service_procedures.PARTNER_DESK_GROUP_OF_ACCOUNT,
  m_service_procedures.PARTNER_DESK_JOIN_FROM_APP,
  m_service_procedures.PARTNER_DESK_LEAVE_FROM_APP,
  m_service_procedures.PARTNER_DESK_LEADERS_PART,
  m_service_procedures.PARTNER_DESK_GROUPS_LED,
  m_service_procedures.PARTNER_DESK_START_FROM_APP,
  m_service_procedures.PARTNER_DESK_GROUP_PAGE,
  m_service_procedures.PARTNER_DESK_CHANGE_GROUP_PAGE,
];

/** Every call recorded in this package. */
export const PARTNER_DESK_PROCEDURES: readonly ProcedureRecord[] = [...part_procedures, ...part_service_procedures];
