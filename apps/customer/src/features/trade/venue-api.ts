import { z } from 'zod';
import { authoredRefusal, type ApiClient, type ApiResult } from '../../shared/api';
import type { WalletRead, WalletReader } from './venue/wallet-reads';
import { SHARED_TRADE_READ, SHARED_TRADE_SHARE } from '@intafaced/contracts/trade-shared-trades-procedures';
import { ENTRY_EXITS_LIST } from '@intafaced/contracts/trade-entry-exits-procedures';
import { VENUE_ACTION_RELEASE } from '@intafaced/contracts/trade-venue-action-procedures';
import { VENUE_ORDER_LABELS_LIST } from '@intafaced/contracts/trade-venue-order-labels-procedures';
import { venueAgentsSchema, venueDeparturesSchema, venueOwnMovesSchema } from '@intafaced/contracts/protocol-venue-account';
import { decimalSchema, formatAmount, parseAmount } from '../../shared/money';
import { keptHere } from '../../shared/kept-here';
import { notePractice } from '../../shared/practice';
import { ofStandingAccount } from '../../shared/account-stands';
import { fundingSchema } from '@intafaced/contracts/customer-screens-charts-studies-data';
import type { TypedDataDocument, WithdrawalRoute } from '../protocol/plain';
import {
  type MaybeKnown,
  asOf,
  venueStatusSchema,
  type VenueStatus,
  type VenueTimeInForce,
  type VenueMarginMode,
  type VenueAccountMode,
  type VenuePositionMode,
  venueMarketSchema,
  venueMarketMarginSchema,
  venueScheduledCancelSchema,
  venueStatementJobSchema,
  venueFundingPaymentSchema,
  venueSettlementSchema,
  venueBestPricesReadSchema,
  venueBookReadSchema,
  venueTradesReadSchema,
  venueCandlesReadSchema,
  venueBalanceSchema,
  venueOrderSchema,
  venueHistoryPageSchema,
  type VenueHistoryQuery,
  venueOrderRecordSchema,
  venueOrderPageSchema,
  venueFillSchema,
  venueArrivalSchema,
  venuePositionSchema,
  venueLeverageChangeSchema,
  venueIsolatedMarginSchema,
  venueAccountSummarySchema,
  venueRiskLimitsSchema,
  venueAccountHistorySchema,
  type VenueHistoryRange,
  venueAccountModeSchema,
  venuePositionModeSchema,
  venueVaultSchema,
  venueVaultHoldingsSchema,
  venueStakingSchema,
  venueStakingAccountSchema,
  venueLiquidationSchema,
  venueLiquidationStatusSchema,
  venueInsuranceFundSchema,
  venueAdlDisclosureSchema,
  venueDeleverageSchema,
  venueLiquidationAlertSchema,
  venueWithdrawalSchema,
  venueLeverageSchema,
  venueOpeningRoomSchema,
  venuePublicFeesSchema,
  venueFeeTierSchema,
  venuePreviewSchema,
  marketVenuesSchema,
  routePreviewSchema,
  type VenueOutcome,
  type VenueWithdrawalAsset,
  type VenueSubAccountAsset,
  preparedAnswerSchema,
  type PreparedAnswer,
  submitAnswerSchema,
  protectionViewSchema,
  protectionCreatedSchema,
  protectionAgentSchema,
  agentRevokeAnswerSchema,
  type ProtectionRequest,
  type SpotOrderKind,
  spotConditionalSchema,
  spotConditionalCreatedSchema,
  venueGatedContractSchema,
  venueEligibleSchema,
  venueBuilderFeeRowSchema,
  agentAccountsReadSchema,
  venueSubAccountSchema,
  venueStatementFileSchema,
  protectionListSchema,
  breakevenAnswerSchema,
  triggerMoveAnswerSchema,
  type BreakevenRequest,
  type TriggerMoveRequest,
  spotConditionalListSchema,
  spotFeeReviewSchema,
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
  trigger?: { price: string; source: 'mark'; role: 'stop_loss' | 'take_profit' };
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
  | { kind: 'staking_delegate'; validator: string; direction: 'delegate' | 'undelegate'; asset: string; amount: string; moveKey: string };

const part = (value: string) => value.toLowerCase().replace(/[^a-z0-9.-]/g, '-');

export function draftId(now: number = Date.now(), counter: number = 0): string {
  return `${now.toString(36)}${counter.toString(36)}`;
}

export const keys = {
  order: (owner: string, symbol: string, draft: string) => `order:${part(owner)}:${part(symbol)}:${draft}`,
  close: (owner: string, symbol: string, draft: string) => `close:${part(owner)}:${part(symbol)}:${draft}`,
  cancel: (clientOrderKey: string) => `cancel:${clientOrderKey}`,
  reverse: (owner: string, draft: string) => `order:${part(owner)}:reverse:${draft}`,
  split: (owner: string, symbol: string, draft: string) => `order:${part(owner)}:${part(symbol)}:split:${draft}`,
  ladder: (owner: string, symbol: string, draft: string) => `order:${part(owner)}:${part(symbol)}:ladder:${draft}`,
  ownSubAccount: (owner: string, name: string) => `own:sub-account:${part(owner)}:${part(name.trim())}`,
  ownMove: (owner: string, draft: string) => `own:move:${part(owner)}:${draft}`,
  leverage: (owner: string, symbol: string, mode: VenueMarginMode, leverageBps: number, draft: string) =>
    `leverage:${part(owner)}:${part(symbol)}:${mode}:${leverageBps}:${draft}`,
  builderApproval: (owner: string, builder: string, maxFeeBps: string, venueId: string | undefined, draft: string) =>
    venueId
      ? `builder-approval:${part(owner)}:${part(venueId)}:${part(builder)}:${maxFeeBps}:${draft}`
      : `builder-approval:${part(owner)}:${part(builder)}:${maxFeeBps}:${draft}`,
  withdraw: (owner: string, draft: string) => `withdraw:${part(owner)}:${draft}`,
  amend: (owner: string, venueClientOrderId: string, amount: string) =>
    `amend:${part(owner)}:${part(venueClientOrderId)}:${canonicalDecimal(amount)}`,
  replace: (owner: string, draft: string) => `replace:${part(owner)}:${draft}`,
  replacement: (owner: string, symbol: string, draft: string) => `order:${part(owner)}:${part(symbol)}:replace-${draft}`,
  cancelBatch: (owner: string, draft: string) => `cancel-batch:${part(owner)}:${draft}`,
  scheduleCancel: (owner: string, draft: string) => `schedule-cancel:${part(owner)}:${draft}`,
  isolatedMargin: (owner: string, symbol: string, direction: 'add' | 'remove', draft: string) =>
    `margin:${part(owner)}:${part(symbol)}:${direction}:${draft}`,
  marketMargin: (owner: string, symbol: string, direction: 'into_market' | 'out_of_market', draft: string) =>
    `market-margin:${part(owner)}:${part(symbol)}:${direction === 'into_market' ? 'in' : 'out'}:${draft}`,
  spotPerpsMove: (owner: string, direction: 'perps_to_spot' | 'spot_to_perps', draft: string) =>
    `class-move:${part(owner)}:${direction === 'perps_to_spot' ? 'to-spot' : 'to-perps'}:${draft}`,
  accountMode: (owner: string, mode: VenueAccountMode, draft: string) => `account-mode:${part(owner)}:${part(mode)}:${draft}`,
  positionMode: (owner: string, symbol: string, mode: VenuePositionMode, draft: string) =>
    `position-mode:${part(owner)}:${part(symbol)}:${mode === 'hedge' ? 'hedge' : 'one-way'}:${draft}`,
  positionMove: (owner: string, draft: string) => `position-move:${part(owner)}:${draft}`,
  delegation: (owner: string, validator: string, direction: 'delegate' | 'undelegate', draft: string) =>
    `delegation:${part(owner)}:${part(validator)}:${direction}:${draft}`,
};

export function canonicalDecimal(value: string): string {
  return formatAmount(parseAmount(value.trim()));
}

export function sumKnown(values: ReadonlyArray<MaybeKnown<string>>): string | null {
  let total = 0n;
  for (const v of values) {
    if (!v.known) return null;
    total += parseAmount(v.value);
  }
  return formatAmount(total);
}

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

export function partOf(size: string, percent: number, lot: string): string {
  const s = parseAmount(size);
  const l = parseAmount(lot);
  const raw = (s * BigInt(percent)) / 100n;
  return formatAmount(l > 0n ? (raw / l) * l : raw);
}

export const leverageBpsOf = (times: number) => Math.round(times * 10_000);
export const leverageTimes = (bps: number) => bps / 10_000;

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

export function noteVenueStatusFlight(api: ApiClient, flight: Promise<ApiResult<VenueStatus>>): void {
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
      const read = await api.call(VENUE_ORDER_LABELS_LIST, { owner });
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

export function isNotOffered(failure: { readonly code?: string } | null | undefined): boolean {
  return failure?.code === 'trade.venue.not_offered';
}

export function heldReadSeconds(answer: ApiResult<unknown>): number | null {
  if (answer.ok || answer.code !== 'trade.venue.venue_down') return null;
  const s = answer.retryAfterSeconds;
  return typeof s === 'number' && Number.isInteger(s) && s > 0 ? s : null;
}

export const PREVIEW_HOLD_WAIT_MAX_MS = 300_000;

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

export async function throughHeldReads<T>(call: () => Promise<ApiResult<T>>, wait: HoldWait = {}): Promise<ApiResult<T>> {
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
export const sentNothing = <T>(answer: ApiResult<T>): ApiResult<T> =>
  !answer.ok && answer.reason === 'uncertain' && answer.messageCopy !== undefined
    ? { ...answer, ...authoredRefusal(answer.reason, { key: 'checkUnanswered' }, answer.status) }
    : answer;
const refusedBy = new WeakMap<ApiClient, { readonly answers: Map<string, { answer: Refused; at: number }>; status: string | null }>();
const ASKED_AGAIN_AFTER_MS = 5 * 60_000;
const VARIES_WITHIN_AN_OFFER: ReadonlySet<string> = new Set(['leverageBps', 'since']);

function refusedOf(api: ApiClient) {
  const kept = refusedBy.get(api) ?? { answers: new Map<string, { answer: Refused; at: number }>(), status: null };
  refusedBy.set(api, kept);
  return kept;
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
    const answer = await notePractice(api.rest('/venue/status', venueStatusSchema, { signal }));
    if (!answer.ok) return answer;
    const says = JSON.stringify(answer.data);
    if (refused.status !== null && refused.status !== says) refused.answers.clear();
    refused.status = says;
    return answer;
  };
  const write = async <T>(path: string, schema: z.ZodType<T>, body: unknown): Promise<ApiResult<T>> =>
    named(await api.rest(`/venue${path}`, schema, { method: 'POST', body }));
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
        );
    }
    return read(path, schema, query, signal);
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
  return {
    status,
    recordOf,
    markets: async (signal?: AbortSignal, venueId?: string) => {
      const answer = await read('/markets', asOf(z.array(venueMarketSchema)), { venueId }, signal);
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
    gatedList: (signal?: AbortSignal) => read('/gated-list', asOf(z.array(venueGatedContractSchema)), {}, signal),
    balances: (owner: string, signal?: AbortSignal, subAccount?: string, venueId?: string) =>
      ownRead('balances', '/balances', asOf(z.array(venueBalanceSchema)), { owner, subAccount, venueId }, signal),
    agents: (owner: string, signal?: AbortSignal) => ownRead('agents', '/agents', venueAgentsSchema, { owner }, signal),
    departures: (owner: string, signal?: AbortSignal) => ownRead('departures', '/departures', venueDeparturesSchema, { owner }, signal),
    ownMoves: (owner: string, signal?: AbortSignal) => ownRead('ownMoves', '/own-moves', venueOwnMovesSchema, { owner }, signal),
    openOrders: (owner: string, signal?: AbortSignal) =>
      ownRead('openOrders', '/orders/open', asOf(z.array(venueOrderSchema)), { owner }, signal),
    keptOrders: (owner: string, cursor?: string, signal?: AbortSignal) => read('/orders', venueOrderPageSchema, { owner, cursor }, signal),
    agentAccounts: (signal?: AbortSignal) => read('/agent-accounts', agentAccountsReadSchema, {}, signal),
    orderHistory: (owner: string, query: VenueHistoryQuery, signal?: AbortSignal) =>
      ownRead('orderHistory', '/orders/history', venueHistoryPageSchema, { ...query, owner }, signal),
    orderRecord: (owner: string, clientOrderId: string, signal?: AbortSignal) =>
      read('/orders/record', venueOrderRecordSchema, { owner, clientOrderId }, signal),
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
      read('/arrivals', asOf(z.array(venueArrivalSchema)), { owner, ...at }, signal),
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
    positionMode: (owner: string, q: { symbol: string; venueId: string }, signal?: AbortSignal) =>
      read('/position-mode', asOf(venuePositionModeSchema), { owner, symbol: q.symbol, venueId: q.venueId }, signal),
    liquidation: (owner: string, q: { symbol: string; venueId?: string }, signal?: AbortSignal) =>
      read('/liquidation', asOf(venueLiquidationStatusSchema), { owner, symbol: q.symbol, venueId: q.venueId }, signal),
    liquidations: (owner: string, signal?: AbortSignal, venueId?: string) =>
      read('/liquidations', asOf(z.array(venueLiquidationSchema)), { owner, venueId }, signal),
    deleverages: (owner: string, signal?: AbortSignal, venueId?: string) =>
      read('/deleverages', asOf(z.array(venueDeleverageSchema)), { owner, venueId }, signal),
    insuranceFund: (signal?: AbortSignal, venueId?: string) => read('/insurance-fund', venueInsuranceFundSchema, { venueId }, signal),
    vaults: (signal?: AbortSignal, venueId?: string) => read('/vaults', asOf(z.array(venueVaultSchema)), { venueId }, signal),
    vaultHoldings: (owner: string, signal?: AbortSignal, venueId?: string) =>
      read('/vault-holdings', asOf(venueVaultHoldingsSchema), { owner, venueId }, signal),
    staking: (signal?: AbortSignal, venueId?: string) => read('/staking', asOf(venueStakingSchema), { venueId }, signal),
    stakingAccount: (owner: string, signal?: AbortSignal, venueId?: string) =>
      read('/staking-account', asOf(venueStakingAccountSchema), { owner, venueId }, signal),
    liquidationAlerts: (q: { symbol?: string; limit?: number; venueId?: string }, signal?: AbortSignal) =>
      read(
        '/liquidation-alerts',
        asOf(z.array(venueLiquidationAlertSchema)),
        { symbol: q.symbol, limit: q.limit === undefined ? undefined : String(q.limit), venueId: q.venueId },
        signal,
      ),
    adlDisclosure: (signal?: AbortSignal, venueId?: string) => read('/adl-disclosure', venueAdlDisclosureSchema, { venueId }, signal),
    acknowledgeAdl: (version: string, venueId?: string) =>
      write('/adl-disclosure/ack', venueAdlDisclosureSchema, { version, ...(venueId ? { venueId } : {}) }),
    marketMargin: (owner: string, symbol: string, signal?: AbortSignal) =>
      read('/market-margin', asOf(venueMarketMarginSchema), { owner, symbol }, signal),
    settlements: (owner: string, since: string, signal?: AbortSignal) =>
      read('/settlements', asOf(z.array(venueSettlementSchema)), { owner, since }, signal),
    fundingHistory: (base: string, since: string, signal?: AbortSignal) => read('/funding-history', fundingSchema, { base, since }, signal),
    fundingPayments: (owner: string, since: string, signal?: AbortSignal, venueId?: string) =>
      ownRead('fundingPayments', '/funding-payments', asOf(z.array(venueFundingPaymentSchema)), { owner, since, venueId }, signal),
    builderFees: (owner: string, since: string, signal?: AbortSignal, venueId?: string) =>
      read('/builder-fees', asOf(z.array(venueBuilderFeeRowSchema)), { owner, since, venueId }, signal),
    eligibleInstruments: (signal?: AbortSignal, venueId?: string) =>
      read('/eligible-instruments', asOf(venueEligibleSchema), { venueId }, signal),
    scheduledCancel: (owner: string, signal?: AbortSignal) =>
      read('/scheduled-cancel', asOf(venueScheduledCancelSchema), { owner }, signal),
    statement: (input: { owner: string; from: string; to: string; requestKey: string }) =>
      write('/statements', venueStatementJobSchema, input),
    statementFile: (id: string) => api.rest(`/venue/statements/${encodeURIComponent(id)}/file`, venueStatementFileSchema, {}),
    leverage: (owner: string, symbol: string, signal?: AbortSignal, venueId?: string) =>
      ownRead('leverage', '/leverage', asOf(venueLeverageSchema.nullable()), { owner, symbol, venueId }, signal),
    /** Null where the browser doesn't read the exchange itself: nobody else has this figure newer than half an hour. */
    openingRoom: async (owner: string, symbol: string, signal?: AbortSignal) => {
      const reader = await walletReaderOf(api);
      if (signal?.aborted) return authoredRefusal('aborted', { key: 'beforeDispatch' });
      return reader ? reader.read('openingRoom', owner, asOf(venueOpeningRoomSchema.nullable()), symbol) : null;
    },
    builderFeeApproval: (owner: string, signal?: AbortSignal, venueId?: string) =>
      read('/builder-fee-approval', asOf(decimalSchema), { owner, venueId }, signal),
    riskLimits: (symbol: string, signal?: AbortSignal) => read('/risk-limits', venueRiskLimitsSchema, { symbol }, signal),
    publicFees: (signal?: AbortSignal, venueId?: string) => read('/fees', venuePublicFeesSchema, { venueId }, signal),
    feeTier: (owner: string, signal?: AbortSignal, venueId?: string) =>
      ownRead('feeTier', '/fee-tier', venueFeeTierSchema, { owner, venueId }, signal),
    marketVenues: (symbol: string, owner: string, side: 'buy' | 'sell', signal?: AbortSignal) =>
      api.rest(`/venue/markets/${encodeURIComponent(symbol)}/venues`, marketVenuesSchema, { query: { owner, side }, signal }),
    routePreview: (owner: string, intent: OrderIntent) => {
      orderReviewOpened(owner);
      return check('/route-preview', routePreviewSchema, { owner, intent });
    },
    ordersByClientIdOn: (venueId: string, owner: string, clientOrderId: string, signal?: AbortSignal) =>
      ownRead('orderByClientId', '/orders/by-client-id', asOf(venueOrderSchema.nullable()), { owner, clientOrderId, venueId }, signal),
    withdrawal: (owner: string, nonce: string, signal?: AbortSignal) =>
      api.rest(`/venue/withdrawals/${encodeURIComponent(nonce)}`, asOf(venueWithdrawalSchema.nullable()), { query: { owner }, signal }),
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
        write('/prepare', preparedAnswerSchema, {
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
        }),
      ).then((answer) => {
        if (answer.ok && ORDER_INTENTS.has(input.intent.kind)) orderActions.add(answer.data.actionKey);
        return answer;
      }),
    submit: async (actionKey: string, signature: { digest: string; signature: string; signedBy: string }) => {
      const answer = await write('/submit', submitAnswerSchema, { actionKey, signature });
      (await walletReaderOf(api))?.forgetOwnReads(orderActions.delete(actionKey) ? 'order' : undefined);
      return answer;
    },
    /** Gives back the market of an action that was made ready and never sent. It goes on when the page closes. */
    release: (actionKey: string) => api.call(VENUE_ACTION_RELEASE, { actionKey }, { keepalive: true }),
    protections: (owner: string, signal?: AbortSignal) => read('/protections', protectionListSchema, { owner }, signal),
    entryExits: (owner: string, signal?: AbortSignal) => api.call(ENTRY_EXITS_LIST, { owner }, { signal }),
    shareTrade: (own: z.input<(typeof SHARED_TRADE_SHARE)['input']>, signal?: AbortSignal) => api.call(SHARED_TRADE_SHARE, own, { signal }),
    sharedTrade: (code: string, signal?: AbortSignal) => api.call(SHARED_TRADE_READ, { code }, { signal }),
    createProtection: (input: ProtectionRequest, wait?: HoldWait) =>
      throughHeldReads(() => write('/protections', protectionCreatedSchema, input), wait),
    cancelProtection: (id: string) => api.rest(`/venue/protections/${encodeURIComponent(id)}`, protectionViewSchema, { method: 'DELETE' }),
    protectionAgent: (owner: string, signal?: AbortSignal) => read('/protection-agent', protectionAgentSchema, { owner }, signal),
    prepareProtectionAgent: (owner: string) => write('/protection-agent/prepare', preparedAnswerSchema, { owner }),
    revokeProtectionAgent: (owner: string) => write('/protection-agent/revoke', agentRevokeAnswerSchema, { owner }),
    breakeven: (input: BreakevenRequest) => check('/protections/breakeven', breakevenAnswerSchema, input),
    moveTrigger: (input: TriggerMoveRequest) => check('/protections/move', triggerMoveAnswerSchema, input),
    spotOrders: (owner: string, signal?: AbortSignal) => read('/spot-orders', spotConditionalListSchema, { owner }, signal),
    createSpotOrder: (input: SpotConditionalRequest) => write('/spot-orders', spotConditionalCreatedSchema, input),
    reviewSpotOrder: (input: SpotConditionalRequest) => check('/spot-orders/review', spotFeeReviewSchema, input),
    modifySpotOrder: (id: string, body: { triggerPrice: string; limitPrice?: string }) =>
      api.rest(`/venue/spot-orders/${encodeURIComponent(id)}`, spotConditionalSchema, { method: 'PATCH', body }),
    cancelSpotOrder: (id: string) => api.rest(`/venue/spot-orders/${encodeURIComponent(id)}`, spotConditionalSchema, { method: 'DELETE' }),
    spotAgent: (owner: string, signal?: AbortSignal) => read('/spot-agent', protectionAgentSchema, { owner }, signal),
    prepareSpotAgent: (owner: string) => write('/spot-agent/prepare', preparedAnswerSchema, { owner }),
    revokeSpotAgent: (owner: string) => write('/spot-agent/revoke', agentRevokeAnswerSchema, { owner }),
  };
}
export type VenueApi = ReturnType<typeof venueApi>;
