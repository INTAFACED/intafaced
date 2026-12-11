import { dec, str, times } from '../../../data/decimal';
import type { Offer, Reputation, TakeQuote, Trade } from '../schemas';

export type OrderBucket = 'active' | 'disputed' | 'completed' | 'cancelled';
export type OrderFilter = OrderBucket | 'all';

export function orderBucket(trade: Pick<Trade, 'status'>): OrderBucket {
  switch (trade.status) {
    case 'created':
    case 'escrowed':
    case 'fiat_sent':
      return 'active';
    case 'disputed':
      return 'disputed';
    case 'released':
      return 'completed';
    case 'cancelled':
      return 'cancelled';
  }
}

export type StepId = 'created' | 'escrowed' | 'fiat_sent' | 'closed';
export type StepState = 'done' | 'current' | 'pending' | 'unknown' | 'stopped';
export type Role = 'buyer' | 'seller' | 'observer';
export type Outcome = 'open' | 'released' | 'returned' | 'voided' | 'disputed' | 'cancelled';
export type Waiting = 'you' | 'counterparty' | 'service' | 'moderator' | 'nobody';
export type OrderAction = 'markPaid' | 'release' | 'cancel' | 'dispute';

export interface EscrowView {
  role: Role;
  steps: { id: StepId; state: StepState }[];
  outcome: Outcome;
  waitingOn: Waiting;
  actions: OrderAction[];
}

type TradeFacts = Pick<Trade, 'status' | 'resolution' | 'buyerId' | 'sellerId' | 'escrowedAt'> & Partial<Pick<Trade, 'escrowKind'>>;

export function roleIn(trade: Pick<Trade, 'buyerId' | 'sellerId'>, userId: string | null): Role {
  if (!userId) return 'observer';
  if (trade.buyerId === userId) return 'buyer';
  return trade.sellerId === userId ? 'seller' : 'observer';
}

export function escrowView(trade: TradeFacts, userId: string | null): EscrowView {
  const role = roleIn(trade, userId);
  const locked = trade.escrowedAt !== null;
  const steps = (states: Record<StepId, StepState>) =>
    (['created', 'escrowed', 'fiat_sent', 'closed'] as const).map((id) => ({ id, state: states[id] }));
  const actions: OrderAction[] = [];
  if (role === 'buyer' && trade.status === 'escrowed') actions.push('markPaid');
  if (role === 'seller' && trade.status === 'fiat_sent') actions.push('release');
  const contract = trade.escrowKind === 'contract';
  if (role !== 'observer' && !contract && (trade.status === 'created' || trade.status === 'escrowed')) actions.push('cancel');
  if (role !== 'observer' && (trade.status === 'fiat_sent' || (!contract && trade.status === 'escrowed'))) actions.push('dispute');
  switch (trade.status) {
    case 'created':
      return {
        role,
        outcome: 'open',
        waitingOn: 'service',
        actions,
        steps: steps({ created: 'current', escrowed: 'pending', fiat_sent: 'pending', closed: 'pending' }),
      };
    case 'escrowed':
      return {
        role,
        outcome: 'open',
        waitingOn: role === 'buyer' ? 'you' : 'counterparty',
        actions,
        steps: steps({ created: 'done', escrowed: 'done', fiat_sent: 'current', closed: 'pending' }),
      };
    case 'fiat_sent':
      return {
        role,
        outcome: 'open',
        waitingOn: role === 'seller' ? 'you' : 'counterparty',
        actions,
        steps: steps({ created: 'done', escrowed: 'done', fiat_sent: 'done', closed: 'current' }),
      };
    case 'disputed':
      return {
        role,
        outcome: 'disputed',
        waitingOn: 'moderator',
        actions,
        steps: steps({ created: 'done', escrowed: 'done', fiat_sent: 'unknown', closed: 'stopped' }),
      };
    case 'released':
      return {
        role,
        outcome: 'released',
        waitingOn: 'nobody',
        actions,
        steps: steps({ created: 'done', escrowed: 'done', fiat_sent: 'done', closed: 'done' }),
      };
    case 'cancelled':
      return {
        role,
        outcome: trade.resolution === 'voided' ? 'voided' : trade.resolution === 'refunded' ? 'returned' : 'cancelled',
        waitingOn: 'nobody',
        actions,
        steps: steps({ created: 'done', escrowed: locked ? 'done' : 'unknown', fiat_sent: 'unknown', closed: 'stopped' }),
      };
  }
}

