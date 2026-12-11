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

/** A list procedure now returns `{ items, nextCursor }`. Callers that still render an array keep the items. */
export function listed<T>(result: ApiResult<{ items: T[] }>): ApiResult<T[]> {
  return result.ok ? { ok: true, data: result.data.items } : result;
}

// Browser projections of the mounted service outputs. No service/server roots are imported.
// Authorities: svc-bank/router.ts, svc-p2p/router.ts, svc-pay/{router,subscription-router,submerchant-router}.ts.
/** One board page (`offers.page`): continue with `nextCursor` under the same filters and sort. */
export type OfferPage = ProcedureOutput<typeof P2P_OFFERS_PAGE>;
export type BoardSort = (typeof P2P_BOARD_SORTS)[number];
/** What the board asks the service for. Everything is filtered and sorted there, so paging never misses a row. */
export type BoardQuery = {
  asset?: string;
  fiatCurrency?: string;
  side?: 'buy' | 'sell';
  methodId?: string;
  fiatAmount?: string;
  sort?: BoardSort;
};
/** One of the person's payment methods, headers only: a list never carries a value. */
export type Instrument = ProcedureOutput<typeof P2P_INSTRUMENTS_LIST>[number];
/** `instruments.revealMasked`: the owner's own values as svc-p2p masks them, read only on request and logged like every read. */
export type RevealedInstrument = ProcedureOutput<typeof P2P_INSTRUMENTS_REVEAL_MASKED>;
/** What a payment method needs in one market, as svc-p2p's registry publishes it. About the method, never about a person. */
export type MethodSchema = ProcedureOutput<typeof P2P_INSTRUMENTS_METHODS_LIST>[number];
export type MethodField = MethodSchema['fields'][number];
/** A versioned acceptance: the owner-published version and when this person accepted it (advertiser terms). */
export type P2PRiskNotice = ProcedureOutput<typeof P2P_MERCHANTS_ADVERTISER_TERMS>;
/** P-ads-merchant-01: the caller's free balance of one coin, as svc-p2p reads it from the ledger. */
/** P-ads-merchant-12: the posting checklist for one fiat, every check with the person's value and the target. */
export type P2PPostingEligibility = ProcedureOutput<typeof P2P_MERCHANTS_POSTING_ELIGIBILITY>;
/** P-ads-merchant-01: what the post-an-ad form sends to `offers.create`, besides its key and the terms version. */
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
  /** P-ads-merchant-04: what a taker must have; absent asks nothing more. */
  takerRequirements?: { minKycTier?: 'basic' | 'full' | 'institutional'; minCompletedOrders?: string; minCompletionRatePct?: string };
  /** P-ads-merchant-04: the greeting sent to a taker; absent is none. */
  autoReply?: string;
  /** The ad's own id, chosen once per form; the post's key names it too. */
  offerId?: string;
};
export const paymentEventSchema = z.union([paymentEventOwnerSchema, paymentEventTeamSchema]);
export type Offer = ProcedureOutput<typeof P2P_OFFERS_GET>;
/** P-ads-merchant-06: the person's ad edits today against the daily cap, and when the count starts again. */
export type OfferEditQuota = ProcedureOutput<typeof P2P_OFFERS_EDIT_QUOTA>;
export type MethodSettlement = z.infer<typeof P2P_SETTLEMENT>;
type TradeBase = ProcedureOutput<typeof P2P_TRADES_TAKE>;
/** One order: every trade call's fields, and the ones only `trades.get` adds (its terms, readable status, fee split and more). */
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
/** A take's figures: a preview quote, or a locked one, which carries its `quoteId` and counts down on this device. */
export type TakeQuote = ProcedureOutput<typeof P2P_TRADES_QUOTE> & { quoteId?: string };
export type ContractEscrowOffer = ProcedureOutput<typeof P2P_TRADES_CONTRACT_ESCROW>;
/** svc-p2p `reviews.*`: one good/bad review per party of a released order. */
export type OrderReview = ProcedureOutput<typeof P2P_REVIEWS_LEAVE>;
/** `reviews.forTrade`: the viewer's own review of the order and the visible one about them. */
export type TradeReviews = ProcedureOutput<typeof P2P_REVIEWS_FOR_TRADE>;
/** svc-p2p `chat.messages.list`: oldest first; `nextCursor` is set while a full page was returned. */
export type ChatPage = ProcedureOutput<typeof P2P_CHAT_MESSAGES_LIST>;
export type ChatMessage = ChatPage['messages'][number];
/** `chat.messages.send`: the stored message, `created: false` when the same client id had already been stored. */
export type ChatSent = ProcedureOutput<typeof P2P_CHAT_MESSAGES_SEND>;
/** `contacts.list` and every contacts change answer with the caller's whole lists of account ids. */
export type Contacts = ProcedureOutput<typeof P2P_CONTACTS_LIST>;
export type Reputation = ProcedureOutput<typeof P2P_REPUTATION_GET>;
/** P-trade-orders-21: the person's one completion appeal (`reputation.myAppeal`, `reputation.appeal`). */
export type CompletionAppeal = ProcedureOutput<typeof P2P_REPUTATION_APPEAL>;
export type Merchant = z.infer<typeof merchantSchema>;
export type Payment = z.infer<typeof paymentSchema>;

/** P-ads-merchant-18: the person's active sell ads that list a method, and which ones lose their last payable method. */
export type MethodRemovalImpact = ProcedureOutput<typeof P2P_INSTRUMENTS_REMOVAL_IMPACT>;

/** P-ads-merchant-08: the person's presence. A scheduled week is a list of windows in their own time zone. */
export type Presence = ProcedureOutput<typeof P2P_MERCHANTS_PRESENCE>;
export type PresenceWindow = Presence['windows'][number];
/** P-ads-merchant-08: one open order that waits on someone, with its deadline and where it is answered. */
export type TodoItem = ProcedureOutput<typeof P2P_MERCHANTS_TODOS>['items'][number];

/** P-ads-merchant-08: a bulk action's answer, one result per ad. */
export type BulkOutcome = ProcedureOutput<typeof P2P_OFFERS_BULK>;

/** P-ads-merchant-06: the fields an edit of a published ad may change; only the changed ones are sent. */
export type OfferUpdateInput = {
  price?: string;
  minAmount?: string;
  maxAmount?: string;
  totalAmount?: string;
  methods?: string[];
  terms?: string;
};

/** P-ads-merchant-07: a share link to the person's own ad, as svc-p2p lists it (never its token). */
export type ShareLink = ProcedureOutput<typeof P2P_OFFERS_SHARE_LINKS_LIST>[number];
export { asset, amount };
