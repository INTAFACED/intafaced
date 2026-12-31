/** The answers of the service, taken from its own contract. */
import {
  APPROVAL_DRAFT,
  deskSchema,
  linkedSchema,
  ORDER_BEGIN,
  ORDER_CANCEL_START,
  ORDER_PUT_AWAY,
  ORDERS_DRAFT,
  orderSchema,
  PRACTICE_MONEY,
  quoteSchema,
  REPEAT_DRAFT,
  STOP_DRAFT,
  tradesSchema,
  WALLET_PROOF_START,
  walletSchema,
} from '@intafaced/onchain-desk-contract';

export type {
  BegunView,
  DeskView,
  OrderTerms,
  OrderView,
  QuoteView,
  Step,
  TradesView,
  TypedData,
  WalletView,
} from '@intafaced/onchain-desk-contract';
export const desk = {
  desk: deskSchema,
  linked: linkedSchema,
  wallet: walletSchema,
  trades: tradesSchema,
  order: orderSchema,
  quote: quoteSchema,
  draft: ORDERS_DRAFT.output,
  repeat: REPEAT_DRAFT.output,
  stop: STOP_DRAFT.output,
  steps: APPROVAL_DRAFT.output,
  cancellation: ORDER_CANCEL_START.output,
  proof: WALLET_PROOF_START.output,
  gift: PRACTICE_MONEY.output,
} as const;
export const begun = { begin: ORDER_BEGIN.output, away: ORDER_PUT_AWAY.output } as const;