export function timeLeft(
  deadlineAt: string | null,
  nowMs: number,
): { kind: 'none' } | { kind: 'left' | 'past'; hours: number; minutes: number } {
  if (!deadlineAt) return { kind: 'none' };
  const at = Date.parse(deadlineAt);
  if (!Number.isFinite(at)) return { kind: 'none' };
  const diff = at - nowMs;
  const abs = Math.abs(diff);
  return { kind: diff >= 0 ? 'left' : 'past', hours: Math.floor(abs / 3_600_000), minutes: Math.floor((abs % 3_600_000) / 60_000) };
}

export type DisputeStage = 'opened' | 'evidence' | 'review' | 'ruled';
export function disputeStages(dispute: {
  status: 'open' | 'resolved';
  evidence: readonly unknown[];
  moderatorId: string | null;
  lastSeenByModeratorAt: string | null;
}): { id: DisputeStage; state: 'done' | 'current' | 'pending' }[] {
  const resolved = dispute.status === 'resolved';
  const reviewing = resolved || dispute.moderatorId !== null || dispute.lastSeenByModeratorAt !== null;
  const stages: { id: DisputeStage; done: boolean }[] = [
    { id: 'opened', done: true },
    { id: 'evidence', done: dispute.evidence.length > 0 || reviewing },
    { id: 'review', done: resolved },
    { id: 'ruled', done: resolved },
  ];
  let current = false;
  return stages.map(({ id, done }) => {
    if (done) return { id, state: 'done' as const };
    if (!current) {
      current = true;
      return { id, state: 'current' as const };
    }
    return { id, state: 'pending' as const };
  });
}

export const offerMethodIds = (offer: Pick<Offer, 'methods'>): string[] =>
  offer.methods.flatMap((method) =>
    typeof method === 'string'
      ? [method]
      : method && typeof method === 'object' && 'id' in method && typeof (method as { id: unknown }).id === 'string'
        ? [(method as { id: string }).id]
        : [],
  );

export type TakeCheck =
  | { kind: 'empty' }
  | { kind: 'invalid' }
  | { kind: 'belowMin' }
  | { kind: 'aboveMax' }
  | { kind: 'aboveRemaining' }
  | { kind: 'ok'; amount: string; fiatTotal: string | null };

export function checkTake(
  offer: Pick<Offer, 'priceType' | 'price' | 'minAmount' | 'maxAmount' | 'remainingAmount'>,
  amount: string,
): TakeCheck {
  const text = amount.trim();
  if (text === '' || text === '.') return { kind: 'empty' };
  const typed = /^\d+(\.\d{1,18})?$/.test(text) ? dec(text) : null;
  if (typed === null || typed <= 0n) return { kind: 'invalid' };
  const min = dec(offer.minAmount);
  const max = dec(offer.maxAmount);
  const remaining = dec(offer.remainingAmount);
  const price = dec(offer.price);
  if (min === null || max === null || remaining === null || price === null) return { kind: 'invalid' };
  if (typed < min) return { kind: 'belowMin' };
  if (typed > max) return { kind: 'aboveMax' };
  if (typed > remaining) return { kind: 'aboveRemaining' };
  return { kind: 'ok', amount: str(typed), fiatTotal: offer.priceType === 'fixed' ? str(times(typed, price)) : null };
}

export const isOwnOffer = (offer: Pick<Offer, 'makerId'>, userId: string | null | undefined): boolean =>
  Boolean(userId) && offer.makerId.toLowerCase() === userId!.toLowerCase();

export const takerRole = (offer: Pick<Offer, 'side'>): 'buyer' | 'seller' => (offer.side === 'sell' ? 'buyer' : 'seller');

