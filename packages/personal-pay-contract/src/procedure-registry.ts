// Written by `procedures:write` (scripts/procedure-registry.mjs) from every `defineProcedure` in src/. Do not edit by hand.
import * as m_abroad from './abroad.js';
import * as m_cards from './cards.js';
import * as m_passes from './passes.js';
import * as m_procedures from './procedures.js';
import * as m_spends from './spends.js';

import type { ProcedureRecord } from '@intafaced/contracts/procedure';

const part_abroad: readonly ProcedureRecord[] = [m_abroad.ABROAD_SHOP, m_abroad.ABROAD_PRICE, m_abroad.ABROAD_PAY, m_abroad.ABROAD_CODES];

const part_cards: readonly ProcedureRecord[] = [
  m_cards.HELD_CARDS_LIST,
  m_cards.HELD_CARD_MAKE,
  m_cards.HELD_CARD_SHARE,
  m_cards.CARD_ASK_ANSWER,
  m_cards.SHARED_CARDS_END,
  m_cards.SHARED_CARDS_LEAVE_END,
  m_cards.HELD_CARD_END,
];

const part_passes: readonly ProcedureRecord[] = [
  m_passes.PASS_SHOPS,
  m_passes.PASS_BUY,
  m_passes.PASSES_LIST,
  m_passes.PASS_CODE,
  m_passes.PASS_USED,
];

const part_procedures: readonly ProcedureRecord[] = [
  m_procedures.PEOPLE_LOOKUP,
  m_procedures.PEOPLE_WALLET,
  m_procedures.SENDS_CREATE,
  m_procedures.ASKS_CREATE,
  m_procedures.BILLS_CREATE,
  m_procedures.BILL_READ,
  m_procedures.PAYMENT_READ,
  m_procedures.PAYMENT_WORDS,
  m_procedures.PAYMENT_SIGN,
  m_procedures.PAYMENT_DECLINE,
  m_procedures.PAYMENT_WITHDRAW,
  m_procedures.PAYMENT_REMIND,
  m_procedures.PAYMENT_HURRY,
  m_procedures.PAYMENT_STOP_WORDS,
  m_procedures.PAYMENT_STOP,
  m_procedures.REPEATS_CREATE,
  m_procedures.REPEAT_READ,
  m_procedures.REPEAT_SIGN,
  m_procedures.REPEAT_STOP_WORDS,
  m_procedures.REPEAT_STOP,
  m_procedures.LINKS_CREATE,
  m_procedures.LINK_SIGN,
  m_procedures.LINK_READ,
  m_procedures.LINK_COLLECT,
  m_procedures.LINK_BACK_WORDS,
  m_procedures.LINK_TAKE_BACK,
  m_procedures.OUTCOME_READ,
  m_procedures.REVIEW_LEAVE,
  m_procedures.REVIEW_PRESSED,
  m_procedures.OVERVIEW_READ,
  m_procedures.WALLET_CARD_READ,
  m_procedures.WALLET_CARD_CHANGE,
];

const part_spends: readonly ProcedureRecord[] = [
  m_spends.SPEND_OFFER,
  m_spends.SPEND_SEEN,
  m_spends.SPEND_OFF,
  m_spends.SPEND_SAID,
  m_spends.SPEND_TOLD,
  m_spends.SPEND_RETURNS,
  m_spends.SPEND_REFUND,
  m_spends.SPEND_REFUND_SIGNED,
  m_spends.SPENDS_LIST,
  m_spends.SPEND_READ,
  m_spends.SPEND_WORDS,
  m_spends.SPEND_SIGN,
];

/** Every call recorded in this package. */
export const PERSONAL_PAY_PROCEDURES: readonly ProcedureRecord[] = [
  ...part_abroad,
  ...part_cards,
  ...part_passes,
  ...part_procedures,
  ...part_spends,
];
