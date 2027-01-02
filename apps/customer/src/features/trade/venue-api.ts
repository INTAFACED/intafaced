import { z } from 'zod';
import { authoredRefusal, type ApiClient, type ApiResult } from '../../shared/api';
import type { WalletRead, WalletReader } from './venue/wallet-reads';
import { SHARED_TRADE_READ, SHARED_TRADE_SHARE } from '@intafaced/contracts/trade-shared-trades-procedures';
import { ENTRY_EXITS_LIST } from '@intafaced/contracts/trade-entry-exits-procedures';
import { VENUE_ACTION_RELEASE } from '@intafaced/contracts/trade-venue-action-procedures';
import { VENUE_ORDER_LABELS_LIST } from '@intafaced/contracts/trade-venue-order-labels-procedures';
import {
  venueAgentsSchema,
  venueDeparturesSchema,
  venueDepositsSchema,
  venueOwnMovesSchema,
} from '@intafaced/contracts/protocol-venue-account';
import { isRecord } from '@intafaced/contracts/guards';
import { decimalSchema, formatAmount, parseAmount } from '../../shared/money';
import { keptHere } from '../../shared/kept-here';
import { notePractice } from '../../shared/practice';
import { NAME as AHEAD } from '../../shared/ahead';
import { readFast } from '../../shared/read-fast';
import { canWaitForPolls } from '../../shared/together';
import { ofStandingAccount } from '../../shared/account-stands';
import type { TypedDataDocument, WithdrawalRoute } from '../protocol/plain';
import {
  asOf,
  type AsOf,
  venueStatusSchema,
  type VenueStatus,
  type VenueTimeInForce,
  type VenueMarginMode,
  type VenueAccountMode,
  type VenuePositionMode,
  venueMarketSchema,
  venueMarketRulesSchema,
  venueMarketColumnsSchema,
  marketRows,
  venueMarketFiguresSchema,
  venueMarketFiguresReadSchema,
  venueMarketRulesVersion,
  joinVenueMarket,
  withMovedFigures,
  type VenueMarket,
  type VenueMarketFigures,
  type VenueMarketRules,
  venueFundingPaymentSchema,
  venueBestPricesReadSchema,
  venueBookReadSchema,
  venueTradesReadSchema,
  venueCandlesReadSchema,
  venueBalanceSchema,
  venueOrderSchema,
  venueOrderOverTimeSchema,
  venueHistoryPageSchema,
  type VenueHistoryQuery,
  venueFillSchema,
  venueArrivalSchema,
  venuePositionSchema,
  venueLendingSchema,
  venueLoanReadSchema,
  venueLeverageChangeSchema,
  venueIsolatedMarginSchema,
  venueAccountSummarySchema,
  venueAccountHistorySchema,
  type VenueHistoryRange,
  venueAccountModeSchema,
  venueVaultHoldingsSchema,
  venueLeverageSchema,
  venueOpeningRoomSchema,
  venueFeeTierSchema,
  venueReferralSchema,
  venuePreviewSchema,
  type VenueOutcome,
  type VenueWithdrawalAsset,
  type VenueSubAccountAsset,
  preparedAnswerSchema,
  type PreparedAnswer,
  submitAnswerSchema,
  protectionCreatedSchema,
  protectionAgentSchema,
  agentRevokeAnswerSchema,
  type ProtectionRequest,
  type SpotOrderKind,
  spotConditionalSchema,
  spotConditionalCreatedSchema,
  venueSubAccountSchema,
  protectionListSchema,
  breakevenAnswerSchema,
  triggerMoveAnswerSchema,
  type BreakevenRequest,
  type TriggerMoveRequest,
  spotConditionalListSchema,
  type VenueFill,
  type VenueOrder,
  type VenuePosition,
} from '@intafaced/contracts/trade-venue-door';
import { serviceWords, tellListed } from './venue/desk-name';
import { orderReviewOpened } from './venue/account-moves';

export * from '@intafaced/contracts/trade-venue-door';

export interface KeptSignature {
  digest: string;
  signature: string;
  signedBy: string;
}

export type PreparedStep =
  | { step: 'outcome'; outcome: Extract<VenueOutcome, { definite: true }> }
  | { step: 'unknown' }
  | { step: 'resend'; signature: KeptSignature }
  | { step: 'wait' }
  | { step: 'sign' };

export function preparedStep(
  answer: Pick<PreparedAnswer, 'signed' | 'reused' | 'lastOutcome'>,
  local: { kept: KeptSignature | undefined; refusedBeforeSend: boolean; promptedHere: boolean },
): PreparedStep {
  const last = answer.lastOutcome;
  if (answer.signed) {
    if (last?.definite) return { step: 'outcome', outcome: last };
    if (!last && local.kept && local.refusedBeforeSend) return { step: 'resend', signature: local.kept };
    return { step: 'unknown' };
  }
  if (answer.reused && !local.promptedHere) return { step: 'wait' };
  return { step: 'sign' };
}

export interface SpotConditionalRequest {
  owner: string;
  symbol: string;
  kind: SpotOrderKind;
  side: 'buy' | 'sell';
  quantity: string;
  triggerPrice?: string;
  limitPrice?: string;
  takeProfitPrice?: string;
  entryPrice?: string;
  entryTif?: 'GTC' | 'IOC';
  closePrice?: string;
  expireAt?: string;
  clientOrderId: string;
  signer?: { role: 'owner' | 'agent'; address: string };
}