export function feePercent(feeBps: number): string {
  const whole = Math.floor(feeBps / 100);
  const fraction = String(feeBps % 100)
    .padStart(2, '0')
    .replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : String(whole);
}

export function exceedsAvailable(amountText: string, available: string): boolean {
  const text = amountText.trim();
  if (!/^\d+(\.\d{1,18})?$/.test(text)) return false;
  const typed = dec(text);
  const have = dec(available);
  return typed !== null && have !== null && typed > 0n && typed > have;
}

export type TakeRequest = { offerId: string; amount: string; method: string };
export type TakeRequestCheck =
  { ok: true; request: TakeRequest } | { ok: false; kind: Exclude<TakeCheck['kind'], 'ok'> | 'noMethod' | 'inactive' };

export function takeRequest(
  offer: Pick<Offer, 'id' | 'status' | 'priceType' | 'price' | 'minAmount' | 'maxAmount' | 'remainingAmount' | 'methods'>,
  amountText: string,
  method: string,
): TakeRequestCheck {
  if (offer.status !== 'active') return { ok: false, kind: 'inactive' };
  const check = checkTake(offer, amountText);
  if (check.kind !== 'ok') return { ok: false, kind: check.kind };
  if (!method || !offerMethodIds(offer).includes(method)) return { ok: false, kind: 'noMethod' };
  return { ok: true, request: { offerId: offer.id.toLowerCase(), amount: check.amount, method } };
}

const same = (a: string, b: string) => {
  const x = dec(a);
  const y = dec(b);
  return x !== null && y !== null && x === y;
};

export function quoteIsConsistent(offer: Pick<Offer, 'priceType' | 'price'>, request: TakeRequest, quote: TakeQuote): boolean {
  const amount = dec(quote.amount);
  const fee = dec(quote.fee);
  const net = dec(quote.netAmount);
  if (amount === null || fee === null || net === null) return false;
  if (!same(quote.amount, request.amount)) return false;
  if (fee > amount || net !== amount - fee) return false;
  if (offer.priceType === 'fixed' && !same(quote.price, offer.price)) return false;
  return true;
}

export const sameQuoteFigures = (a: TakeQuote, b: TakeQuote): boolean =>
  same(a.amount, b.amount) &&
  same(a.price, b.price) &&
  same(a.fiatAmount, b.fiatAmount) &&
  a.feeBps === b.feeBps &&
  same(a.fee, b.fee) &&
  same(a.netAmount, b.netAmount);

export const sameTakeTerms = (a: Offer, b: Offer): boolean =>
  a.id.toLowerCase() === b.id.toLowerCase() &&
  a.makerId === b.makerId &&
  a.side === b.side &&
  a.asset === b.asset &&
  a.fiatCurrency === b.fiatCurrency &&
  a.priceType === b.priceType &&
  same(a.price, b.price) &&
  same(a.minAmount, b.minAmount) &&
  same(a.maxAmount, b.maxAmount) &&
  a.status === b.status &&
  a.terms === b.terms &&
  JSON.stringify(a.methods) === JSON.stringify(b.methods);

export function tradeMatchesTake(
  trade: Trade,
  offer: Pick<Offer, 'id' | 'makerId' | 'side' | 'asset' | 'fiatCurrency'>,
  userId: string,
  request: Pick<TakeRequest, 'amount' | 'method'> | null,
  tradeId: string,
): boolean {
  const taker = offer.side === 'sell' ? trade.buyerId : trade.sellerId;
  const maker = offer.side === 'sell' ? trade.sellerId : trade.buyerId;
  return (
    trade.id.toLowerCase() === tradeId.toLowerCase() &&
    trade.offerId.toLowerCase() === offer.id.toLowerCase() &&
    taker.toLowerCase() === userId.toLowerCase() &&
    maker.toLowerCase() === offer.makerId.toLowerCase() &&
    trade.asset === offer.asset &&
    trade.fiatCurrency === offer.fiatCurrency &&
    (request === null || (trade.method === request.method && same(trade.amount, request.amount)))
  );
}

