// Written by `procedures:write` (scripts/procedure-registry.mjs) from every `defineProcedure` in src/. Do not edit by hand.
import * as m_procedures from './procedures.js';
import * as m_shop_door from './shop-door.js';

import type { ProcedureRecord } from '@intafaced/contracts/procedure';

const part_procedures: readonly ProcedureRecord[] = [
  m_procedures.MORNING_READ,
  m_procedures.TRADING_SHOW,
  m_procedures.OFFERS_CREATE,
  m_procedures.OFFER_CHANGE,
  m_procedures.OFFER_SIGN,
  m_procedures.SALE_READ,
  m_procedures.BOOK_READ,
  m_procedures.MOVED_READ,
  m_procedures.MEMBERS_READ,
  m_procedures.MEMBERS_BRING,
  m_procedures.MEMBER_INVITE,
  m_procedures.BACKS_CREATE,
  m_procedures.BACK_SIGN,
  m_procedures.GROUPS_CREATE,
  m_procedures.GROUP_READ,
  m_procedures.GROUP_ARRIVE,
  m_procedures.OPEN_ARRIVE,
  m_procedures.PAGE_READ,
  m_procedures.BUYS_CREATE,
  m_procedures.OPEN_BUYS_CREATE,
  m_procedures.OPEN_BUY_FIND,
  m_procedures.OPEN_BUY_REKEY,
  m_procedures.BUY_READ,
  m_procedures.OPEN_BUY_READ,
  m_procedures.BUY_SIGN,
  m_procedures.OPEN_BUY_SIGN,
  m_procedures.BUY_WORDS,
  m_procedures.OPEN_BUY_WORDS,
  m_procedures.BUY_STOP,
  m_procedures.OPEN_BUY_STOP,
  m_procedures.BUY_STOP_SIGN,
  m_procedures.OPEN_BUY_STOP_SIGN,
  m_procedures.TRADING_HIDE,
  m_procedures.BUY_STAY,
  m_procedures.OPEN_BUY_STAY,
  m_procedures.BUY_DOOR,
  m_procedures.OPEN_BUY_DOOR,
  m_procedures.OPEN_REST_CREATE,
  m_procedures.OPEN_REST_SIGN,
  m_procedures.CARD_HOLD,
  m_procedures.CARD_SETTLE,
  m_procedures.CARD_BACK,
  m_procedures.BUY_RECEIPT,
  m_procedures.OPEN_BUY_RECEIPT,
  m_procedures.CAME_RECEIPT,
  m_procedures.OPEN_BUY_SEND,
  m_procedures.PRACTICE_DOLLARS,
  m_procedures.PRACTICE_NETWORK,
  m_procedures.PRACTICE_PEOPLE,
  m_procedures.PRACTICE_CHAT,
  m_procedures.WALLET_CARD_BUY,
];

const part_shop_door: readonly ProcedureRecord[] = [
  m_shop_door.SHOPS_CREATE,
  m_shop_door.SHOPS_READ,
  m_shop_door.SHOP_END,
  m_shop_door.SHOP_ORDERS_READ,
  m_shop_door.SHOP_ORDER_CREATE,
  m_shop_door.SHOP_ORDER_READ,
  m_shop_door.SHOP_ORDER_END,
];

/** Every call recorded in this package. */
export const GET_PAID_PROCEDURES: readonly ProcedureRecord[] = [...part_procedures, ...part_shop_door];