export interface OrderIntent {
  kind: 'place_order';
  symbol: string;
  side: 'buy' | 'sell';
  type: 'limit' | 'market';
  amount: string;
  price: string;
  timeInForce: VenueTimeInForce;
  reduceOnly: boolean;
  label?: string | null;
  clientOrderKey: string;
  parentClientOrderKey?: string;
  trigger?: { price: string; source: 'mark'; role: 'stop_loss' | 'take_profit'; trail?: { by: 'price' | 'percent'; retracement: string } };
  /** Of an order that opens once a price is reached: our service sets these on what fills. */
  exitsOnFill?: readonly { role: 'stop_loss' | 'take_profit'; price: string; source: 'mark' }[];
  builderFee: null;
}
export type VenueIntent =
  | OrderIntent
  | { kind: 'place_orders'; actionKey: string; orders: OrderIntent[] }
  | { kind: 'cancel_order'; symbol: string; clientOrderKey: string }
  | { kind: 'amend_order'; symbol: string; venueClientOrderId: string; amount: string; price: string }
  | { kind: 'replace_order'; symbol: string; venueClientOrderId: string; order: OrderIntent }
  | { kind: 'cancel_orders'; orders: Array<{ symbol: string; venueClientOrderId: string }> }
  | { kind: 'schedule_cancel'; timeoutSec: number; time: null }
  | { kind: 'update_leverage'; symbol: string; leverageBps: number; marginMode: VenueMarginMode }
  | { kind: 'approve_builder_fee'; builder: string; maxFeeBps: string }
  | { kind: 'set_referrer'; code: string }
  | {
      kind: 'withdraw';
      asset: VenueWithdrawalAsset;
      amount: string;
      destination: string;
      withdrawalKey: string;
      route?: WithdrawalRoute;
    }
  | { kind: 'create_sub_account'; name: string; subAccountKey: string }
  | {
      kind: 'sub_account_transfer';
      subAccount: string;
      direction: 'into_sub_account' | 'out_of_sub_account';
      asset: VenueSubAccountAsset;
      amount: string;
      moveKey: string;
    }
  | {
      kind: 'market_margin_transfer';
      symbol: string;
      direction: 'into_market' | 'out_of_market';
      asset: string;
      amount: string;
      moveKey: string;
    }
  | { kind: 'update_isolated_margin'; symbol: string; direction: 'add' | 'remove'; amount: string; changeKey: string }
  | { kind: 'spot_perps_transfer'; direction: 'perps_to_spot' | 'spot_to_perps'; asset: string; amount: string; moveKey: string }
  | { kind: 'set_account_mode'; mode: VenueAccountMode; changeKey: string }
  | { kind: 'set_position_mode'; symbol: string; mode: VenuePositionMode; changeKey: string }
  | { kind: 'move_position'; subAccount: string; direction: 'into_sub_account' | 'out_of_sub_account'; symbol: string; moveKey: string }
  | { kind: 'vault_transfer'; vault: string; direction: 'deposit' | 'withdraw'; asset: string; amount: string; moveKey: string }
  | { kind: 'staking_transfer'; direction: 'to_staking' | 'to_spot'; asset: string; amount: string; moveKey: string }
  | { kind: 'borrow'; asset: string; amount: string; behind: { asset: string; amount: string }; moveKey: string; changes: number }
  | { kind: 'repay'; asset: string; amount: string; moveKey: string; changes: number }
  | { kind: 'staking_delegate'; validator: string; direction: 'delegate' | 'undelegate'; asset: string; amount: string; moveKey: string };

const part = (value: string) => value.toLowerCase().replace(/[^a-z0-9.-]/g, '-');

export function draftId(now: number = Date.now(), counter: number = 0): string {
  return `${now.toString(36)}${counter.toString(36)}`;
}

export const keys = {
  order: (owner: string, symbol: string, draft: string) => `order:${part(owner)}:${part(symbol)}:${draft}`,
  close: (owner: string, symbol: string, draft: string) => `close:${part(owner)}:${part(symbol)}:${draft}`,
  cancel: (clientOrderKey: string) => `cancel:${clientOrderKey}`,
  split: (owner: string, symbol: string, draft: string) => `order:${part(owner)}:${part(symbol)}:split:${draft}`,
  leverage: (owner: string, symbol: string, mode: VenueMarginMode, leverageBps: number, draft: string) =>
    `leverage:${part(owner)}:${part(symbol)}:${mode}:${leverageBps}:${draft}`,
  builderApproval: (owner: string, builder: string, maxFeeBps: string, venueId: string | undefined, draft: string) =>
    venueId
      ? `builder-approval:${part(owner)}:${part(venueId)}:${part(builder)}:${maxFeeBps}:${draft}`
      : `builder-approval:${part(owner)}:${part(builder)}:${maxFeeBps}:${draft}`,
  referrer: (owner: string, draft: string) => `referrer:${part(owner)}:${draft}`,
  withdraw: (owner: string, draft: string) => `withdraw:${part(owner)}:${draft}`,
  replacement: (owner: string, symbol: string, draft: string) => `order:${part(owner)}:${part(symbol)}:replace-${draft}`,
  cancelBatch: (owner: string, draft: string) => `cancel-batch:${part(owner)}:${draft}`,
  isolatedMargin: (owner: string, symbol: string, direction: 'add' | 'remove', draft: string) =>
    `margin:${part(owner)}:${part(symbol)}:${direction}:${draft}`,
  accountMode: (owner: string, mode: VenueAccountMode, draft: string) => `account-mode:${part(owner)}:${part(mode)}:${draft}`,
};