export type TakeFailure =
  | 'unconfirmed'
  | 'notFound'
  | 'termsChanged'
  | 'quoteChanged'
  | 'quoteExpired'
  | 'orderCap'
  | 'requirementNotMet'
  | 'pairLimit'
  | 'verificationLimit'
  | 'limitsUnset'
  | 'methodRetired'
  | 'nonInstantRefused'
  | 'floatingCashRefused'
  | 'buyingPaused'
  | 'shortBalance'
  | 'ownOffer'
  | 'unavailable'
  | 'blocked'
  | 'methodRefused'
  | 'tooSmall'
  | 'outOfBounds'
  | 'signIn'
  | 'noRecord'
  | 'verify'
  | 'region'
  | 'contact'
  | 'stepUp'
  | 'stepUpExpired'
  | 'stepUpFailed'
  | 'stepUpUnchecked'
  | 'unchecked'
  | 'viewChanged'
  | 'noService'
  | 'generic';

const DEFINITE_TAKE_CODES: ReadonlySet<string> = new Set([
  'p2p.quote_expired',
  'p2p.quote_changed',
  'p2p.quote_not_found',
  'p2p.quote_mismatch',
  'p2p.active_order_cap',
  'p2p.pair_limit_exceeded',
  'p2p.config_unset',
  'p2p.verification_order_min',
  'p2p.verification_order_max',
  'p2p.verification_daily_limit',
  'p2p.verification_lifetime_limit',
  'p2p.verification_limit_currency',
  'p2p.verification_limits_invalid',
  'p2p.verification_level_unwired',
  'p2p.method_delisted',
  'p2p.non_instant_not_accepted',
  'p2p.floating_not_allowed_for_method',
  'p2p.buying_restricted',
  'p2p.insufficient_balance',
  'p2p.offer_unfunded',
  'p2p.invalid_amount',
  'p2p.amount_below_min',
  'p2p.amount_above_max',
  'p2p.insufficient_offer_liquidity',
  'p2p.offer_not_active',
  'p2p.offer_not_found',
  'p2p.offer_private',
  'p2p.share_link_expired',
  'p2p.share_link_revoked',
  'p2p.maker_offline',
  'p2p.requirement_not_met',
  'p2p.counterparty_unavailable',
  'p2p.counterparty_unverifiable',
  'p2p.self_trade',
  'p2p.blocked',
  'p2p.take_refused',
  'p2p.release_unpostable',
  'p2p.trading_disabled',
  'p2p.fee_bps_unset',
  'p2p.invalid_fee_bps',
  'denied.kyc_required',
  'denied.region_blocked',
  'denied.region_unknown',
  'p2p.contact_required',
  'p2p.contact_unverifiable',
  'p2p.take_gate_unwired',
  'auth.step_up_required',
  'auth.step_up_expired',
  'auth.step_up_failed',
  'p2p.step_up_unverifiable',
]);
const OPEN_TAKE_CODES: ReadonlySet<string> = new Set([
  'p2p.trade_exists',
  'p2p.escrow_lock_uncertain',
  'p2p.escrow_terms_unproven',
  'p2p.escrow_missing',
  'p2p.trade_moved',
]);

export function takeRefusalIsDefinite(failure: { reason: string; code?: string; status?: number }): boolean {
  if (failure.reason === 'uncertain' || failure.reason === 'aborted') return false;
  if (failure.code && DEFINITE_TAKE_CODES.has(failure.code)) return true;
  if (failure.code && OPEN_TAKE_CODES.has(failure.code)) return false;
  return failure.status !== undefined && [400, 401, 403, 404, 422].includes(failure.status);
}

