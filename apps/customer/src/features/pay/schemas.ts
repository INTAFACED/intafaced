import {
  P2P_CHAT_MESSAGES_LIST,
  P2P_CHAT_MESSAGES_SEND,
  P2P_CONTACTS_LIST,
  P2P_INSTRUMENTS_LIST,
  P2P_INSTRUMENTS_METHODS_LIST,
  P2P_INSTRUMENTS_REMOVAL_IMPACT,
  P2P_INSTRUMENTS_REVEAL_MASKED,
  P2P_MERCHANTS_ADVERTISER_TERMS,
  P2P_MERCHANTS_POSTING_ELIGIBILITY,
  P2P_MERCHANTS_PRESENCE,
  P2P_MERCHANTS_TODOS,
  P2P_BOARD_SORTS,
  P2P_OFFERS_BULK,
  P2P_OFFERS_EDIT_QUOTA,
  P2P_OFFERS_GET,
  P2P_OFFERS_PAGE,
  P2P_OFFERS_SHARE_LINKS_LIST,
  P2P_REPUTATION_APPEAL,
  P2P_REPUTATION_GET,
  P2P_REVIEWS_FOR_TRADE,
  P2P_REVIEWS_LEAVE,
  P2P_SETTLEMENT,
  P2P_TRADES_CONTRACT_ESCROW,
  P2P_TRADES_EXPORT,
  P2P_TRADES_GET,
  P2P_TRADES_PAGE,
  P2P_TRADES_PAYMENT_INSTRUMENT,
  P2P_TRADES_QUOTE,
  P2P_TRADES_RECEIPT,
  P2P_TRADES_REMARK_CASE,
  P2P_TRADES_REMIND,
  P2P_TRADES_REPORT_MISMATCH,
  P2P_TRADES_REPORT_SENSITIVE_REMARK,
  P2P_TRADES_TAKE,
} from '@intafaced/contracts/p2p-procedures';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import { z } from 'zod';
import type { ApiResult } from '../../shared/api';
import { asset, amount } from '@intafaced/contracts/pay-merchant-ops-procedures';
import { merchantSchema, paymentSchema, paymentEventOwnerSchema, paymentEventTeamSchema } from '@intafaced/contracts/customer-pay-schemas';
export {
  id,
  positiveAmount,
  sendInput,
  sendOutput,
  linkSchema,
  newLinkSchema,
  resolvedLinkSchema,
  checkoutSchema,
  paymentSchema,
  settlementSchema,
  mandateSchema,
  subscriptionSchema,
  executionSchema,
  subscriptionPostureSchema,
  webhookSchema,
  webhookDeliverySchema,
} from '@intafaced/contracts/customer-pay-schemas';

export function listed<T>(result: ApiResult<{ items: T[] }>): ApiResult<T[]> {
  return result.ok ? { ok: true, data: result.data.items } : result;
}