export function sumDecimals(values: readonly string[]): string {
  return formatAmount(values.reduce((total, v) => total + parseAmount(v), 0n));
}

export function onStep(value: string, step: string): boolean {
  try {
    const v = parseAmount(value);
    const s = parseAmount(step);
    return s > 0n && v > 0n && v % s === 0n;
  } catch {
    return false;
  }
}

/** External: The venue's payload leaves `EIP712Domain` implicit; a wallet request declares it, field for field in EIP-712 hash order. */
export function walletTypedData(typedData: PreparedAnswer['prepared']['typedData']): TypedDataDocument {
  const order = ['name', 'version', 'chainId', 'verifyingContract', 'salt'] as const;
  const kind: Record<(typeof order)[number], string> = {
    name: 'string',
    version: 'string',
    chainId: 'uint256',
    verifyingContract: 'address',
    salt: 'bytes32',
  };
  const domain = typedData.domain;
  const declared = order.filter((name) => domain[name] !== undefined).map((name) => ({ name, type: kind[name] }));
  return {
    types: { EIP712Domain: declared, ...typedData.types },
    primaryType: typedData.primaryType,
    domain: domain as TypedDataDocument['domain'],
    message: typedData.message,
  };
}

export interface AccountRecord {
  readonly fills: readonly VenueFill[];
  readonly positions: readonly VenuePosition[];
  readonly openOrders: readonly VenueOrder[];
}

const WALLET_READS_KEPT_MS = 300_000;
const WALLET_READS_RETRY_MS = 30_000;
/** On this device: the exchange last said that own accounts are read through our service. */
const THROUGH_US = 'venue-reads-through-us';
interface KeptReader {
  readonly at: number;
  ttl: number;
  /** Whether the exchange has said by now how it is read. */
  said: boolean;
  built: { readonly target: string; readonly reader: WalletReader } | null;
  reader: Promise<WalletReader | null>;
}
const walletReaders = new WeakMap<ApiClient, KeptReader>();
const ORDER_INTENTS: ReadonlySet<VenueIntent['kind']> = new Set([
  'place_order',
  'place_orders',
  'cancel_order',
  'cancel_orders',
  'schedule_cancel',
  'replace_order',
  'amend_order',
] as const);
const orderActions = new Set<string>();

const SHARED_STATUS_FRESH_MS = 15_000;
const sharedStatuses = new WeakMap<
  ApiClient,
  { inFlight: Promise<ApiResult<VenueStatus>> | null; status: VenueStatus | null; at: number }
>();

function noteVenueStatusFlight(api: ApiClient, flight: Promise<ApiResult<VenueStatus>>): void {
  const box = sharedStatuses.get(api) ?? { inFlight: null, status: null, at: 0 };
  box.inFlight = flight;
  sharedStatuses.set(api, box);
  void flight.then((result) => {
    if (box.inFlight === flight) box.inFlight = null;
    if (result.ok) {
      box.status = result.data;
      box.at = Date.now();
    }
  });
}

async function readSharedStatus(api: ApiClient): Promise<ApiResult<VenueStatus>> {
  const box = sharedStatuses.get(api);
  if (box?.inFlight) {
    const joined = await box.inFlight;
    if (joined.ok || joined.reason !== 'aborted') return joined;
  }
  const latest = sharedStatuses.get(api);
  if (latest?.status && Date.now() - latest.at < SHARED_STATUS_FRESH_MS) return { ok: true, data: latest.status };
  const fresh = api.rest('/venue/status', venueStatusSchema);
  noteVenueStatusFlight(api, fresh);
  return fresh;
}

function walletReaderOf(api: ApiClient): Promise<WalletReader | null> {
  const now = Date.now();
  const kept = walletReaders.get(api);
  if (kept && now - kept.at < kept.ttl) return kept.reader;
  const built = kept?.built ?? null;
  const entry: KeptReader = { at: now, ttl: WALLET_READS_KEPT_MS, said: false, built, reader: Promise.resolve(built?.reader ?? null) };
  const asked = notePractice(readSharedStatus(api)).then(async (status) => {
    if (!status.ok) {
      entry.ttl = WALLET_READS_RETRY_MS;
      return built?.reader ?? null;
    }
    entry.built = null;
    entry.said = true;
    const s = status.data;
    if (!s.enabled || !s.available) return null;
    noteThroughUs(!s.walletReads);
    if (!s.walletReads) return null;
    const target = { venueId: s.venue.id, baseUrl: s.walletReads.baseUrl, perpDexs: s.walletReads.perpDexs, live: true };
    if (built?.target === JSON.stringify(target)) {
      entry.built = built;
      return built.reader;
    }
    const code = await import('./venue/wallet-reads').catch(() => null);
    if (!code) {
      entry.ttl = WALLET_READS_RETRY_MS;
      return null;
    }
    const reader = code.walletReader(target, undefined, async (owner) => {
      const read = await api.call(VENUE_ORDER_LABELS_LIST, { owner }, { timeoutMs: 3_000 });
      if (!read.ok) return read;
      const labels = new Map(read.data.labels.map((l) => [l.venueClientOrderId.toLowerCase(), l.label] as const));
      const types = new Map((read.data.types ?? []).map((t) => [t.venueClientOrderId.toLowerCase(), t.type] as const));
      return { ok: true, data: { labels, types } };
    });
    entry.built = { target: JSON.stringify(target), reader };
    return reader;
  });
  if (built === null) entry.reader = asked;
  else void asked.then((reader) => (entry.reader = Promise.resolve(reader)));
  walletReaders.set(api, entry);
  return entry.reader;
}