export function takeFailureKind(failure: { reason: string; code?: string; status?: number }): TakeFailure {
  switch (failure.code) {
    case 'pay.take_unconfirmed':
    case 'pay.operation_unresolved':
    case 'pay.reconciliation_in_progress':
      return 'unconfirmed';
    case 'pay.take_not_found':
      return 'notFound';
    case 'pay.take_terms_changed':
      return 'termsChanged';
    case 'pay.take_quote_changed':
    case 'p2p.quote_changed':
    case 'p2p.quote_mismatch':
      return 'quoteChanged';
    case 'p2p.quote_expired':
    case 'p2p.quote_not_found':
      return 'quoteExpired';
    case 'p2p.active_order_cap':
      return 'orderCap';
    case 'p2p.requirement_not_met':
      return 'requirementNotMet';
    case 'p2p.pair_limit_exceeded':
      return 'pairLimit';
    case 'p2p.verification_order_min':
    case 'p2p.verification_order_max':
    case 'p2p.verification_daily_limit':
    case 'p2p.verification_lifetime_limit':
    case 'p2p.verification_limit_currency':
      return 'verificationLimit';
    case 'p2p.config_unset':
    case 'p2p.verification_limits_invalid':
    case 'p2p.verification_level_unwired':
      return 'limitsUnset';
    case 'p2p.method_delisted':
      return 'methodRetired';
    case 'p2p.non_instant_not_accepted':
      return 'nonInstantRefused';
    case 'p2p.floating_not_allowed_for_method':
      return 'floatingCashRefused';
    case 'p2p.buying_restricted':
      return 'buyingPaused';
    case 'p2p.insufficient_balance':
      return 'shortBalance';
    case 'pay.take_own_offer':
    case 'p2p.self_trade':
      return 'ownOffer';
    case 'pay.take_offer_unavailable':
    case 'p2p.offer_not_active':
    case 'p2p.offer_not_found':
    case 'p2p.offer_unfunded':
    case 'p2p.trading_disabled':
    case 'p2p.offer_private':
    case 'p2p.share_link_expired':
    case 'p2p.share_link_revoked':
    case 'p2p.maker_offline':
    case 'p2p.counterparty_unavailable':
      return 'unavailable';
    case 'p2p.blocked':
      return 'blocked';
    case 'denied.kyc_required':
      return 'verify';
    case 'denied.region_blocked':
    case 'denied.region_unknown':
      return 'region';
    case 'p2p.take_refused':
      return 'methodRefused';
    case 'p2p.contact_required':
      return 'contact';
    case 'auth.step_up_required':
      return 'stepUp';
    case 'auth.step_up_expired':
      return 'stepUpExpired';
    case 'auth.step_up_failed':
      return 'stepUpFailed';
    case 'p2p.step_up_unverifiable':
      return 'stepUpUnchecked';
    case 'p2p.contact_unverifiable':
    case 'p2p.take_gate_unwired':
      return 'unchecked';
    case 'p2p.release_unpostable':
      return 'tooSmall';
    case 'p2p.invalid_amount':
    case 'p2p.amount_below_min':
    case 'p2p.amount_above_max':
    case 'p2p.insufficient_offer_liquidity':
      return 'outOfBounds';
    case 'pay.recovery_journal_unavailable':
      return 'noRecord';
    case 'pay.p2p_view_changed':
    case 'pay.reconciliation_context_changed':
      return 'viewChanged';
  }
  if (failure.reason === 'unauthorized' || failure.code === 'pay.session_required') return 'signIn';
  if (failure.reason === 'uncertain') return 'unconfirmed';
  if (failure.reason === 'unreachable' || failure.reason === 'not_supported') return 'noService';
  return 'generic';
}

export const tradeMovedFromQuote = (trade: Pick<Trade, 'price' | 'fiatAmount'>, quote: Pick<TakeQuote, 'price' | 'fiatAmount'>): boolean =>
  !same(trade.price, quote.price) || !same(trade.fiatAmount, quote.fiatAmount);

export function placedNotice(input: {
  heldReference: string | null;
  trade: Pick<Trade, 'id' | 'price' | 'fiatAmount'>;
  quote: Pick<TakeQuote, 'price' | 'fiatAmount'>;
  placedNow: boolean;
}): 'earlier' | 'moved' | 'resent' | null {
  const held = input.heldReference !== null && input.trade.id.toLowerCase() === input.heldReference.toLowerCase();
  if (held && !input.placedNow) return 'earlier';
  if (tradeMovedFromQuote(input.trade, input.quote)) return 'moved';
  return held ? 'resent' : null;
}