export type OfferPage = ProcedureOutput<typeof P2P_OFFERS_PAGE>;
export type BoardSort = (typeof P2P_BOARD_SORTS)[number];
export type BoardQuery = {
  asset?: string;
  fiatCurrency?: string;
  side?: 'buy' | 'sell';
  methodId?: string;
  fiatAmount?: string;
  sort?: BoardSort;
};
export type Instrument = ProcedureOutput<typeof P2P_INSTRUMENTS_LIST>[number];
export type RevealedInstrument = ProcedureOutput<typeof P2P_INSTRUMENTS_REVEAL_MASKED>;
export type MethodSchema = ProcedureOutput<typeof P2P_INSTRUMENTS_METHODS_LIST>[number];
export type MethodField = MethodSchema['fields'][number];
export type P2PRiskNotice = ProcedureOutput<typeof P2P_MERCHANTS_ADVERTISER_TERMS>;
export type P2PPostingEligibility = ProcedureOutput<typeof P2P_MERCHANTS_POSTING_ELIGIBILITY>;
export type PostOfferInput = {
  side: 'buy' | 'sell';
  asset: string;
  fiatCurrency: string;
  priceType: 'fixed' | 'float';
  price: string;
  minAmount: string;
  maxAmount: string;
  totalAmount?: string;
  methods: string[];
  terms?: string;
  acceptsNonInstant?: boolean;
  takerRequirements?: { minKycTier?: 'basic' | 'full' | 'institutional'; minCompletedOrders?: string; minCompletionRatePct?: string };
  autoReply?: string;
  offerId?: string;
};
export const paymentEventSchema = z.union([paymentEventOwnerSchema, paymentEventTeamSchema]);
export type Offer = ProcedureOutput<typeof P2P_OFFERS_GET>;
export type OfferEditQuota = ProcedureOutput<typeof P2P_OFFERS_EDIT_QUOTA>;
export type MethodSettlement = z.infer<typeof P2P_SETTLEMENT>;
type TradeBase = ProcedureOutput<typeof P2P_TRADES_TAKE>;
export type Trade = TradeBase & Partial<Omit<ProcedureOutput<typeof P2P_TRADES_GET>, keyof TradeBase>>;
export type TradeReminders = ProcedureOutput<typeof P2P_TRADES_REMIND>;
export type TradeMismatch = ProcedureOutput<typeof P2P_TRADES_REPORT_MISMATCH>;
export type RemarkCase = ProcedureOutput<typeof P2P_TRADES_REPORT_SENSITIVE_REMARK>;
export type RemarkCasesOn = ProcedureOutput<typeof P2P_TRADES_REMARK_CASE>;
export type TradeDestination = ProcedureOutput<typeof P2P_TRADES_PAYMENT_INSTRUMENT>;
export type OrderPage = ProcedureOutput<typeof P2P_TRADES_PAGE>;
export type OrderTab = OrderPage['trades'][number]['tab'];
export type OrderExport = ProcedureOutput<typeof P2P_TRADES_EXPORT>;
export type OrderReceipt = ProcedureOutput<typeof P2P_TRADES_RECEIPT>;
export type TakeQuote = ProcedureOutput<typeof P2P_TRADES_QUOTE> & { quoteId?: string };
export type ContractEscrowOffer = ProcedureOutput<typeof P2P_TRADES_CONTRACT_ESCROW>;
export type OrderReview = ProcedureOutput<typeof P2P_REVIEWS_LEAVE>;
export type TradeReviews = ProcedureOutput<typeof P2P_REVIEWS_FOR_TRADE>;
export type ChatPage = ProcedureOutput<typeof P2P_CHAT_MESSAGES_LIST>;
export type ChatMessage = ChatPage['messages'][number];
export type ChatSent = ProcedureOutput<typeof P2P_CHAT_MESSAGES_SEND>;
export type Contacts = ProcedureOutput<typeof P2P_CONTACTS_LIST>;
export type Reputation = ProcedureOutput<typeof P2P_REPUTATION_GET>;
export type CompletionAppeal = ProcedureOutput<typeof P2P_REPUTATION_APPEAL>;
export type Merchant = z.infer<typeof merchantSchema>;
export type Payment = z.infer<typeof paymentSchema>;

export type MethodRemovalImpact = ProcedureOutput<typeof P2P_INSTRUMENTS_REMOVAL_IMPACT>;

export type Presence = ProcedureOutput<typeof P2P_MERCHANTS_PRESENCE>;
export type PresenceWindow = Presence['windows'][number];
export type TodoItem = ProcedureOutput<typeof P2P_MERCHANTS_TODOS>['items'][number];

export type BulkOutcome = ProcedureOutput<typeof P2P_OFFERS_BULK>;

export type OfferUpdateInput = {
  price?: string;
  minAmount?: string;
  maxAmount?: string;
  totalAmount?: string;
  methods?: string[];
  terms?: string;
};

export type ShareLink = ProcedureOutput<typeof P2P_OFFERS_SHARE_LINKS_LIST>[number];
export { asset, amount };