function noteThroughUs(now: boolean): void {
  if (now === (keptHere.get(THROUGH_US) !== null)) return;
  if (now) keptHere.set(THROUGH_US, '1');
  else keptHere.drop(THROUGH_US);
}

/**
 * For the person's own account. Where this device last heard that our service reads it, nothing waits to hear that again:
 * it kept every balance, position and order from a page that opened for as long as the first answer took. Never for somebody else's address.
 */
function ownReaderOf(api: ApiClient): Promise<WalletReader | null> {
  const reader = walletReaderOf(api);
  return walletReaders.get(api)?.said || keptHere.get(THROUGH_US) === null ? reader : Promise.resolve(null);
}

function historyArgs(query: Record<string, string | undefined>): Record<string, string | undefined> {
  const { owner: _owner, subAccount: _subAccount, venueId: _venueId, ...filters } = query;
  return filters;
}

const HOUR_MS = 3_600_000;
/** `reportedAt`: the list holds every payment before it. It lies behind `asOf` at the first hour that still waits for its rate. */
const fundingPaymentsRead = asOf(z.array(venueFundingPaymentSchema)).extend({ reportedAt: z.string().nullish() });

export function isNotOffered(failure: { readonly code?: string } | null | undefined): boolean {
  return failure?.code === 'trade.venue.not_offered';
}

export function heldReadSeconds(answer: ApiResult<unknown>): number | null {
  if (answer.ok || answer.code !== 'trade.venue.venue_down') return null;
  const s = answer.retryAfterSeconds;
  return typeof s === 'number' && Number.isInteger(s) && s > 0 ? s : null;
}

const PREVIEW_HOLD_WAIT_MAX_MS = 300_000;

export type HoldWait = {
  readonly onWait?: (seconds: number | null) => void;
  readonly signal?: AbortSignal;
  readonly maxMs?: number;
};

function pauseUnlessStopped(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    }
    signal?.addEventListener('abort', done, { once: true });
  });
}

async function throughHeldReads<T>(call: () => Promise<ApiResult<T>>, wait: HoldWait = {}): Promise<ApiResult<T>> {
  let answer = await call();
  let waitedMs = 0;
  for (let seconds = heldReadSeconds(answer); seconds !== null; seconds = heldReadSeconds(answer)) {
    if (wait.signal?.aborted || waitedMs + seconds * 1000 > (wait.maxMs ?? PREVIEW_HOLD_WAIT_MAX_MS)) return answer;
    wait.onWait?.(seconds);
    await pauseUnlessStopped(seconds * 1000, wait.signal);
    if (wait.signal?.aborted) return answer;
    waitedMs += seconds * 1000;
    answer = await call();
  }
  wait.onWait?.(null);
  return answer;
}

type Refused = Extract<ApiResult<never>, { ok: false }>;
const named = <T>(answer: ApiResult<T>): ApiResult<T> =>
  answer.ok ? answer : { ...answer, message: serviceWords(answer.message, answer.code) };
/** The answer to a call that only checks an order or prepares what gets signed. When it is lost, there is no order to look for. */
const sentNothing = <T>(answer: ApiResult<T>): ApiResult<T> =>
  !answer.ok && answer.reason === 'uncertain' && answer.messageCopy !== undefined
    ? { ...answer, ...authoredRefusal(answer.reason, { key: 'checkUnanswered' }, answer.status) }
    : answer;
const refusedBy = new WeakMap<ApiClient, { readonly answers: Map<string, { answer: Refused; at: number }>; status: string | null }>();
const ASKED_AGAIN_AFTER_MS = 5 * 60_000;
/**
 * How long somebody's order may take to be made ready. Nothing is signed or sent in that step, and the same order asked for again is the same one, so a
 * slow line costs time there and never the order. Given up after 15 seconds like any other call, a close on such a line could never leave.
 */
const READY_MS = 30_000;
const VARIES_WITHIN_AN_OFFER: ReadonlySet<string> = new Set(['leverageBps', 'since']);

function refusedOf(api: ApiClient) {
  const kept = refusedBy.get(api) ?? { answers: new Map<string, { answer: Refused; at: number }>(), status: null };
  refusedBy.set(api, kept);
  return kept;
}