export type MakerSummary =
  | { kind: 'new' }
  | { kind: 'unfinished'; orders: number }
  | { kind: 'record'; orders: number; completionRate: number; releaseSecs: number | null };

export function makerSummary(
  reputation: Pick<Reputation, 'tradesTotal' | 'completed' | 'cancelled' | 'completionRate' | 'avgReleaseSecs'>,
): MakerSummary {
  if (reputation.tradesTotal === 0) return { kind: 'new' };
  if (reputation.completed + reputation.cancelled === 0) return { kind: 'unfinished', orders: reputation.tradesTotal };
  return {
    kind: 'record',
    orders: reputation.tradesTotal,
    completionRate: reputation.completionRate,
    releaseSecs: reputation.completed > 0 ? reputation.avgReleaseSecs : null,
  };
}

export function splitDuration(seconds: number): { unit: 'seconds' | 'minutes' | 'hours'; major: number; minor: number | null } {
  const total = Math.max(0, Math.floor(seconds));
  if (total < 60) return { unit: 'seconds', major: total, minor: null };
  if (total < 3600) return { unit: 'minutes', major: Math.floor(total / 60), minor: total % 60 };
  return { unit: 'hours', major: Math.floor(total / 3600), minor: Math.floor((total % 3600) / 60) };
}

export interface OfferFormValues {
  side: 'buy' | 'sell';
  asset: string;
  fiatCurrency: string;
  priceType: 'fixed' | 'float';
  price: string;
  minAmount: string;
  maxAmount: string;
  totalAmount: string;
  methods: string[];
  terms: string;
  acceptsNonInstant: boolean;
  reqLevel: '' | RequiredLevel;
  reqOrders: string;
  reqRate: string;
  autoReply: string;
}

export type RequiredLevel = 'basic' | 'full' | 'institutional';
export const REQUIRED_LEVELS: readonly RequiredLevel[] = ['basic', 'full', 'institutional'];

export function requirementProblems(values: OfferFormValues): { reqOrders?: 'invalid'; reqRate?: 'invalid'; autoReply?: 'tooLong' } {
  const orders = values.reqOrders.trim();
  const rate = values.reqRate.trim();
  return {
    ...(values.autoReply.trim().length > 500 ? { autoReply: 'tooLong' as const } : {}),
    ...(orders === '' || /^\d{1,9}$/.test(orders) ? {} : { reqOrders: 'invalid' as const }),
    ...(rate === '' || /^(?:100(?:\.0{1,2})?|\d{1,2}(?:\.\d{1,2})?)$/.test(rate) ? {} : { reqRate: 'invalid' as const }),
  };
}

export function requirementsInput(
  values: OfferFormValues,
): { minKycTier?: RequiredLevel; minCompletedOrders?: string; minCompletionRatePct?: string } | undefined {
  const orders = values.reqOrders.trim();
  const rate = values.reqRate.trim();
  const out = {
    ...(values.reqLevel === '' ? {} : { minKycTier: values.reqLevel }),
    ...(orders === '' ? {} : { minCompletedOrders: orders }),
    ...(rate === '' ? {} : { minCompletionRatePct: rate }),
  };
  return Object.keys(out).length === 0 ? undefined : out;
}

export type OfferFormField = 'asset' | 'fiatCurrency' | 'price' | 'minAmount' | 'maxAmount' | 'totalAmount' | 'methods' | 'terms';
export type OfferFormProblem = 'required' | 'invalid' | 'minTooHigh' | 'totalTooLow' | 'tooLong' | 'nonInstantConsent';

