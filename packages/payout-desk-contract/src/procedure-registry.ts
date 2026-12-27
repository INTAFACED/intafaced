// Written by `procedures:write` (scripts/procedure-registry.mjs) from every `defineProcedure` in src/. Do not edit by hand.
import * as m_procedures from './procedures.js';

import type { ProcedureRecord } from '@intafaced/contracts/procedure';

const part_procedures: readonly ProcedureRecord[] = [
  m_procedures.CONFIG_READ,
  m_procedures.SIGN_IN_START,
  m_procedures.FIRMS_OPEN,
  m_procedures.FIRM_READ,
  m_procedures.FIRM_SETTINGS,
  m_procedures.KEYS_CREATE,
  m_procedures.KEYS_LIST,
  m_procedures.KEY_SHUT,
  m_procedures.PAYOUTS_CREATE,
  m_procedures.PAYOUT_FIND,
  m_procedures.PAYOUT_CHANGE_LIST,
  m_procedures.PAYOUT_REQUEST,
  m_procedures.PAYOUT_WITHDRAW,
  m_procedures.PAYOUT_TAKE_UP,
  m_procedures.PAYOUT_RETRY,
  m_procedures.PAYOUTS_LIST,
  m_procedures.PAYOUT_READ,
  m_procedures.PAYOUT_STATEMENT,
  m_procedures.PAYOUT_STATEMENT_FILE,
  m_procedures.PAYOUT_TRANSACTION,
  m_procedures.APPROVAL_READ,
  m_procedures.APPROVAL_SIGN,
  m_procedures.RECEIPT_READ,
  m_procedures.WEBHOOKS_CREATE,
  m_procedures.WEBHOOKS_LIST,
  m_procedures.WEBHOOK_REMOVE,
  m_procedures.WEBHOOK_DELIVERIES,
  m_procedures.WEBHOOK_RESEND,
];

/** Every call recorded in this package. */
export const PAYOUT_DESK_PROCEDURES: readonly ProcedureRecord[] = [...part_procedures];