const rulesRowsSchema = z.array(venueMarketRulesSchema);
/** Rules that came back as unchanged are the very ones from before, and those were checked then. */
const checkedRules = new WeakMap<object, readonly VenueMarketRules[]>();
const venueMarketRulesReadSchema = asOf(
  z.unknown().transform((said, ctx): readonly VenueMarketRules[] => {
    const before = typeof said === 'object' && said !== null ? checkedRules.get(said) : undefined;
    if (before) return before;
    const columns = readFast(venueMarketColumnsSchema, said);
    const read = readFast(rulesRowsSchema, columns.success ? marketRows(columns.data) : null);
    if (!read.success) {
      ctx.addIssue({ code: 'custom', message: 'not the rules of a market' });
      return z.NEVER;
    }
    if (typeof said === 'object' && said !== null) checkedRules.set(said, read.data);
    return read.data;
  }),
).extend({ version: venueMarketRulesVersion });
const isAskedAhead = (venueId: string | undefined): boolean => {
  const ahead: unknown = Reflect.get(globalThis, AHEAD);
  return venueId === undefined && isRecord(ahead) && isRecord(ahead.of) && ahead.of['/api/v1/venue/markets'] !== undefined;
};
const checkedFigures = (said: unknown): VenueMarketFigures | null => {
  const read = readFast(venueMarketFiguresSchema, said);
  return read.success ? read.data : null;
};
/** The figures this page holds of each venue, so that only what moved after them is asked for. */
const heldFigures = new WeakMap<ApiClient, Map<string, { readonly version: string; readonly value: readonly VenueMarketFigures[] }>>();
const joinedBefore = new WeakMap<VenueMarketFigures, { readonly rules: VenueMarketRules; readonly market: VenueMarket }>();

/** Null where the two don't name the same markets in the same order. */
function joinMarkets(rules: readonly VenueMarketRules[], figures: readonly VenueMarketFigures[]): VenueMarket[] | null {
  if (rules.length !== figures.length) return null;
  const markets: VenueMarket[] = [];
  for (const [i, rule] of rules.entries()) {
    const moving = figures[i];
    if (!moving) return null;
    const before = joinedBefore.get(moving);
    const market = before?.rules === rule ? before.market : joinVenueMarket(rule, moving);
    if (!market) return null;
    if (market !== before?.market) joinedBefore.set(moving, { rules: rule, market });
    markets.push(market);
  }
  return markets;
}

/**
 * First reads leave in one question at the end of the turn they were asked in (`shared/together.ts`). The list goes in the one after it, its two
 * halves together, so that no price and nothing of the account waits until all the rules are read. This sets no timer.
 */
async function afterFirstReads(): Promise<void> {
  for (let turn = 0; turn < 3; turn += 1) await Promise.resolve();
}

const offerOf = (path: string, query: Record<string, string | undefined>): string =>
  JSON.stringify([path, Object.entries(query).filter(([name, value]) => value !== undefined && !VARIES_WITHIN_AN_OFFER.has(name))]);