export const emptyOffer = (): OfferFormValues => ({
  side: 'sell',
  asset: '',
  fiatCurrency: '',
  priceType: 'fixed',
  price: '',
  minAmount: '',
  maxAmount: '',
  totalAmount: '',
  methods: [],
  terms: '',
  acceptsNonInstant: false,
  reqLevel: '',
  reqOrders: '',
  reqRate: '',
  autoReply: '',
});

export const offerToForm = (offer: Offer): OfferFormValues => ({
  side: offer.side,
  asset: offer.asset,
  fiatCurrency: offer.fiatCurrency,
  priceType: offer.priceType,
  price: offer.price,
  minAmount: offer.minAmount,
  maxAmount: offer.maxAmount,
  totalAmount: '',
  methods: offerMethodIds(offer),
  terms: offer.terms,
  acceptsNonInstant: offer.acceptsNonInstant ?? false,
  reqLevel: offer.takerRequirements?.minKycTier ?? '',
  reqOrders: offer.takerRequirements?.minCompletedOrders ?? '',
  reqRate: offer.takerRequirements?.minCompletionRatePct ?? '',
  autoReply: offer.autoReply ?? '',
});

const exact = (value: string): bigint | null => {
  const text = value.trim();
  return /^\d+(\.\d{1,18})?$/.test(text) ? dec(text) : null;
};

export function checkOfferForm(
  values: OfferFormValues,
  nonInstant: ReadonlySet<string> = new Set(),
): Partial<Record<OfferFormField, OfferFormProblem>> {
  const problems: Partial<Record<OfferFormField, OfferFormProblem>> = {};
  if (values.asset.trim() === '') problems.asset = 'required';
  else if (!/^[A-Z0-9._-]{1,16}$/.test(values.asset.trim().toUpperCase())) problems.asset = 'invalid';
  if (values.fiatCurrency.trim() === '') problems.fiatCurrency = 'required';
  else if (!/^[A-Z]{3}$/.test(values.fiatCurrency.trim())) problems.fiatCurrency = 'invalid';
  const positive = (field: 'price' | 'minAmount' | 'maxAmount') => {
    if (values[field].trim() === '') problems[field] = 'required';
    else {
      const value = exact(values[field]);
      if (value === null || value <= 0n) problems[field] = 'invalid';
    }
  };
  positive('price');
  positive('minAmount');
  positive('maxAmount');
  const min = exact(values.minAmount);
  const max = exact(values.maxAmount);
  if (!problems.minAmount && !problems.maxAmount && min !== null && max !== null && min > max) problems.minAmount = 'minTooHigh';
  if (values.totalAmount.trim() !== '') {
    const total = exact(values.totalAmount);
    if (total === null || total <= 0n) problems.totalAmount = 'invalid';
    else if (max !== null && total < max) problems.totalAmount = 'totalTooLow';
  }
  if (values.methods.length === 0) problems.methods = 'required';
  else if (values.side === 'sell' && !values.acceptsNonInstant && values.methods.some((method) => nonInstant.has(method.toLowerCase())))
    problems.methods = 'nonInstantConsent';
  if (values.terms.length > 4000) problems.terms = 'tooLong';
  return problems;
}

export function offerChanges(before: OfferFormValues, after: OfferFormValues): OfferFormField[] {
  const changed: OfferFormField[] = [];
  const same = (a: string, b: string) => {
    const x = exact(a);
    const y = exact(b);
    return x !== null && y !== null ? x === y : a.trim() === b.trim();
  };
  if (before.asset !== after.asset.trim().toUpperCase()) changed.push('asset');
  if (before.fiatCurrency !== after.fiatCurrency) changed.push('fiatCurrency');
  if (!same(before.price, after.price)) changed.push('price');
  if (!same(before.minAmount, after.minAmount)) changed.push('minAmount');
  if (!same(before.maxAmount, after.maxAmount)) changed.push('maxAmount');
  if (after.totalAmount.trim() !== '' && !same(before.totalAmount, after.totalAmount)) changed.push('totalAmount');
  if ([...before.methods].sort().join() !== [...after.methods].sort().join()) changed.push('methods');
  if (before.terms.trim() !== after.terms.trim()) changed.push('terms');
  return changed;
}