export function venueApi(api: ApiClient) {
  const refused = refusedOf(api);
  const read = async <T>(
    path: string,
    schema: z.ZodType<T>,
    query: Record<string, string | undefined>,
    signal?: AbortSignal,
  ): Promise<ApiResult<T>> => {
    const offer = offerOf(path, query);
    const known = refused.answers.get(offer);
    if (known && Date.now() - known.at < ASKED_AGAIN_AFTER_MS) return known.answer;
    const ask = async () => named(await api.rest(`/venue${path}`, schema, { query, signal }));
    const answer = await (query.owner && !query.subAccount ? ofStandingAccount(query.owner, ask, signal) : ask());
    if (!answer.ok && isNotOffered(answer)) refused.answers.set(offer, { answer, at: Date.now() });
    return answer;
  };
  const status = async (signal?: AbortSignal): Promise<ApiResult<VenueStatus>> => {
    const flight = api.rest('/venue/status', venueStatusSchema, { signal });
    // Every read of the own account waits to hear how it is read: on a page that opens, this answer says it, and nobody asks a second time.
    noteVenueStatusFlight(api, flight);
    const answer = await notePractice(flight);
    if (!answer.ok) return answer;
    const says = JSON.stringify(answer.data);
    if (refused.status !== null && refused.status !== says) refused.answers.clear();
    refused.status = says;
    return answer;
  };
  const write = async <T>(path: string, schema: z.ZodType<T>, body: unknown, timeoutMs?: number): Promise<ApiResult<T>> =>
    named(await api.rest(`/venue${path}`, schema, { method: 'POST', body, ...(timeoutMs ? { timeoutMs } : {}) }));
  const check = async <T>(path: string, schema: z.ZodType<T>, body: unknown): Promise<ApiResult<T>> =>
    sentNothing(await write(path, schema, body));
  const ownRead = async <T>(
    which: WalletRead,
    path: string,
    schema: z.ZodType<T>,
    query: Record<string, string | undefined> & {
      owner: string;
      since?: string;
      clientOrderId?: string;
      range?: VenueHistoryRange;
      symbol?: string;
    },
    signal?: AbortSignal,
    readerOf: typeof walletReaderOf = ownReaderOf,
    fresh = false,
  ): Promise<ApiResult<T>> => {
    if (!query.subAccount) {
      const reader = await readerOf(api);
      if (signal?.aborted) return authoredRefusal('aborted', { key: 'beforeDispatch' });
      if (reader && (query.venueId === undefined || query.venueId === reader.venueId))
        return reader.read(
          which,
          query.owner,
          schema,
          which === 'orderByClientId'
            ? query.clientOrderId
            : which === 'orderHistory'
              ? historyArgs(query)
              : which === 'accountHistory'
                ? query.range
                : which === 'leverage' || which === 'isolatedMargin'
                  ? query.symbol
                  : query.since,
          fresh,
        );
    }
    return read(path, schema, fresh && which === 'leverage' ? { ...query, fresh: '1' } : query, signal);
  };
  /**
   * Another person's fills, positions and open orders, for a trade they shared. Where the browser reads the exchange itself,
   * it is the only one that asks: their address never goes to our server, and a reader that didn't load is a failure.
   */
  const recordOf = async (owner: string, since: string, fresh: boolean, signal?: AbortSignal): Promise<ApiResult<AccountRecord>> => {
    const reader = await walletReaderOf(api);
    if (!reader) {
      const now = await status(signal);
      if (!now.ok) return now;
      if (now.data.enabled && now.data.available && now.data.walletReads)
        return { ok: false, reason: 'unreachable', code: 'trade.venue.wallet_read_failed', message: '' };
    }
    if (signal?.aborted) return authoredRefusal('aborted', { key: 'beforeDispatch' });
    if (fresh) reader?.forgetOwnReads('order');
    const [fills, positions, openOrders] = await Promise.all([
      ownRead('fills', '/fills', asOf(z.array(venueFillSchema)), { owner, since }, signal, walletReaderOf),
      ownRead('positions', '/positions', asOf(z.array(venuePositionSchema)), { owner }, signal, walletReaderOf),
      ownRead('theirOpenOrders', '/orders/open', asOf(z.array(venueOrderSchema)), { owner }, signal, walletReaderOf),
    ]);
    if (!fills.ok) return fills;
    if (!positions.ok) return positions;
    if (!openOrders.ok) return openOrders;
    return { ok: true, data: { fills: fills.data.value, positions: positions.data.value, openOrders: openOrders.data.value } };
  };
  const markets = async (signal?: AbortSignal, venueId?: string): Promise<ApiResult<AsOf<VenueMarket[]>>> => {
    const whole = () => read('/markets', asOf(z.array(venueMarketSchema)), { venueId }, signal);
    const all = heldFigures.get(api) ?? new Map<string, { version: string; value: readonly VenueMarketFigures[] }>();
    heldFigures.set(api, all);
    const held = all.get(venueId ?? '');
    // The head script has asked for the whole list already, and nothing is downloaded twice: this page's first list is that one.
    if (!held && isAskedAhead(venueId)) return whole();
    if (!canWaitForPolls(signal)) await afterFirstReads();
    const [rules, figures] = await Promise.all([
      read('/market-rules', venueMarketRulesReadSchema, { venueId }, signal),
      read('/market-figures', venueMarketFiguresReadSchema, { venueId, since: held?.version }, signal),
    ]);
    for (const one of [rules, figures]) {
      if (one.ok) continue;
      // A service from before the two halves has only the whole list.
      return one.reason === 'not_mounted' ? whole() : one;
    }
    if (!rules.ok || !figures.ok) return whole();
    const moving = withMovedFigures(held, figures.data, checkedFigures);
    if (moving) all.set(venueId ?? '', { version: figures.data.version, value: moving });
    else all.delete(venueId ?? '');
    // Never two halves that don't belong together: when the rules changed between the two reads, or either doesn't follow on what this page
    // holds, this question is answered by the whole list.
    const joined = moving && rules.data.version === figures.data.rules ? joinMarkets(rules.data.value, moving) : null;
    if (!joined) return whole();
    const { venueId: of, account, asOf: at } = figures.data;
    return { ok: true, data: { venueId: of, ...(account === undefined ? {} : { account }), value: joined, asOf: at } };
  };
  return {
    status,
    recordOf,
    markets: async (signal?: AbortSignal, venueId?: string) => {
      const answer = await markets(signal, venueId);
      if (answer.ok) tellListed(answer.data.value);
      return answer;
    },
    bestPrices: (symbol: string, signal?: AbortSignal) => read('/best-prices', venueBestPricesReadSchema, { symbol }, signal),
    book: (symbol: string, depth: number, signal?: AbortSignal) =>
      read('/book', venueBookReadSchema, { symbol, depth: String(depth) }, signal),
    trades: (symbol: string, limit: number, signal?: AbortSignal) =>
      read('/trades', venueTradesReadSchema, { symbol, limit: String(limit) }, signal),
    candles: (symbol: string, interval: string, limit: number, signal?: AbortSignal, before?: string) =>
      read('/candles', venueCandlesReadSchema, { symbol, interval, limit: String(limit), before }, signal),
    balances: (owner: string, signal?: AbortSignal, subAccount?: string, venueId?: string) =>
      ownRead('balances', '/balances', asOf(z.array(venueBalanceSchema)), { owner, subAccount, venueId }, signal),
    agents: (owner: string, signal?: AbortSignal) => ownRead('agents', '/agents', venueAgentsSchema, { owner }, signal),
    departures: (owner: string, signal?: AbortSignal) => ownRead('departures', '/departures', venueDeparturesSchema, { owner }, signal),
    ownMoves: (owner: string, signal?: AbortSignal) => ownRead('ownMoves', '/own-moves', venueOwnMovesSchema, { owner }, signal),
    loan: (owner: string, signal?: AbortSignal) => ownRead('loan', '/loan', venueLoanReadSchema, { owner }, signal),
    lending: (owner: string, signal?: AbortSignal) => ownRead('lending', '/lending', asOf(venueLendingSchema), { owner }, signal),
    openOrders: (owner: string, signal?: AbortSignal) =>
      ownRead('openOrders', '/orders/open', asOf(z.array(venueOrderSchema)), { owner }, signal),
    ordersOverTime: (owner: string, signal?: AbortSignal) =>
      ownRead('ordersOverTime', '/orders/over-time', asOf(z.array(venueOrderOverTimeSchema)), { owner }, signal),
    orderHistory: (owner: string, query: VenueHistoryQuery, signal?: AbortSignal) =>
      ownRead('orderHistory', '/orders/history', venueHistoryPageSchema, { ...query, owner }, signal),
    orderByClientId: (owner: string, clientOrderId: string, signal?: AbortSignal) =>
      ownRead('orderByClientId', '/orders/by-client-id', asOf(venueOrderSchema.nullable()), { owner, clientOrderId }, signal),
    fills: (
      owner: string,
      since: string,
      signal?: AbortSignal,
      at: {
        venueId?: string;
        subAccount?: string;
        /** Each with what its order was: a stop, a target or the person's own. */ origins?: 'true';
      } = {},
    ) => ownRead('fills', '/fills', asOf(z.array(venueFillSchema)), { owner, since, ...at }, signal),
    arrivals: (owner: string, signal?: AbortSignal, at: { venueId?: string; subAccount?: string } = {}) =>
      ownRead('arrivals', '/arrivals', asOf(z.array(venueArrivalSchema)), { owner, ...at }, signal),
    /** For a screen. What sends money asks our service (`createVenueAccountApi`). */
    deposits: (owner: string, signal?: AbortSignal) => ownRead('deposits', '/deposits', venueDepositsSchema, { owner }, signal),
    positions: (owner: string, signal?: AbortSignal, at: { venueId?: string; subAccount?: string } = {}) =>
      ownRead('positions', '/positions', asOf(z.array(venuePositionSchema)), { owner, ...at }, signal),
    subAccounts: (owner: string, signal?: AbortSignal, venueId?: string) =>
      read('/sub-accounts', asOf(z.array(venueSubAccountSchema)), { owner, venueId }, signal),
    leverageChange: (
      owner: string,
      q: { symbol: string; leverageBps: number; marginMode: VenueMarginMode; venueId?: string },
      signal?: AbortSignal,
    ) =>
      read(
        '/leverage-change',
        asOf(venueLeverageChangeSchema),
        { owner, symbol: q.symbol, leverageBps: String(q.leverageBps), marginMode: q.marginMode, venueId: q.venueId },
        signal,
      ),
    isolatedMargin: (owner: string, q: { symbol: string; venueId?: string }, signal?: AbortSignal) =>
      ownRead(
        'isolatedMargin',
        '/isolated-margin',
        asOf(venueIsolatedMarginSchema),
        { owner, symbol: q.symbol, venueId: q.venueId },
        signal,
      ),
    accountSummary: (owner: string, signal?: AbortSignal, venueId?: string) =>
      ownRead('accountSummary', '/account-summary', asOf(venueAccountSummarySchema), { owner, venueId }, signal),
    accountHistory: (owner: string, range: VenueHistoryRange, signal?: AbortSignal, venueId?: string) =>
      ownRead('accountHistory', '/account-history', asOf(venueAccountHistorySchema), { owner, range, venueId }, signal),
    accountMode: (owner: string, signal?: AbortSignal, venueId?: string) =>
      ownRead('accountMode', '/account-mode', asOf(venueAccountModeSchema), { owner, venueId }, signal),
    vaultHoldings: (owner: string, signal?: AbortSignal, venueId?: string) =>
      read('/vault-holdings', asOf(venueVaultHoldingsSchema), { owner, venueId }, signal),
    /** `pendingFrom`: the first full hour that was taken off the account while its rate, and so its amount, isn't published yet. */
    fundingPayments: async (
      owner: string,
      since: string,
      signal?: AbortSignal,
      venueId?: string,
    ): Promise<ApiResult<z.infer<typeof fundingPaymentsRead> & { pendingFrom?: string }>> => {
      const read = await ownRead('fundingPayments', '/funding-payments', fundingPaymentsRead, { owner, since, venueId }, signal);
      if (!read.ok) return read;
      // the time of the read itself changes with each one, and an answer that says the same has to stay the same
      const { reportedAt, ...data } = read.data;
      const from = reportedAt ? Date.parse(reportedAt) : NaN;
      const isOwed = from % HOUR_MS === 0 && from < Date.parse(data.asOf);
      return { ...read, data: reportedAt && isOwed ? { ...data, pendingFrom: reportedAt } : data };
    },
    leverage: (owner: string, symbol: string, signal?: AbortSignal, venueId?: string, fresh = false) =>
      ownRead('leverage', '/leverage', asOf(venueLeverageSchema.nullable()), { owner, symbol, venueId }, signal, ownReaderOf, fresh),
    /** Null where the browser doesn't read the exchange itself: nobody else has this figure newer than half an hour. */
    openingRoom: async (owner: string, symbol: string, signal?: AbortSignal) => {
      const reader = await walletReaderOf(api);
      if (signal?.aborted) return authoredRefusal('aborted', { key: 'beforeDispatch' });
      return reader ? reader.read('openingRoom', owner, asOf(venueOpeningRoomSchema.nullable()), symbol) : null;
    },
    builderFeeApproval: (owner: string, signal?: AbortSignal, venueId?: string) =>
      read('/builder-fee-approval', asOf(decimalSchema), { owner, venueId }, signal),
    referral: (owner: string, signal?: AbortSignal) => ownRead('referral', '/referral', asOf(venueReferralSchema), { owner }, signal),
    feeTier: (owner: string, signal?: AbortSignal, venueId?: string) =>
      ownRead('feeTier', '/fee-tier', venueFeeTierSchema, { owner, venueId }, signal),
    ordersByClientIdOn: (venueId: string, owner: string, clientOrderId: string, signal?: AbortSignal) =>
      ownRead('orderByClientId', '/orders/by-client-id', asOf(venueOrderSchema.nullable()), { owner, clientOrderId, venueId }, signal),
    preview: (owner: string, intent: OrderIntent, wait?: HoldWait) => {
      orderReviewOpened(owner);
      return throughHeldReads(() => check('/preview', asOf(venuePreviewSchema), { owner, intent }), wait);
    },
    prepare: (input: {
      owner: string;
      subAccount?: string | null;
      intent: VenueIntent;
      actionKey?: string;
      stepUpApprovalId?: string | null;
      venueId?: string;
      signer?: { role: 'owner' | 'agent'; address: string };
      retryRefused?: boolean;
      removesStop?: boolean;
      replacedBy?: string;
      instant?: boolean;
      instantMaxQuote?: string;
      reviewedAt?: string;
    }) =>
      throughHeldReads(() =>
        write(
          '/prepare',
          preparedAnswerSchema,
          {
            ...(input.venueId ? { venueId: input.venueId } : {}),
            ...(input.subAccount ? { subAccount: input.subAccount } : {}),
            owner: input.owner,
            signer: input.signer ?? { role: 'owner', address: input.owner },
            intent: input.intent,
            actionKey: input.actionKey ?? null,
            stepUpApprovalId: input.stepUpApprovalId ?? null,
            ...(input.retryRefused ? { retryRefused: true } : {}),
            ...(input.removesStop ? { removesStop: true } : {}),
            ...(input.replacedBy ? { replacedBy: input.replacedBy } : {}),
            ...(input.instant ? { instant: true } : {}),
            ...(input.instantMaxQuote ? { instantMaxQuote: input.instantMaxQuote } : {}),
            ...(input.reviewedAt ? { reviewedAt: input.reviewedAt } : {}),
          },
          READY_MS,
        ),
      ).then((answer) => {
        if (answer.ok && ORDER_INTENTS.has(input.intent.kind)) orderActions.add(answer.data.actionKey);
        return answer;
      }),
    submit: async (actionKey: string, signature: { digest: string; signature: string; signedBy: string }) => {
      const answer = await write('/submit', submitAnswerSchema, { actionKey, signature });
      const kind = orderActions.delete(actionKey) ? 'order' : undefined;
      const kept = walletReaders.get(api);
      if (kept?.built) kept.built.reader.forgetOwnReads(kind);
      else if (kept) void kept.reader.then((reader) => reader?.forgetOwnReads(kind));
      return answer;
    },
    /** Gives back the market of an action that was made ready and never sent. It goes on when the page closes. */
    release: (actionKey: string) => api.call(VENUE_ACTION_RELEASE, { actionKey }, { keepalive: true }),
    /** `engine`: only what our server holds, which costs the exchange nothing. Without it also every stop that was sent there. */
    protections: (owner: string, signal?: AbortSignal, restsOn?: 'engine') =>
      read('/protections', protectionListSchema, { owner, restsOn }, signal),
    entryExits: (owner: string, signal?: AbortSignal) => api.call(ENTRY_EXITS_LIST, { owner }, { signal }),
    shareTrade: (own: z.input<(typeof SHARED_TRADE_SHARE)['input']>, signal?: AbortSignal) => api.call(SHARED_TRADE_SHARE, own, { signal }),
    sharedTrade: (code: string, signal?: AbortSignal) => api.call(SHARED_TRADE_READ, { code }, { signal }),
    createProtection: (input: ProtectionRequest, wait?: HoldWait) =>
      throughHeldReads(() => write('/protections', protectionCreatedSchema, input), wait),
    protectionAgent: (owner: string, signal?: AbortSignal) => read('/protection-agent', protectionAgentSchema, { owner }, signal),
    prepareProtectionAgent: (owner: string) => write('/protection-agent/prepare', preparedAnswerSchema, { owner }),
    revokeProtectionAgent: (owner: string) => write('/protection-agent/revoke', agentRevokeAnswerSchema, { owner }),
    breakeven: (input: BreakevenRequest) => check('/protections/breakeven', breakevenAnswerSchema, input),
    moveTrigger: (input: TriggerMoveRequest) => check('/protections/move', triggerMoveAnswerSchema, input),
    spotOrders: (owner: string, signal?: AbortSignal) => read('/spot-orders', spotConditionalListSchema, { owner }, signal),
    createSpotOrder: (input: SpotConditionalRequest) => write('/spot-orders', spotConditionalCreatedSchema, input),
    modifySpotOrder: (id: string, body: { triggerPrice: string; limitPrice?: string }) =>
      api.rest(`/venue/spot-orders/${encodeURIComponent(id)}`, spotConditionalSchema, { method: 'PATCH', body }),
    cancelSpotOrder: (id: string) => api.rest(`/venue/spot-orders/${encodeURIComponent(id)}`, spotConditionalSchema, { method: 'DELETE' }),
    spotAgent: (owner: string, signal?: AbortSignal) => read('/spot-agent', protectionAgentSchema, { owner }, signal),
  };
}
export type VenueApi = ReturnType<typeof venueApi>;
