import { logLine } from '@intafaced/feature-kit';
import { randomUUID } from 'node:crypto';
import type { TypedDataDefinition } from 'viem';
import type { PrivateKeyAccount } from 'viem/accounts';
import { add, compare, div, formatAmount, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { AuthError, refuseKeys, type Principal } from '@intafaced/auth';
import { JurisdictionError } from '@intafaced/contracts/trpc';
import {
  VenueRefusalError,
  type CancelUserOrdersIntent,
  type PlaceUserOrderIntent,
  type PlaceUserOrdersIntent,
  type PreparedVenueAction,
  type UserVenueAccount,
  type UserVenueMarket,
  type UserVenueOrder,
  type VenueRefusalCode,
  type VenueSubmitOutcome,
  VENUE_ORDER_FINAL,
} from '@intafaced/venue-contracts';
import type { Decision } from './by-itself.js';
import type { AccountFreezeRead } from '../quant/live-run/ports.js';
import { assertPlaceEligible } from '../spot/place-eligibility.js';
import { engineActor } from './protections.js';
import { freezePrincipal } from './self-freeze.js';
import type { ServerAgentKeyStore } from './server-agent-keys.js';
import { VenueBotRuntime, type AgentUse } from './venue-bot-runtime.js';
import { inOrderLane } from './venue-lane.js';
import { spotKeys } from './spot-keys.js';
import { isItsSale, staysInFreeze } from './stop-in-a-freeze.js';
import type { SpotConditional, SpotConditionalKind, SpotConditionalStatus, SpotConditionalStore } from './spot-conditional-store.js';
import {
  assertTradingLevel,
  UserVenueDoorError,
  type DoorCaller,
  type PreparedAnswer,
  type UserVenueDoor,
  type VenueOrderByKey,
} from './user-venue-door.js';
import { agentSignerOf, orderSigner } from './request-signer.js';
import type { UncoveredNotices } from './uncovered-notice.js';
import { finalOrderRefusal, noReferencePrice, passes, passesUnsent, tryAgain, venueNotAsked, type Missed } from './door-refusal.js';
import type { StoredVenueAction } from './prepared-action-store.js';

type AgentSend =
  /** `bare`: an entry that was taken without the stop that left with it, and why. */
  | { readonly kind: 'done'; readonly order: UserVenueOrder | null; readonly bare?: string }
  /** `code`: the exchange's own no. Without one it was ours. `sent`: it said so of the order itself, and that is written down. */
  | { readonly kind: 'refused'; readonly detail: string; readonly code?: VenueRefusalCode; readonly sent?: true }
  | { readonly kind: 'not_sent'; readonly detail: string }
  | { readonly kind: 'pending' };

export type SpotConditionalErrorCode =
  | 'trade.spot_conditional_invalid'
  | 'trade.spot_conditional_trigger_missing'
  | 'trade.spot_conditional_field_unsupported'
  | 'trade.spot_conditional_wrong_side'
  | 'trade.spot_conditional_no_reference'
  | 'trade.spot_conditional_insufficient'
  | 'trade.spot_conditional_key_reused'
  | 'trade.oco_stop_limit_missing'
  | 'trade.oco_legs_out_of_order'
  | 'trade.spot_agent_unapproved'
  | 'trade.spot_agent_key_unset'
  | 'trade.spot_conditional_unknown'
  | 'trade.spot_conditional_final'
  | 'trade.gtd_expiry_missing'
  | 'trade.gtd_expiry_past'
  | 'trade.account_frozen_self';

export class SpotConditionalError extends Error {
  constructor(
    readonly code: SpotConditionalErrorCode,
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'SpotConditionalError';
  }
}

const MOVED_ON_RETRIES = 3;

const LIVE: readonly SpotConditionalStatus[] = ['entry', 'placing', 'open', 'armed', 'firing', 'cancelling'];

export const SPOT_ENGINE_LABEL = 'Run by INTAFACED on our engine under your agent permission';

const KINDS: readonly SpotConditionalKind[] = ['stop_limit', 'stop_market', 'oco', 'bracket', 'oto', 'gtd'];
const ENTRY_KINDS: ReadonlySet<SpotConditionalKind> = new Set(['bracket', 'oto', 'gtd']);
type Field = 'triggerPrice' | 'limitPrice' | 'takeProfitPrice' | 'entryPrice' | 'closePrice';
const FIELDS: readonly Field[] = ['triggerPrice', 'limitPrice', 'takeProfitPrice', 'entryPrice', 'closePrice'];
const TAKES: Readonly<Record<SpotConditionalKind, { readonly needs: readonly Field[]; readonly may: readonly Field[] }>> = {
  stop_limit: { needs: ['triggerPrice', 'limitPrice'], may: [] },
  stop_market: { needs: ['triggerPrice'], may: [] },
  oco: { needs: ['takeProfitPrice', 'triggerPrice'], may: ['limitPrice'] },
  bracket: { needs: ['entryPrice', 'takeProfitPrice', 'triggerPrice'], may: ['limitPrice'] },
  oto: { needs: ['entryPrice', 'closePrice'], may: [] },
  gtd: { needs: ['entryPrice'], may: [] },
};
const FIELD_WORDS: Readonly<Record<Field, string>> = {
  triggerPrice: 'a trigger price',
  limitPrice: 'a limit price',
  takeProfitPrice: 'a take-profit price',
  entryPrice: 'an entry price',
  closePrice: 'a close price',
};
const KIND_WORDS: Readonly<Record<SpotConditionalKind, string>> = {
  stop_limit: 'stop-limit',
  stop_market: 'stop-market',
  oco: 'OCO',
  bracket: 'bracket',
  oto: 'linked close',
  gtd: 'good-till-date order',
};

export interface SpotConditionalRequest {
  readonly owner?: unknown;
  readonly symbol?: unknown;
  readonly kind?: unknown;
  readonly side?: unknown;
  readonly quantity?: unknown;
  readonly triggerPrice?: unknown;
  readonly limitPrice?: unknown;
  readonly takeProfitPrice?: unknown;
  readonly entryPrice?: unknown;
  readonly entryTif?: unknown;
  readonly closePrice?: unknown;
  readonly expireAt?: unknown;
  readonly clientOrderId?: unknown;
  readonly signer?: unknown;
}

export type SpotLegRole = 'stop' | 'take_profit' | 'stop_loss' | 'entry' | 'close';
export type SpotLegStatus = 'waiting' | 'armed' | 'triggered' | 'open' | 'partially_filled' | 'filled' | 'cancelled' | 'failed';

export interface SpotLegView {
  readonly role: SpotLegRole;
  readonly side: 'buy' | 'sell';
  readonly type: 'limit' | 'market';
  readonly price: string | null;
  readonly triggerPrice: string | null;
  readonly quantity: string;
  readonly restsOn: 'venue' | 'engine';
  readonly signedBy: 'wallet' | 'agent';
  readonly status: SpotLegStatus;
  readonly orderKey: string | null;
  readonly venueClientOrderId: string | null;
  readonly filled: string | null;
  readonly locked: string | null;
  readonly lockedAsset: string | null;
  readonly linkedTo: SpotLegRole | null;
}

export interface SpotConditionalView {
  readonly id: string;
  readonly clientOrderId: string;
  readonly kind: SpotConditionalKind;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly quantity: string;
  readonly status: SpotConditionalStatus;
  readonly restsOn: 'engine';
  readonly label: string;
  readonly agentPermission: { readonly agentAddress: string };
  readonly triggerSource: 'last';
  readonly triggerPrice: string | null;
  readonly limitPrice: string | null;
  readonly takeProfitPrice: string | null;
  readonly entryPrice: string | null;
  readonly entryTif: 'GTC' | 'IOC' | null;
  readonly closePrice: string | null;
  readonly exitQuantity: string | null;
  readonly expireAt: string | null;
  readonly referencePrice: string | null;
  readonly failure: string | null;
  readonly cancelReason: string | null;
  readonly createdAt: string;
  readonly legs: readonly SpotLegView[];
}

export type SpotConditionalCreated =
  | { readonly restsOn: 'venue'; readonly actionKey: string; readonly prepared: PreparedAnswer['prepared']; readonly reused: boolean }
  | {
      readonly restsOn: 'engine';
      readonly conditional: SpotConditionalView;
      readonly reused: boolean;
      readonly entry: PreparedAnswer | null;
    };

export interface SpotFeeLeg {
  readonly role: SpotLegRole;
  readonly side: 'buy' | 'sell';
  readonly liquidity: 'maker' | 'taker';
  readonly price: string;
  readonly quantity: string;
  readonly venueFeeBps: string | null;
  readonly builderFeeBps: string | null;
  readonly feeAsset: string;
  readonly estimatedFee: string | null;
}

export interface SpotConditionalsDeps {
  readonly door: UserVenueDoor;
  readonly store: SpotConditionalStore;
  readonly keys?: ServerAgentKeyStore;
  readonly sharedWith?: () => readonly (AgentUse | null)[];
  readonly waitingExits?: (userId: string, owner: string) => Promise<number>;
  readonly activeAlgoCount?: (userId: string, owner: string) => Promise<number>;
  readonly cancelAlgosForOwner?: (userId: string, owner: string, reason: string) => Promise<void>;
  readonly keySeed: string;
  readonly liveTier: ((userId: string) => Promise<Principal['tier']>) | null;
  readonly freeze: AccountFreezeRead | null;
  /** Tells a person what stands without the stop they set. */
  readonly notices?: UncoveredNotices;
  readonly now: () => Date;
}

const DECIMAL_RE = /^\d+(\.\d+)?$/;
const CLIENT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const PLACING_OWNED_BY_REQUEST_MS = 30_000;
/** What a stop has not sold so long after it fired stands without it, and its person hears that. A busy second or two is no news. */
const TELL_AFTER_MS = 5_000;
/** How often an armed stop is held against what is left of its coin. */
const LEFT_LOOK_MS = 30_000;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
const TEN_THOUSAND = parseAmount('10000');

function bad(message: string, code: SpotConditionalErrorCode = 'trade.spot_conditional_invalid'): never {
  throw new SpotConditionalError(code, message, 400);
}

const given = (v: unknown) => v !== undefined && v !== null && v !== '';

function positive(v: unknown, field: string): Amount {
  if (typeof v !== 'string' || !DECIMAL_RE.test(v.trim())) bad(`${field} must be a decimal string`);
  const amount = parseAmount(v.trim());
  if (compare(amount, ZERO) <= 0) bad(`${field} must be above zero`);
  return amount;
}

const other = (side: 'buy' | 'sell'): 'buy' | 'sell' => (side === 'buy' ? 'sell' : 'buy');
const fmt = (v: Amount | null) => (v === null ? null : formatAmount(v));
const floorTo = (v: Amount, step: Amount) => (step === ZERO ? v : v - (v % step));

export function spotStopRestsOn(market: Pick<UserVenueMarket, 'kind' | 'triggerSources'>): 'venue' | 'engine' {
  return market.kind === 'spot' && (market.triggerSources ?? []).includes('last') ? 'venue' : 'engine';
}

const exitSideOf = (row: Pick<SpotConditional, 'kind' | 'side'>): 'buy' | 'sell' =>
  row.kind === 'bracket' || row.kind === 'oto' ? other(row.side) : row.side;

interface Parsed {
  readonly kind: SpotConditionalKind;
  readonly side: 'buy' | 'sell';
  readonly symbol: string;
  readonly clientOrderId: string;
  readonly quantity: Amount;
  readonly prices: Readonly<Record<Field, Amount | null>>;
  readonly entryTif: 'GTC' | 'IOC' | null;
  readonly expireAt: Date | null;
}

function parse(req: SpotConditionalRequest): Parsed {
  if (typeof req.kind !== 'string' || !KINDS.includes(req.kind as SpotConditionalKind))
    bad('kind must be stop_limit, stop_market, oco, bracket, oto or gtd');
  const kind = req.kind as SpotConditionalKind;
  if (req.side !== 'buy' && req.side !== 'sell') bad('side must be buy or sell');
  const side = req.side;
  if (typeof req.symbol !== 'string' || req.symbol.trim() === '') bad('symbol is required');
  if (typeof req.clientOrderId !== 'string' || !CLIENT_ID_RE.test(req.clientOrderId))
    bad('clientOrderId must be 1 to 64 letters, digits, - or _');
  const takes = TAKES[kind];
  for (const field of FIELDS) {
    const has = given(req[field]);
    if (has && !takes.needs.includes(field) && !takes.may.includes(field)) {
      throw new SpotConditionalError(
        'trade.spot_conditional_field_unsupported',
        `a ${KIND_WORDS[kind]} does not take ${FIELD_WORDS[field]}`,
        400,
      );
    }
    if (!has && takes.needs.includes(field)) {
      if (field === 'triggerPrice') {
        throw new SpotConditionalError(
          'trade.spot_conditional_trigger_missing',
          `A ${KIND_WORDS[kind]} needs a trigger price: it is the price that sets it off. Nothing was placed and nothing is held.`,
          400,
        );
      }
      bad(`a ${KIND_WORDS[kind]} needs ${FIELD_WORDS[field]}`);
    }
  }
  const exitSide = kind === 'bracket' ? other(side) : side;
  if ((kind === 'oco' || kind === 'bracket') && exitSide === 'buy' && !given(req.limitPrice)) {
    throw new SpotConditionalError(
      'trade.oco_stop_limit_missing',
      'A buy stop loss needs a stop-loss limit: the most you will pay when it fires. Nothing was placed.',
      400,
    );
  }
  const prices = Object.fromEntries(
    FIELDS.map((f) => [f, given(req[f]) ? positive(req[f], FIELD_WORDS[f].replace(/^an? /, '')) : null]),
  ) as Record<Field, Amount | null>;
  let entryTif: 'GTC' | 'IOC' | null = null;
  let expireAt: Date | null = null;
  if (kind === 'gtd') {
    if (given(req.entryTif) && req.entryTif !== 'GTC') bad('a good-till-date order rests on the venue good till cancelled');
    entryTif = 'GTC';
    if (!given(req.expireAt)) {
      throw new SpotConditionalError(
        'trade.gtd_expiry_missing',
        'A good-till-date order needs an expiry: the time our engine cancels it. Nothing was placed.',
        400,
      );
    }
    if (typeof req.expireAt !== 'string' || !ISO_RE.test(req.expireAt) || Number.isNaN(Date.parse(req.expireAt)))
      bad('expireAt must be an ISO time');
    expireAt = new Date(req.expireAt);
  } else if (given(req.expireAt)) {
    throw new SpotConditionalError('trade.spot_conditional_field_unsupported', `a ${KIND_WORDS[kind]} does not take an expiry`, 400);
  }
  if (kind === 'bracket' || kind === 'oto') {
    const tif = req.entryTif ?? 'GTC';
    if (tif !== 'GTC' && tif !== 'IOC') bad('entryTif must be GTC or IOC');
    entryTif = tif;
  } else if (kind !== 'gtd' && given(req.entryTif)) {
    throw new SpotConditionalError('trade.spot_conditional_field_unsupported', `a ${KIND_WORDS[kind]} does not take an entry`, 400);
  }
  return {
    kind,
    side,
    symbol: req.symbol.trim(),
    clientOrderId: req.clientOrderId,
    quantity: positive(req.quantity, 'quantity'),
    prices,
    entryTif,
    expireAt,
  };
}

function assertOrder(p: Parsed, last: Amount | null): void {
  const { kind, side } = p;
  const tp = p.prices.takeProfitPrice;
  const trigger = p.prices.triggerPrice;
  const limit = p.prices.limitPrice;
  const entry = p.prices.entryPrice;
  const out = (message: string): never => {
    throw new SpotConditionalError('trade.oco_legs_out_of_order', `${message} Nothing was placed.`, 400);
  };
  if (kind === 'oco' || kind === 'bracket') {
    const exit = kind === 'bracket' ? other(side) : side;
    if (exit === 'sell' && compare(tp!, trigger!) <= 0)
      out(`The take-profit price must be above the stop-loss trigger: ${formatAmount(tp!)} is not above ${formatAmount(trigger!)}.`);
    if (exit === 'buy' && compare(tp!, trigger!) >= 0)
      out(`The take-profit price must be below the stop-loss trigger: ${formatAmount(tp!)} is not below ${formatAmount(trigger!)}.`);
    if (limit !== null && (exit === 'sell' ? compare(limit, trigger!) > 0 : compare(limit, trigger!) < 0))
      out(`The stop-loss limit must be ${exit === 'sell' ? 'at or below' : 'at or above'} its trigger (${formatAmount(trigger!)}).`);
    const around = kind === 'bracket' ? entry! : last;
    if (around !== null) {
      const where = kind === 'bracket' ? `the entry price (${formatAmount(entry!)})` : `the last trade (${formatAmount(around)})`;
      if (exit === 'sell' && !(compare(tp!, around) > 0 && compare(trigger!, around) < 0))
        out(`The take profit must be above ${where} and the stop loss below it.`);
      if (exit === 'buy' && !(compare(tp!, around) < 0 && compare(trigger!, around) > 0))
        out(`The take profit must be below ${where} and the stop loss above it.`);
    }
  }
  if (kind === 'oto') {
    const close = p.prices.closePrice!;
    if (side === 'buy' && compare(close, entry!) <= 0)
      out(`The close of a buy entry sells above it: ${formatAmount(close)} is not above ${formatAmount(entry!)}.`);
    if (side === 'sell' && compare(close, entry!) >= 0)
      out(`The close of a sell entry buys below it: ${formatAmount(close)} is not below ${formatAmount(entry!)}.`);
  }
  if (kind === 'stop_limit' || kind === 'stop_market') {
    if (last === null) return;
    if (side === 'sell' ? compare(trigger!, last) >= 0 : compare(trigger!, last) <= 0) {
      throw new SpotConditionalError(
        'trade.spot_conditional_wrong_side',
        `A ${side} stop's trigger must be ${side === 'sell' ? 'below' : 'above'} the last trade (now ${formatAmount(last)}). Nothing was placed.`,
        400,
      );
    }
    if (kind === 'stop_limit' && (side === 'sell' ? compare(limit!, trigger!) > 0 : compare(limit!, trigger!) < 0)) {
      throw new SpotConditionalError(
        'trade.oco_legs_out_of_order',
        `A ${side} stop-limit's limit must be ${side === 'sell' ? 'at or below' : 'at or above'} its trigger (${formatAmount(trigger!)}). Nothing was placed.`,
        400,
      );
    }
  }
}

const sameTerms = (row: SpotConditional, p: Parsed, symbol: string) =>
  row.kind === p.kind &&
  row.side === p.side &&
  row.symbol === symbol &&
  row.quantity === p.quantity &&
  row.takeProfitPrice === p.prices.takeProfitPrice &&
  row.entryPrice === p.prices.entryPrice &&
  row.closePrice === p.prices.closePrice &&
  row.entryTif === p.entryTif &&
  (row.expireAt?.getTime() ?? null) === (p.expireAt?.getTime() ?? null);

/** The stop of a pair could not be sent. Its target may rest at the exchange all the same. */
const mayLeaveTarget = ({ kind, status }: SpotConditional): boolean => status === 'failed' && (kind === 'oco' || kind === 'bracket');

/** Whether anything of this row may still buy. Once the buy entry of a pair is filled, what is left of it only sells. */
const mayBuy = (row: SpotConditional): boolean => {
  const { side, kind, status, exitQuantity, limitPrice } = row;
  if (exitSideOf(row) === 'buy')
    return LIVE.includes(status) || (status === 'fired' && (limitPrice !== null || kind === 'oto')) || mayLeaveTarget(row);
  return side === 'buy' && (status === 'entry' || (status === 'cancelling' && exitQuantity === null));
};

/** Until December 2026 a stop on a coin had an agent of its own. Whoever approved that one keeps it until it is taken back or runs out. */
const AGENTS = ['protections', 'spot-orders'] as const;

/** Asked once it is stored and right before it is signed. `decide`: what sends it can be turned off, and it is signed only while it wasn't. */
interface LastLook {
  readonly tighterBps?: number;
  readonly beforeSign?: () => Promise<boolean>;
  readonly decide?: () => Promise<Decision | null>;
  /** The stop that sells, where it is one: it may go on in a frozen account. */
  readonly stop?: SpotConditional;
}

export class VenueSpotConditionals implements AgentUse {
  private readonly rt: VenueBotRuntime;
  private readonly before: VenueBotRuntime;
  /** When each armed stop was last held against its coin, and whether nothing was left of it then. */
  private readonly looked = new Map<string, { readonly at: number; readonly empty: boolean }>();
  /** Stops for which the exchange did not take a waiting sale down just now. */
  private readonly heldUp = new Map<string, Missed>();
  /** Who heard already that part of a coin stands without its stop. After a restart the inbox knows it by the key. */
  private readonly toldOpen = new Set<string>();

  constructor(private readonly deps: SpotConditionalsDeps) {
    const shared = {
      door: deps.door,
      ...(deps.keys ? { keys: deps.keys } : {}),
      keySeed: deps.keySeed,
      freeze: deps.freeze,
      now: deps.now,
      seedUnsetError: () =>
        new SpotConditionalError(
          'trade.spot_agent_key_unset',
          'no key seed is set for spot-order agent keys (owner value blank), so no order runs on our engine',
          503,
        ),
    };
    this.rt = new VenueBotRuntime({
      ...shared,
      kind: AGENTS[0],
      ...(deps.sharedWith ? { sharedWith: deps.sharedWith } : {}),
      ...(deps.waitingExits ? { waitingExits: deps.waitingExits } : {}),
    });
    this.before = new VenueBotRuntime({ ...shared, kind: AGENTS[1] });
  }

  /** The agent that signs for this account's coins. */
  private async agentOf(userId: string, owner: string): Promise<VenueBotRuntime> {
    const { venue, account } = await this.rt.venueOf(owner);
    let left: VenueBotRuntime | null = null;
    for (const one of [this.rt, this.before]) {
      const { approved, pendingRevoke } = await one.keys.statusOnVenue({ userId, kind: one.kind, venue, account });
      if (approved) return one;
      if (pendingRevoke) left ??= one;
    }
    return left ?? this.rt;
  }

  private get keys() {
    return this.rt.keys;
  }

  private requireSeed(): void {
    this.rt.requireSeed();
  }

  spotKey(userId: string, owner: string, generation = 0): PrivateKeyAccount {
    return this.rt.deriveKey(userId, owner, generation);
  }

  async agent(principal: Principal, owner: string) {
    this.requireSeed();
    return (await this.agentOf(principal.userId, owner)).agentSummary({
      principal,
      owner,
      activeUses: (account) => this.running(principal.userId, account.owner),
    });
  }

  async uses(userId: string, owner: string): Promise<number> {
    return (await this.agentOf(userId, owner)) === this.rt ? this.running(userId, owner) : 0;
  }

  private async running(userId: string, owner: string): Promise<number> {
    const liveCond = (await this.deps.store.listForOwner(userId, owner)).filter((r) => LIVE.includes(r.status)).length;
    return liveCond + (this.deps.activeAlgoCount ? await this.deps.activeAlgoCount(userId, owner) : 0);
  }

  async stopUses(userId: string, owner: string, reason: string): Promise<void> {
    if (this.deps.cancelAlgosForOwner) await this.deps.cancelAlgosForOwner(userId, owner, reason);
    await this.cancelRowsForStop(await this.deps.store.listForOwner(userId, owner), reason);
  }

  async prepareAgent(principal: Principal, owner: string): Promise<PreparedAnswer> {
    this.requireSeed();
    return this.rt.prepareAgentApproval({
      principal,
      owner,
      frozenError: () =>
        new SpotConditionalError(
          'trade.spot_agent_unapproved',
          'your account is frozen, so no spot-order agent permission is prepared',
          409,
        ),
    });
  }

  async revokeAgent(principal: Principal, owner: string) {
    this.requireSeed();
    return (await this.agentOf(principal.userId, owner)).revokeAgent({
      principal,
      owner,
      afterStop: (account) => this.stopUses(principal.userId, account.owner, 'agent_revoked'),
    });
  }

  async freezeOwners(userId: string, extraOwners: readonly { readonly venueId: string; readonly owner: string }[]): Promise<void> {
    if (this.deps.keySeed.trim() === '') return;
    for (const kind of AGENTS)
      await this.keys.freezeUser({ door: this.deps.door, principal: freezePrincipal(userId, 'none'), userId, kind, extraOwners });
  }

  /** `since`: when they froze it themselves. Null where somebody else did: then no stop stays. */
  async applySelfFreeze(userId: string, since: Date | null): Promise<void> {
    const rows = await this.deps.store.listForUser(userId);
    if (this.deps.keySeed.trim() !== '') {
      const seen = new Set<string>();
      for (const r of rows) {
        const k = `${r.venueId}\u0000${r.owner.toLowerCase()}`;
        if (seen.has(k)) continue;
        seen.add(k);
        for (const kind of AGENTS) await this.keys.stopKey({ userId, venueId: r.venueId, owner: r.owner, kind }, 'account_frozen');
      }
    }
    const ends = rows.filter((row) => since === null || !staysInFreeze(row, since));
    const pending = await this.cancelRowsForStop(ends, 'account_frozen');
    await this.freezeOwners(
      userId,
      rows.map((r) => ({ venueId: r.venueId, owner: r.owner })),
    );
    if (pending.length > 0) {
      throw new Error(`spot conditional freeze cancel pending for orders: ${pending.join(', ')}`);
    }
  }

  private async cancelRowsForStop(rows: readonly SpotConditional[], reason: string): Promise<string[]> {
    const pending: string[] = [];
    for (const first of rows) {
      let row: SpotConditional | null = first;
      for (let attempt = 0; row && attempt < MOVED_ON_RETRIES; attempt += 1) {
        const step = await this.stopOne(row, reason);
        if (step === 'pending') pending.push(row.id);
        if (step !== 'moved') break;
        row = await this.deps.store.get(row.userId, row.id);
        if (attempt === MOVED_ON_RETRIES - 1 && row && LIVE.includes(row.status)) pending.push(row.id);
      }
    }
    return pending;
  }

  private async stopOne(row: SpotConditional, reason: string): Promise<'done' | 'pending' | 'moved'> {
    const at = this.deps.now();
    const stillCancelling = async () => {
      const after = await this.deps.store.get(row.userId, row.id);
      return after && (after.status === 'placing' || after.status === 'cancelling') ? 'pending' : 'done';
    };
    if (row.status === 'armed')
      return (await this.deps.store.move(row.id, 'armed', 'cancelled', at, { cancelReason: reason })) ? 'done' : 'moved';
    if (row.status === 'placing') return (await this.askCancelWhilePlacing(row, reason)) ? stillCancelling() : 'moved';
    if (row.status === 'open' || row.status === 'entry' || row.status === 'firing') {
      if (!(await this.deps.store.move(row.id, row.status, 'cancelling', at, { cancelReason: reason }))) return 'moved';
      await this.finishCancel({ ...row, status: 'cancelling', cancelReason: reason });
      return stillCancelling();
    }
    if (row.status === 'cancelling') {
      await this.finishCancel(row);
      return stillCancelling();
    }
    return (await this.cancelFiredOrder(row)) === false ? 'pending' : 'done';
  }

  private async cancelFiredOrder(row: SpotConditional): Promise<boolean | null> {
    if (
      row.status !== 'fired' ||
      (row.kind !== 'stop_limit' && row.kind !== 'oto' && !((row.kind === 'oco' || row.kind === 'bracket') && row.limitPrice !== null))
    )
      return null;
    const key = row.kind === 'oto' ? this.exitKey(row) : ((await this.salesOf(row)).at(-1)?.stored.businessKey ?? spotKeys.fire(row));
    const sent = await this.orderOf(row, key);
    if (sent?.state !== 'accepted' || !sent.order || VENUE_ORDER_FINAL[sent.order.status]) return null;
    return this.cancelOnVenue(row, key);
  }

  private async spotMarket(owner: string, symbol: string) {
    const account = await this.deps.door.account(owner);
    const venue = await this.deps.door.venue();
    const market = (await venue.markets(account)).value.find((m) => m.symbol === symbol);
    if (!market || market.kind !== 'spot') bad(`${symbol} is not a spot market on ${venue.venue.displayName}`);
    return { account, venue, market };
  }

  private async lastPrice(symbol: string): Promise<Amount | null> {
    const venue = await this.deps.door.venue();
    if (!venue.trades) return null;
    const prints = (await venue.trades(symbol, 1)).value;
    return prints[0]?.price ?? null;
  }

  async create(principal: Principal, req: SpotConditionalRequest, region = ''): Promise<SpotConditionalCreated> {
    const p = parse(req);
    const agentSigner = agentSignerOf(req.signer, bad);
    const { account, venue, market } = await this.spotMarket(typeof req.owner === 'string' ? req.owner : '', p.symbol);
    for (const f of FIELDS) {
      const price = p.prices[f];
      if (price !== null && market.tickSize !== ZERO && price % market.tickSize !== ZERO)
        bad(`${FIELD_WORDS[f]} must be a multiple of the tick size (${formatAmount(market.tickSize)}) on ${p.symbol}`);
    }
    if (market.lotSize !== ZERO && p.quantity % market.lotSize !== ZERO)
      bad(`the size must be a multiple of the lot size (${formatAmount(market.lotSize)}) on ${p.symbol}`);
    const last = await this.lastPrice(p.symbol);
    const needsLast = p.kind === 'stop_limit' || p.kind === 'stop_market' || p.kind === 'oco';
    if (needsLast && last === null) {
      throw new SpotConditionalError(
        'trade.spot_conditional_no_reference',
        `${venue.venue.displayName} has no last trade on ${p.symbol} to judge a stop on yet, so nothing was placed`,
        400,
      );
    }
    assertOrder(p, last);
    if (p.expireAt !== null && p.expireAt.getTime() <= this.deps.now().getTime()) {
      throw new SpotConditionalError(
        'trade.gtd_expiry_past',
        `The expiry (${p.expireAt.toISOString()}) has passed: pick a time in the future. Nothing was placed and nothing is signed.`,
        400,
      );
    }

    if ((p.kind === 'stop_limit' || p.kind === 'stop_market') && spotStopRestsOn(market) === 'venue') {
      const trigger = p.prices.triggerPrice!;
      const answer = await this.deps.door.prepare(principal, {
        owner: account.owner,
        signer: orderSigner(agentSigner, account.owner),
        intent: {
          kind: 'place_order',
          symbol: p.symbol,
          side: p.side,
          type: p.kind === 'stop_limit' ? 'limit' : 'market',
          amount: p.quantity,
          price: p.kind === 'stop_limit' ? p.prices.limitPrice! : await this.deps.door.marketWorstPrice(p.symbol, p.side),
          timeInForce: p.kind === 'stop_limit' ? 'GTC' : 'IOC',
          reduceOnly: false,
          trigger: { price: trigger, source: 'last', role: 'stop_loss' },
          clientOrderKey: `spot-cond:${account.owner}:${p.clientOrderId}:venue`,
          builderFee: null,
        },
      });
      return { restsOn: 'venue', actionKey: answer.actionKey, prepared: answer.prepared, reused: answer.reused };
    }

    // From here on nobody signs any more: our engine sends the order with the permission they gave it once.
    refuseKeys(principal);
    assertTradingLevel(principal, 'place_order');
    if (this.deps.freeze && (await this.deps.freeze.frozen(principal.userId))) {
      throw new SpotConditionalError('trade.spot_agent_unapproved', 'your account is frozen, so no conditional order can be placed', 409);
    }
    const agent = await this.agent(principal, account.owner);
    if (!agent.approved) {
      throw new SpotConditionalError(
        'trade.spot_agent_unapproved',
        `a ${KIND_WORDS[p.kind]} here runs on our engine, which needs your agent permission on ${venue.venue.displayName}: approve it in your wallet first`,
        409,
      );
    }
    const existing = (await this.deps.store.listForOwner(principal.userId, account.owner)).find((r) => r.clientKey === p.clientOrderId);
    if (existing && !sameTerms(existing, p, p.symbol)) {
      throw new SpotConditionalError(
        'trade.spot_conditional_key_reused',
        `client order id ${p.clientOrderId} already names another order on this account; nothing was placed`,
        409,
      );
    }
    if (!existing) await this.assertFree(principal, { account, market }, p);
    const now = this.deps.now();
    const stored = await this.deps.store.createOnce({
      id: randomUUID(),
      userId: principal.userId,
      venueId: account.venueId,
      owner: account.owner,
      clientKey: p.clientOrderId,
      kind: p.kind,
      symbol: p.symbol,
      side: p.side,
      quantity: p.quantity,
      triggerPrice: p.prices.triggerPrice,
      limitPrice: p.prices.limitPrice,
      takeProfitPrice: p.prices.takeProfitPrice,
      entryPrice: p.prices.entryPrice,
      entryTif: p.entryTif,
      closePrice: p.prices.closePrice,
      exitQuantity: null,
      expireAt: p.expireAt,
      agentAddress: agent.agentAddress,
      region,
      status: p.kind === 'oco' ? 'placing' : ENTRY_KINDS.has(p.kind) ? 'entry' : 'armed',
      failure: null,
      cancelReason: null,
      firedAt: null,
      createdAt: now,
      termsAt: now,
    });
    const reused = stored.createdAt.getTime() !== now.getTime() || existing !== undefined;
    let entry: PreparedAnswer | null = null;
    if (ENTRY_KINDS.has(stored.kind)) {
      entry = await this.deps.door.prepare(principal, {
        owner: account.owner,
        signer: orderSigner(agentSigner, account.owner),
        intent: {
          kind: 'place_order',
          symbol: stored.symbol,
          side: stored.side,
          type: 'limit',
          amount: stored.quantity,
          price: stored.entryPrice!,
          timeInForce: stored.entryTif ?? 'GTC',
          reduceOnly: false,
          clientOrderKey: spotKeys.leg(stored, 'entry'),
          builderFee: null,
        },
      });
    }
    if (stored.status === 'placing') await this.placeExit(stored);
    const now2 = (await this.deps.store.get(principal.userId, stored.id))!;
    return { restsOn: 'engine', conditional: await this.view(now2, new Map()), reused, entry };
  }

  private async assertFree(
    { userId }: Principal,
    on: { readonly account: UserVenueAccount; readonly market: UserVenueMarket },
    p: Parsed,
  ): Promise<void> {
    const { account, market } = on;
    if (ENTRY_KINDS.has(p.kind)) return;
    const venue = await this.deps.door.venue();
    const balances = (await venue.balances(account)).value;
    // A stop holds nothing while it waits, and takes down the sales that hold the coin when it fires: what counts is what the person owns,
    // without the part that another stop with its target sells.
    const waits = p.side === 'sell' && p.kind !== 'oco';
    const paired = waits
      ? [...(await this.inPairs({ id: null, userId, owner: account.owner, symbol: p.symbol })).values()].reduce(
          (sum, part) => add(sum, part),
          ZERO,
        )
      : ZERO;
    const asset = p.side === 'sell' ? market.baseAsset : market.quoteAsset;
    const held = balances.find((b) => b.asset === asset);
    const has = sub((waits ? held?.total : held?.free) ?? ZERO, paired);
    const price = p.prices.limitPrice ?? p.prices.triggerPrice!;
    const need = p.side === 'sell' ? p.quantity : mul(p.quantity, p.kind === 'oco' ? (p.prices.limitPrice ?? price) : price, 'ceil');
    if (compare(has, need) < 0) {
      throw new SpotConditionalError(
        'trade.spot_conditional_insufficient',
        waits
          ? `this ${KIND_WORDS[p.kind]} would sell ${formatAmount(need)} ${asset}, and you have ${formatAmount(has)} on the venue${paired === ZERO ? '' : ` beside the ${formatAmount(paired)} that another stop with its target sells`}; nothing was placed`
          : `this ${KIND_WORDS[p.kind]} needs ${formatAmount(need)} ${asset} free on the venue when it is sent, and ${formatAmount(has)} is free; nothing was placed`,
        400,
      );
    }
  }

  async review(principal: Principal, req: SpotConditionalRequest): Promise<{ readonly legs: readonly SpotFeeLeg[] }> {
    void principal;
    const p = parse(req);
    const { market } = await this.spotMarket(typeof req.owner === 'string' ? req.owner : '', p.symbol);
    const legs: { role: SpotLegRole; side: 'buy' | 'sell'; liquidity: 'maker' | 'taker'; price: Amount; quantity: Amount }[] = [];
    const exitSide = p.kind === 'bracket' ? other(p.side) : p.side;
    if (ENTRY_KINDS.has(p.kind))
      legs.push({
        role: 'entry',
        side: p.side,
        liquidity: p.entryTif === 'IOC' ? 'taker' : 'maker',
        price: p.prices.entryPrice!,
        quantity: p.quantity,
      });
    if (p.kind === 'oco' || p.kind === 'bracket') {
      legs.push({ role: 'take_profit', side: exitSide, liquidity: 'maker', price: p.prices.takeProfitPrice!, quantity: p.quantity });
      legs.push({
        role: 'stop_loss',
        side: exitSide,
        liquidity: 'taker',
        price: p.prices.limitPrice ?? p.prices.triggerPrice!,
        quantity: p.quantity,
      });
    }
    if (p.kind === 'oto')
      legs.push({ role: 'close', side: other(p.side), liquidity: 'maker', price: p.prices.closePrice!, quantity: p.quantity });
    if (p.kind === 'stop_limit' || p.kind === 'stop_market')
      legs.push({
        role: 'stop',
        side: p.side,
        liquidity: 'taker',
        price: p.prices.limitPrice ?? p.prices.triggerPrice!,
        quantity: p.quantity,
      });
    const out = await Promise.all(
      legs.map(async (leg): Promise<SpotFeeLeg> => {
        const rate = leg.liquidity === 'maker' ? market.makerFeeBps : market.takerFeeBps;
        const builder = await this.deps.door.builderFeeFor(p.symbol, leg.side);
        const builderBps = builder === null ? null : builder.carries ? builder.feeBps : ZERO;
        const notional = leg.side === 'buy' ? leg.quantity : mul(leg.quantity, leg.price, 'ceil');
        const bps = rate.known && builderBps !== null ? add(rate.value, builderBps) : null;
        return {
          role: leg.role,
          side: leg.side,
          liquidity: leg.liquidity,
          price: formatAmount(leg.price),
          quantity: formatAmount(leg.quantity),
          venueFeeBps: rate.known ? formatAmount(rate.value) : null,
          builderFeeBps: fmt(builderBps),
          feeAsset: leg.side === 'buy' ? market.baseAsset : market.quoteAsset,
          estimatedFee: bps === null ? null : formatAmount(div(mul(notional, bps, 'ceil'), TEN_THOUSAND, 'ceil')),
        };
      }),
    );
    return { legs: out };
  }

  /** What of theirs may still buy at a price it waits for. What sells, or only guards what was bought, is no part of it. */
  async buysWaiting(userId: string): Promise<readonly { readonly id: string; readonly isOnItsWay: boolean }[]> {
    const rows = (await this.deps.store.listForUser(userId)).filter(mayBuy);
    const isOver = ({ status }: SpotConditional) => status === 'fired' || status === 'failed';
    const resting = new Set(
      (await mapBounded(rows.filter(isOver), SPOT_VIEW_CONCURRENCY, async (row) => ({ row, may: await this.stillRests(row) })))
        .filter(({ may }) => may)
        .map(({ row }) => row.id),
    );
    return rows
      .filter((row) => !isOver(row) || resting.has(row.id))
      .map(({ id, status, cancelReason }) => ({
        id,
        isOnItsWay: status === 'cancelling' || (status === 'placing' && cancelReason !== null),
      }));
  }

  /** Whether the last order of a row that is over may still be at the exchange. One that nobody can say anything about may. */
  private async stillRests(row: SpotConditional): Promise<boolean> {
    const sent = await this.orderOf(row, row.kind === 'oto' || row.status === 'failed' ? this.exitKey(row) : spotKeys.fire(row));
    if (!sent || sent.state === 'not_sent' || sent.state === 'refused') return false;
    return sent.state === 'unknown' || sent.order === null || !VENUE_ORDER_FINAL[sent.order.status];
  }

  /** False: its target could not be taken down. Null: it has none at the exchange. */
  private async cancelLeftTarget(row: SpotConditional): Promise<boolean | null> {
    const target = mayLeaveTarget(row) ? await this.orderOf(row, this.exitKey(row)) : null;
    if (target?.state !== 'accepted' || !target.order || VENUE_ORDER_FINAL[target.order.status]) return null;
    return this.cancelOnVenue(row, this.exitKey(row));
  }

  async cancelBuy(userId: string, id: string): Promise<void> {
    const row = await this.deps.store.get(userId, id);
    if (!row || !mayBuy(row)) return;
    if (row.status === 'failed') await this.cancelLeftTarget(row);
    else await this.cancelRowsForStop([row], 'cancelled');
  }

  async list(principal: Principal, owner: string): Promise<readonly SpotConditionalView[]> {
    const account = await this.deps.door.account(owner);
    const prices = new Map<string, Promise<Amount | null>>();
    const rows = await this.deps.store.listForOwner(principal.userId, account.owner);
    return mapBounded(rows, SPOT_VIEW_CONCURRENCY, (row) => this.view(row, prices));
  }

  async cancel(principal: Principal, id: string): Promise<SpotConditionalView> {
    refuseKeys(principal);
    for (let attempt = 0; attempt < MOVED_ON_RETRIES; attempt += 1) {
      const row = await this.deps.store.get(principal.userId, id);
      if (!row) throw new SpotConditionalError('trade.spot_conditional_unknown', 'no conditional order with that id on your account', 404);
      const step = await this.cancelOne(row);
      if (step === 'final') break;
      if (step === 'done')
        return this.view((await this.deps.store.get(principal.userId, id)) ?? { ...row, cancelReason: 'cancelled' }, new Map());
    }
    const now = await this.deps.store.get(principal.userId, id);
    if (now?.status === 'cancelled' || now?.status === 'cancelling') return this.view(now, new Map());
    throw new SpotConditionalError('trade.spot_conditional_final', `that order is already ${now?.status ?? 'gone'}`, 409);
  }

  private async cancelOne(row: SpotConditional): Promise<'done' | 'moved' | 'final'> {
    const at = this.deps.now();
    if (row.status === 'armed')
      return (await this.deps.store.move(row.id, 'armed', 'cancelled', at, { cancelReason: 'cancelled' })) ? 'done' : 'moved';
    if (row.status === 'placing') return (await this.askCancelWhilePlacing(row, 'cancelled')) ? 'done' : 'moved';
    // A stop that goes on selling what is left can be taken back too.
    if (row.status === 'open' || row.status === 'entry' || (row.status === 'firing' && exitSideOf(row) === 'sell')) {
      if (!(await this.deps.store.move(row.id, row.status, 'cancelling', at, { cancelReason: 'cancelled' }))) return 'moved';
      await this.finishCancel({ ...row, status: 'cancelling', cancelReason: 'cancelled' });
      return 'done';
    }
    if (
      row.status === 'fired' &&
      (row.kind === 'stop_limit' || row.kind === 'oto' || ((row.kind === 'oco' || row.kind === 'bracket') && row.limitPrice !== null))
    ) {
      await this.cancelFiredOrder(row);
      return 'done';
    }
    return (await this.cancelLeftTarget(row)) === null ? 'final' : 'done';
  }

  async modify(principal: Principal, id: string, req: { triggerPrice?: unknown; limitPrice?: unknown }): Promise<SpotConditionalView> {
    refuseKeys(principal);
    const row = await this.deps.store.get(principal.userId, id);
    if (!row) throw new SpotConditionalError('trade.spot_conditional_unknown', 'no conditional order with that id on your account', 404);
    if (row.kind === 'oto') bad('a linked close has no stop to modify; cancel it instead');
    if (row.kind === 'gtd') bad('a good-till-date order has no stop to modify; cancel it instead');
    if (!['armed', 'open', 'entry', 'placing'].includes(row.status) || (row.status === 'placing' && row.cancelReason !== null))
      throw new SpotConditionalError('trade.spot_conditional_final', `that order is already ${row.status}`, 409);
    // Moved now, it would count as a new one and end. Without an answer it may be moved, and what sells later asks by itself.
    if (this.deps.freeze && (await this.deps.freeze.frozen(principal.userId).catch(() => false)))
      throw new SpotConditionalError(
        'trade.account_frozen_self',
        'your account is frozen, so this stop stays as it is. You can take it back. Nothing was changed',
        423,
      );
    const request: SpotConditionalRequest = {
      kind: row.kind,
      side: row.side,
      symbol: row.symbol,
      clientOrderId: row.clientKey,
      quantity: formatAmount(row.quantity),
      triggerPrice: req.triggerPrice,
      limitPrice: req.limitPrice ?? (row.kind === 'stop_limit' ? fmt(row.limitPrice) : undefined),
      takeProfitPrice: fmt(row.takeProfitPrice),
      entryPrice: fmt(row.entryPrice),
      entryTif: row.entryTif,
    };
    const p = parse(request);
    assertOrder(p, await this.lastPrice(row.symbol));
    if (!(await this.deps.store.reprice(row.id, row.status, p.prices.triggerPrice!, p.prices.limitPrice, this.deps.now())))
      throw new SpotConditionalError(
        'trade.spot_conditional_final',
        'that order moved on while it was being changed; nothing was changed',
        409,
      );
    return this.view((await this.deps.store.get(principal.userId, id))!, new Map());
  }

  async tick(): Promise<{ readonly fired: number }> {
    let fired = 0;
    const prices = new Map<string, Promise<Amount | null>>();
    await this.tellFailures();
    for (const row of await this.deps.store.live()) {
      try {
        if (row.status === 'firing') await inOrderLane(() => this.fire(row));
        else if (row.status === 'cancelling') await this.finishCancel(row);
        else if (row.status === 'placing') {
          if (row.kind === 'oco' && this.deps.now().getTime() - row.createdAt.getTime() < PLACING_OWNED_BY_REQUEST_MS) continue;
          await this.placeExit(row);
        } else if (row.status === 'entry' && row.kind === 'gtd') await this.watchGoodTillDate(row);
        else if (row.status === 'entry') await this.watchEntry(row);
        else if (row.status === 'open' || row.status === 'armed') {
          if (row.status === 'open' && (await this.takeProfitEnded(row))) continue;
          if (row.status === 'armed' && (await this.nothingLeft(row))) continue;
          const last = await this.cachedLast(prices, row.symbol);
          if (last === null || row.triggerPrice === null) continue;
          const exitSide = exitSideOf(row);
          const crossed = exitSide === 'sell' ? compare(last, row.triggerPrice) <= 0 : compare(last, row.triggerPrice) >= 0;
          if (!crossed) continue;
          const at = this.deps.now();
          const claim = { firedAt: at, whilePriced: { trigger: row.triggerPrice, limit: row.limitPrice } };
          if (!(await this.deps.store.move(row.id, row.status, 'firing', at, claim))) continue;
          fired += 1;
          await inOrderLane(() => this.fire({ ...row, status: 'firing' }));
        }
      } catch (err) {
        process.stderr.write(
          logLine({
            level: 'warn',
            msg: 'trade.spot_conditional_engine.pass_failed',
            conditional: row.id,
            message: err instanceof Error ? err.message : String(err),
          }),
        );
      }
      if (row.status === 'firing') await this.tellOpen(row);
    }
    await this.tellFailures();
    return { fired };
  }

  /** What this stop was to sell and nobody has bought, never more than the person has, and nothing when it is less than one step. Null: what became of a sale isn't known yet. */
  private async leftWithout(row: SpotConditional): Promise<Amount | null> {
    const sales = await this.salesOf(row);
    if (!sales.every(isSettled)) return null;
    const target =
      row.kind === 'oco' || row.kind === 'bracket' ? ((await this.orderOf(row, this.exitKey(row)))?.order?.filled ?? ZERO) : ZERO;
    const left = sub(sub(row.exitQuantity ?? row.quantity, target), soldBy(sales));
    const { total, lot } = await this.coinOf(row).catch(() => ({ total: left, lot: ZERO }));
    if (compare(left, lot) < 0) return ZERO;
    return compare(total, left) < 0 ? total : left;
  }

  private async tellOpen({ userId, id }: SpotConditional): Promise<void> {
    const { notices, store, now } = this.deps;
    if (!notices || this.toldOpen.has(id)) return;
    try {
      const row = await store.get(userId, id);
      if (row?.status !== 'firing' || exitSideOf(row) !== 'sell' || !row.firedAt || row.triggerPrice === null) return;
      if (now().getTime() - row.firedAt.getTime() < TELL_AFTER_MS) return;
      const left = await this.leftWithout(row);
      if (left === null || left <= ZERO) return;
      await notices.uncovered({
        key: `coin-stop:${id}:open`,
        userId,
        symbol: row.symbol,
        triggerPrice: row.triggerPrice,
        amount: left,
        goesOn: true,
      });
      this.toldOpen.add(id);
    } catch (err) {
      this.untold(id, err);
    }
  }

  private async tellFailures(): Promise<void> {
    const { notices, store, now } = this.deps;
    if (!notices) return;
    for (const row of await store.untoldFailures()) {
      try {
        const { id, userId, symbol, triggerPrice, unprotected } = row;
        if (triggerPrice !== null && unprotected)
          await notices.uncovered({ key: `coin-stop:${id}:ended`, userId, symbol, triggerPrice, amount: unprotected, goesOn: false });
        await store.markTold(id, now());
        this.toldOpen.delete(id);
      } catch (err) {
        this.untold(row.id, err);
      }
    }
  }

  private untold(conditional: string, err: unknown): void {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(logLine({ level: 'warn', msg: 'trade.spot_conditional_engine.notice_unsent', conditional, message }));
  }

  /** A stop that sells and gave up: what it leaves is written down in the same step, so its person hears of it whatever breaks next. */
  private async giveUp(row: SpotConditional, failure: string): Promise<void> {
    const sells = exitSideOf(row) === 'sell';
    const left = sells ? await this.leftWithout(row).catch(() => null) : null;
    const unprotected = sells ? (left ?? row.exitQuantity ?? row.quantity) : null;
    const at = this.deps.now();
    await this.deps.store.move(row.id, 'firing', 'failed', at, { firedAt: at, failure, ...(unprotected ? { unprotected } : {}) });
  }

  private cachedLast(prices: Map<string, Promise<Amount | null>>, symbol: string): Promise<Amount | null> {
    let pending = prices.get(symbol);
    if (!pending) {
      pending = this.lastPrice(symbol).catch((err) => {
        prices.delete(symbol);
        throw err;
      });
      prices.set(symbol, pending);
    }
    return pending;
  }

  async orderOf(row: Pick<SpotConditional, 'userId'>, key: string): Promise<VenueOrderByKey | null> {
    try {
      return await this.deps.door.orderByKey(engineActor(row.userId, 'none'), key);
    } catch (err) {
      if (err instanceof UserVenueDoorError && err.code === 'trade.venue_action_unknown') return null;
      throw err;
    }
  }

  private exitKey(row: SpotConditional) {
    return spotKeys.leg(row, row.kind === 'oto' ? 'close' : 'tp');
  }

  private async takeProfitEnded(row: SpotConditional): Promise<boolean> {
    const tp = await this.orderOf(row, this.exitKey(row));
    const order = tp?.state === 'accepted' ? tp.order : null;
    if (!order || !VENUE_ORDER_FINAL[order.status]) return false;
    const at = this.deps.now();
    if (order.status === 'filled') await this.deps.store.move(row.id, 'open', 'filled', at, { firedAt: at });
    else await this.deps.store.move(row.id, 'open', 'cancelled', at, { cancelReason: 'take_profit_ended' });
    return true;
  }

  private async watchGoodTillDate(row: SpotConditional): Promise<void> {
    const entry = await this.orderOf(row, spotKeys.leg(row, 'entry'));
    const at = this.deps.now();
    if (entry?.state === 'refused') {
      await this.deps.store.move(row.id, 'entry', 'failed', at, {
        failure: `the venue refused the order (${entry.refusal?.detail ?? 'no reason given'})`,
      });
      return;
    }
    const order = entry?.state === 'accepted' ? entry.order : null;
    if (order && VENUE_ORDER_FINAL[order.status]) {
      if (order.status === 'filled') await this.deps.store.move(row.id, 'entry', 'filled', at, { firedAt: at });
      else await this.deps.store.move(row.id, 'entry', 'cancelled', at, { cancelReason: 'ended_on_venue' });
      return;
    }
    if (row.expireAt === null || at.getTime() < row.expireAt.getTime()) return;
    if (await this.deps.store.move(row.id, 'entry', 'cancelling', at, { cancelReason: 'expired' }))
      await this.finishCancel({ ...row, status: 'cancelling', cancelReason: 'expired' });
  }

  private async watchEntry(row: SpotConditional): Promise<void> {
    const entry = await this.orderOf(row, spotKeys.leg(row, 'entry'));
    if (!entry || entry.state === 'not_sent' || entry.state === 'unknown') return;
    const at = this.deps.now();
    if (entry.state === 'refused') {
      await this.deps.store.move(row.id, 'entry', 'failed', at, {
        failure: `the venue refused the entry (${entry.refusal?.detail ?? 'no reason given'}), so no exit was placed`,
      });
      return;
    }
    const order = entry.order;
    if (!order || !VENUE_ORDER_FINAL[order.status]) return;
    const received = await this.received(row, order);
    if (received === ZERO) {
      await this.deps.store.move(row.id, 'entry', 'cancelled', at, { cancelReason: 'entry_filled_nothing' });
      return;
    }
    if (await this.deps.store.move(row.id, 'entry', 'placing', at, { exitQuantity: received }))
      await this.placeExit({ ...row, status: 'placing', exitQuantity: received });
  }

  private async received(row: SpotConditional, order: UserVenueOrder): Promise<Amount> {
    if (order.filled === ZERO) return ZERO;
    const venue = await this.deps.door.venue();
    const account: UserVenueAccount = { venueId: row.venueId, owner: row.owner, subAccount: null };
    const market = (await venue.markets(null)).value.find((m) => m.symbol === row.symbol);
    const lot = market?.lotSize ?? ZERO;
    if (row.side === 'sell') return floorTo(order.filled, lot);
    const base = market?.baseAsset ?? '';
    const since = new Date(row.createdAt.getTime() - 60_000);
    const fees = (await venue.fills(account, since)).value
      .filter((f) => f.venueClientOrderId === order.venueClientOrderId && f.feeAsset === base)
      .reduce((s, f) => add(s, add(f.venueFee, f.builderFee)), ZERO);
    const net = sub(order.filled, fees);
    return compare(net, ZERO) > 0 ? floorTo(net, lot) : ZERO;
  }

  private async placeExit(row: SpotConditional): Promise<void> {
    const size = row.exitQuantity ?? row.quantity;
    const exitSide = exitSideOf(row);
    const price = row.kind === 'oto' ? row.closePrice! : row.takeProfitPrice!;
    const result = await this.sendAsAgent(
      row,
      {
        kind: 'place_order',
        symbol: row.symbol,
        side: exitSide,
        type: 'limit',
        amount: size,
        price,
        timeInForce: 'GTC',
        reduceOnly: false,
        clientOrderKey: this.exitKey(row),
        builderFee: null,
      },
      this.lastLook(row, async () => {
        const now = await this.deps.store.get(row.userId, row.id);
        return now?.status === 'placing' && now.cancelReason === null;
      }),
    );
    const at = this.deps.now();
    if (result.kind === 'pending' || result.kind === 'not_sent') return;
    if (result.kind === 'refused') {
      const failure = `the venue refused the ${row.kind === 'oto' ? 'close' : 'take profit'}: ${result.detail}`;
      // What was bought stands there without its stop. Whoever sets a pair on a coin they own sees the no at once.
      const bare = row.kind === 'bracket' && exitSide === 'sell' ? { unprotected: size } : {};
      if (await this.deps.store.move(row.id, 'placing', 'failed', at, { failure, unlessCancelAsked: true, ...bare })) return;
      if (await this.deps.store.move(row.id, 'placing', 'cancelling', at)) await this.finishCancel({ ...row, status: 'cancelling' });
      return;
    }
    const placed = row.kind === 'oto' ? { firedAt: at } : {};
    if (await this.deps.store.move(row.id, 'placing', row.kind === 'oto' ? 'fired' : 'open', at, { ...placed, unlessCancelAsked: true }))
      return;
    if (await this.deps.store.move(row.id, 'placing', 'cancelling', at)) {
      await this.finishCancel({ ...row, status: 'cancelling' });
      return;
    }
    const now = await this.deps.store.get(row.userId, row.id);
    if ((now?.status === 'cancelling' || now?.status === 'cancelled') && (result.order === null || !VENUE_ORDER_FINAL[result.order.status]))
      await this.cancelOnVenue(row, this.exitKey(row));
  }

  /** What buys can be turned off until it is signed. What sells gets a person out, and only looks whether it is still wanted. */
  private lastLook(row: SpotConditional, isOn: () => Promise<boolean>): LastLook {
    if (exitSideOf(row) !== 'buy') return { beforeSign: isOn, stop: row };
    return { decide: () => this.deps.door.byItself.decide(row.userId, { sender: 'armed_entry', id: row.id }, isOn) };
  }

  private async noLongerBuys(row: SpotConditional): Promise<void> {
    if (exitSideOf(row) === 'buy') await this.deps.door.byItself.off(row.userId, { sender: 'armed_entry', id: row.id });
  }

  private async askCancelWhilePlacing(row: SpotConditional, reason: string): Promise<boolean> {
    if (!(await this.deps.store.move(row.id, 'placing', 'placing', this.deps.now(), { cancelReason: reason }))) return false;
    await this.noLongerBuys(row);
    const held = await this.orderOf(row, this.exitKey(row));
    if (held !== null && held.state !== 'not_sent' && (await this.deps.store.move(row.id, 'placing', 'cancelling', this.deps.now())))
      await this.finishCancel({ ...row, status: 'cancelling', cancelReason: reason });
    return true;
  }

  private async finishCancel(row: SpotConditional): Promise<void> {
    await this.noLongerBuys(row);
    const sales = (await this.salesOf(row)).map(({ stored }) => stored.businessKey);
    const keys = [this.exitKey(row), spotKeys.leg(row, 'entry'), ...sales];
    for (const key of keys) {
      const read = await this.orderOf(row, key);
      if (read?.state === 'not_sent') {
        const withdrawn = await this.deps.door.withdrawUnsent(engineActor(row.userId, 'none'), key);
        if (withdrawn === 'busy' || withdrawn === 'signed') return;
        continue;
      }
      if (!read || read.state !== 'accepted' || !read.order || VENUE_ORDER_FINAL[read.order.status]) {
        if (read && (read.state === 'unknown' || (read.state === 'accepted' && !read.order))) return;
        continue;
      }
      const sent = await this.sendAsAgent(row, { kind: 'cancel_order', symbol: row.symbol, clientOrderKey: key });
      if (sent.kind === 'pending' || sent.kind === 'not_sent') return;
      if (sent.kind === 'refused') {
        const again = await this.orderOf(row, key);
        if (!again || again.state !== 'accepted' || !again.order || !VENUE_ORDER_FINAL[again.order.status]) return;
      }
    }
    await this.deps.store.move(row.id, 'cancelling', row.cancelReason === 'expired' ? 'expired' : 'cancelled', this.deps.now());
  }

  private async cancelOnVenue(row: SpotConditional, key: string): Promise<boolean> {
    const result = await this.sendAsAgent(row, { kind: 'cancel_order', symbol: row.symbol, clientOrderKey: key });
    if (result.kind === 'pending' || result.kind === 'not_sent') return false;
    if (result.kind === 'refused') {
      const again = await this.orderOf(row, key);
      return Boolean(
        !again || again.state === 'refused' || (again.state === 'accepted' && again.order && VENUE_ORDER_FINAL[again.order.status]),
      );
    }
    return true;
  }

  /** Each sale of this stop so far, the first one first, and what became of it. */
  private async salesOf(row: SpotConditional): Promise<readonly Sale[]> {
    const actor = engineActor(row.userId, 'none');
    const first = await this.deps.door.stored(actor, spotKeys.fire(row));
    if (!first) return [];
    const later = exitSideOf(row) === 'sell' ? await this.deps.door.storedByPrefix(actor, `${spotKeys.fire(row)}:try:`) : [];
    const all = [first, ...later]
      .flatMap((stored) => ((n) => (n === null ? [] : [{ n, stored }]))(spotKeys.saleNumber(row, stored.businessKey)))
      .sort((x, y) => x.n - y.n);
    return mapBounded(all, SPOT_VIEW_CONCURRENCY, async (one) => ({
      ...one,
      read: await this.deps.door.orderByKey(actor, one.stored.businessKey),
    }));
  }

  /**
   * What a stop that sells needs now, after its last sale. `same`: nobody knows yet that it arrived, so it goes again under its own key. `next`: that one
   * is settled and left something, so the rest goes at the price of now.
   */
  private async afterSale(
    row: SpotConditional,
    sales: readonly Sale[],
    last: Sale,
  ): Promise<'same' | 'next' | 'wait' | 'sold' | { readonly ends: string; readonly tooSmall?: boolean }> {
    const { read, stored } = last;
    const now = this.deps.now();
    if (read.state === 'unknown') return 'same';
    if (read.state === 'not_sent') {
      if (now.getTime() - stored.createdAt.getTime() < SELL_AGAIN_MS) return 'same';
      const withdrawn = await this.deps.door.withdrawUnsent(engineActor(row.userId, 'none'), stored.businessKey);
      return withdrawn === 'busy' || withdrawn === 'signed' ? 'wait' : 'next';
    }
    const { order, refusal } = read;
    if (read.state === 'accepted') {
      if (!order || !VENUE_ORDER_FINAL[order.status]) return 'wait';
      if (compare(order.filled, order.amount) >= 0) return 'sold';
    }
    const detail = refusal?.detail ?? `the venue filled nothing of the order our engine sent (${order?.status ?? 'no answer'})`;
    if (refusal && !passes(refusal.code)) return { ends: detail, tooSmall: refusal.code === 'order_below_venue_min' };
    if (order && order.filled !== ZERO) {
      if (now.getTime() - answeredAt(last).getTime() >= SELL_AGAIN_MS) return 'next';
      const { intent } = stored.prepared;
      const price = await this.lastPrice(row.symbol);
      return price !== null && intent.kind === 'place_order' && compare(price, intent.price) < 0 ? 'next' : 'wait';
    }
    const missed = missedOf(sales);
    const again = missed ? tryAgain(missed, now) : 'now';
    return again === 'over' ? { ends: detail } : again === 'now' ? 'next' : 'wait';
  }

  /** The person has nothing of the coin any more, so this stop is done. It never waits to sell what they buy next. */
  private async endEmpty(row: SpotConditional): Promise<void> {
    const sales = await this.salesOf(row);
    // Its own sale may be what took the coin, and nobody has read that yet.
    if (!sales.every(isSettled)) return;
    const at = this.deps.now();
    if (soldBy(sales) === ZERO) await this.deps.store.move(row.id, 'firing', 'cancelled', at, { cancelReason: 'nothing_left' });
    else await this.deps.store.move(row.id, 'firing', 'fired', at, { firedAt: at });
  }

  private async fire(row: SpotConditional): Promise<void> {
    const sells = exitSideOf(row) === 'sell';
    const sales = await this.salesOf(row);
    const last = sales.at(-1);
    // An order at a limit waits at the exchange once that has taken it. One that buys is sent once.
    if (last && (row.limitPrice !== null || !sells) && last.read.state === 'accepted' && last.read.order)
      return this.settle(row, last.read.order, null);
    if (last && !sells && last.read.state === 'refused')
      return this.settle(row, null, last.read.refusal?.detail ?? 'the venue refused the order');
    const sold = soldBy(sales);
    const after = last && sells ? await this.afterSale(row, sales, last) : null;
    if (after === 'wait') {
      if ((await this.coinOf(row)).total === ZERO) await this.endEmpty(row);
      return;
    }
    if (after === 'sold') return this.settle(row, last?.read.order ?? null, null);
    const isNew = last === undefined || after === 'next';
    const key = last ? spotKeys.sale(row, last.n + (isNew ? 1 : 0)) : spotKeys.fire(row);
    let size = row.quantity;
    const exitSide = exitSideOf(row);
    /** What was sold before counts, and is said. */
    const ends = async (why: string, tooSmall = false): Promise<void> => {
      if (sold === ZERO) return this.settle(row, null, why);
      const words = `it sold ${formatAmount(sold)} of ${formatAmount(size)}, and the rest did not sell: ${why}`;
      if (!tooSmall) return this.giveUp(row, words);
      const at = this.deps.now();
      await this.deps.store.move(row.id, 'firing', 'fired', at, { firedAt: at, failure: words });
    };
    if (after !== null && typeof after === 'object') {
      size = row.exitQuantity ?? row.quantity;
      return ends(after.ends, after.tooSmall);
    }
    if (row.kind === 'oco' || row.kind === 'bracket') {
      const tpKey = this.exitKey(row);
      const tp = await this.orderOf(row, tpKey);
      if (tp?.state === 'not_sent') {
        const withdrawn = await this.deps.door.withdrawUnsent(engineActor(row.userId, 'none'), tpKey);
        if (withdrawn === 'busy' || withdrawn === 'signed') return;
      } else if (tp?.state === 'unknown' || (tp?.state === 'accepted' && !tp.order)) {
        return;
      } else if (tp?.state === 'accepted' && tp.order && !VENUE_ORDER_FINAL[tp.order.status]) {
        const refusal = await this.ownFinalRefusal(row, exitSide, row.exitQuantity ?? row.quantity);
        // Nobody buys at this moment: its target stays until the stop can sell.
        if (refusal === NO_BID) return;
        if (refusal !== null) return this.settle(row, null, `${refusal}; the take profit was left resting`);
        this.requireSeed();
        const venue = await this.deps.door.venue();
        const { kind } = await this.agentOf(row.userId, row.owner);
        const canCancel = await this.keys.signingKeyFor(
          { userId: row.userId, venueId: venue.venue.id, owner: row.owner, kind },
          { venue, allowStoppedForCancel: true },
        );
        if (!canCancel)
          return this.settle(row, null, 'your spot-order agent permission has expired or was removed; the take profit was left resting');
        if (!(await this.cancelOnVenue(row, tpKey))) return;
      }
      const after = await this.orderOf(row, tpKey);
      if (after?.state === 'unknown' || after?.state === 'not_sent') return;
      if (after?.state === 'accepted' && (!after.order || !VENUE_ORDER_FINAL[after.order.status])) return;
      const tpFilled = after?.state === 'accepted' && after.order ? after.order.filled : ZERO;
      size = sub(row.exitQuantity ?? row.quantity, tpFilled);
      if (compare(size, ZERO) <= 0) {
        await this.deps.store.move(row.id, 'firing', 'filled', this.deps.now(), { firedAt: this.deps.now() });
        return;
      }
    }
    let amount = sub(size, sold);
    // Once the sale was prepared its size stands: what is free now may already be less because it went through.
    if (exitSide === 'sell' && isNew) {
      const room = await this.makeRoom(row, amount);
      if (room.is === 'wait') return;
      if (room.is === 'nothing') return this.endEmpty(row);
      if (room.is === 'no') return ends(room.why);
      const { free, lot } = await this.coinOf(row);
      if (free === ZERO) return;
      // A buyer may have taken an uneven part, and the exchange takes only whole steps. What is less than one step can't be sold.
      amount = floorTo(compare(free, amount) < 0 ? free : amount, lot);
      if (amount === ZERO) return this.settle(row, sales.findLast(({ read }) => read.order?.filled)?.read.order ?? null, null);
    }
    const limit = row.limitPrice;
    const intent: PlaceUserOrderIntent = {
      kind: 'place_order',
      symbol: row.symbol,
      side: exitSide,
      type: limit === null ? 'market' : 'limit',
      amount,
      price: limit ?? ZERO,
      timeInForce: limit === null ? 'IOC' : 'GTC',
      reduceOnly: false,
      clientOrderKey: key,
      builderFee: null,
    };
    const isOn = async () => (await this.deps.store.get(row.userId, row.id))?.status === 'firing';
    const result = await this.sendAsAgent(row, intent, this.lastLook(row, isOn));
    if (result.kind === 'pending' || result.kind === 'not_sent') return;
    if (result.kind === 'refused') {
      // A no that passes is judged at the next pass, with all sales before it. What was refused before it was sent left no sale to judge.
      if (sells && result.code && (result.sent ? passes : passesUnsent)(result.code)) return;
      return ends(result.detail, result.code === 'order_below_venue_min');
    }
    if (sells && limit === null && (!result.order || compare(result.order.filled, result.order.amount) < 0)) return;
    return this.settle(row, result.order, null);
  }

  private async coinOf(row: SpotConditional): Promise<{ readonly free: Amount; readonly total: Amount; readonly lot: Amount }> {
    const venue = await this.deps.door.venue();
    const market = (await venue.markets(null)).value.find((m) => m.symbol === row.symbol);
    if (!market) throw new Error(`${row.symbol} is not listed on the venue right now`);
    const held = (await venue.balances({ venueId: row.venueId, owner: row.owner, subAccount: null })).value.find(
      (b) => b.asset === market.baseAsset,
    );
    const lot = market.lotSize;
    return { free: floorTo(held?.free ?? ZERO, lot), total: floorTo(held?.total ?? ZERO, lot), lot };
  }

  /** The coin that other live pairs of a stop and a target hold in their take profits: each sells its own part, so nothing else touches it. */
  private async inPairs({
    id: but,
    userId,
    owner,
    symbol,
  }: Pick<SpotConditional, 'userId' | 'owner' | 'symbol'> & { readonly id: string | null }): Promise<ReadonlyMap<string, Amount>> {
    const held = new Map<string, Amount>();
    for (const row of await this.deps.store.listForOwner(userId, owner)) {
      if (row.id === but || row.symbol !== symbol || !LIVE.includes(row.status) || (row.kind !== 'oco' && row.kind !== 'bracket')) continue;
      const order = (await this.orderOf(row, this.exitKey(row)))?.order;
      if (order?.venueClientOrderId && order.side === 'sell' && !VENUE_ORDER_FINAL[order.status])
        held.set(order.venueClientOrderId.toLowerCase(), order.remaining);
    }
    return held;
  }

  /**
   * What a stop that fires can sell: never more than the person still has of the coin. Their own sales that wait at a better price hold
   * it, so as many of those as it takes are taken down first, the furthest one first. None is touched before it is known that the stop's
   * own sale may go out, and none that belongs to another stop.
   */
  private async makeRoom(
    row: SpotConditional,
    wanted: Amount,
  ): Promise<{ readonly is: 'sell' | 'wait' | 'nothing' } | { readonly is: 'no'; readonly why: string }> {
    const enough = (free: Amount) => compare(free, wanted) >= 0;
    const coin = await this.coinOf(row);
    if (enough(coin.free)) return { is: 'sell' };
    if (coin.total === ZERO) return { is: 'nothing' };
    if (compare(coin.total, coin.free) <= 0) return { is: 'sell' };
    const venue = await this.deps.door.venue();
    const pairs = await this.inPairs(row);
    const resting = (await venue.openOrders({ venueId: row.venueId, owner: row.owner, subAccount: null })).value
      .filter((o) => o.symbol === row.symbol && o.side === 'sell' && !VENUE_ORDER_FINAL[o.status])
      .sort((x, y) => compare(y.price, x.price))
      .flatMap(({ venueClientOrderId: id }) => (id === null || pairs.has(id.toLowerCase()) ? [] : [id]));
    if (resting.length > 0) {
      const barred = await this.mayPlace(row, row);
      const why = 'detail' in barred ? barred.detail : await this.ownFinalRefusal(row, 'sell', wanted);
      if (why === NO_BID) return { is: 'wait' };
      if (why !== null) return { is: 'no', why: `${why}; your sales that wait were left as they are` };
    }
    const held = this.heldUp.get(row.id);
    if (held && tryAgain(held, this.deps.now()) === 'wait') return { is: 'wait' };
    let free = coin.free;
    for (const venueClientOrderId of resting) {
      const gone = await this.sendAsAgent(row, {
        kind: 'cancel_orders',
        orders: [{ symbol: row.symbol, venueClientOrderId }],
        actionKey: spotKeys.frees(row, venueClientOrderId),
      });
      if (gone.kind === 'pending' || gone.kind === 'not_sent') return { is: 'wait' };
      if (gone.kind === 'refused' && gone.code && passes(gone.code)) {
        const at = this.deps.now();
        this.heldUp.set(row.id, { times: (held?.times ?? 0) + 1, since: held?.since ?? at, last: at });
        return { is: 'wait' };
      }
      // Any other refusal means that it filled or went meanwhile, or can't be taken down: then what is free now decides.
      free = (await this.coinOf(row)).free;
      if (enough(free)) break;
    }
    this.heldUp.delete(row.id);
    return free === ZERO ? { is: 'no', why: 'other orders still hold all of the coin, so there was nothing free to sell' } : { is: 'sell' };
  }

  /** The person sold the coin another way, so its stop would only wait to sell what they buy next. Two looks have to say so. */
  private async nothingLeft(row: SpotConditional): Promise<boolean> {
    if (row.side !== 'sell') return false;
    const now = this.deps.now().getTime();
    const last = this.looked.get(row.id) ?? { at: row.createdAt.getTime(), empty: false };
    if (now - last.at < LEFT_LOOK_MS) return false;
    const empty = (await this.coinOf(row)).total === ZERO;
    this.looked.set(row.id, { at: now, empty });
    if (!empty || !last.empty) return false;
    this.looked.delete(row.id);
    return this.deps.store.move(row.id, 'armed', 'cancelled', this.deps.now(), { cancelReason: 'nothing_left' });
  }

  private async ownFinalRefusal(row: SpotConditional, side: 'buy' | 'sell', amount: Amount): Promise<string | typeof NO_BID | null> {
    try {
      const limit = row.limitPrice;
      await this.deps.door.admitNewOrder({
        kind: 'place_order',
        symbol: row.symbol,
        side,
        type: limit === null ? 'market' : 'limit',
        amount,
        price: limit ?? (await this.deps.door.marketWorstPrice(row.symbol, side)),
        timeInForce: limit === null ? 'IOC' : 'GTC',
        reduceOnly: false,
        clientOrderKey: spotKeys.fire(row),
        builderFee: null,
      });
      return null;
    } catch (err) {
      if (side === 'sell' && noReferencePrice(err)) return NO_BID;
      const refusal = finalOrderRefusal(err);
      if (refusal !== null) return refusal;
      throw err;
    }
  }

  private async settle(row: SpotConditional, order: UserVenueOrder | null, refusal: string | null): Promise<void> {
    const at = this.deps.now();
    if (order && (order.filled !== ZERO || (order.type === 'limit' && !VENUE_ORDER_FINAL[order.status]) || order.status === 'filled')) {
      await this.deps.store.move(row.id, 'firing', 'fired', at, { firedAt: at });
      return;
    }
    const failure = refusal ?? `the venue filled nothing of the order our engine sent (${order?.status ?? 'no answer'})`;
    await this.giveUp(row, failure);
  }

  /** Whether our engine may send an order for this person now, and with which level. */
  private async mayPlace(
    row: Pick<SpotConditional, 'userId' | 'region'>,
    stop?: SpotConditional,
  ): Promise<{ readonly tier: Principal['tier'] } | { readonly detail: string }> {
    if (!this.deps.liveTier) throw new Error('the verification level cannot be read here, so our engine sends no order');
    if (!this.deps.freeze) throw new Error('the account freeze cannot be read here, so our engine sends no order');
    const tier = await this.deps.liveTier(row.userId);
    const since = await this.deps.freeze.since(row.userId);
    if (since !== null && !(stop && staysInFreeze(stop, since))) return { detail: 'your account is frozen, so our engine sent no order' };
    try {
      assertPlaceEligible({ tier, region: row.region });
    } catch (err) {
      if (err instanceof AuthError) return { detail: `your verification level no longer allows an order (${err.message})` };
      if (err instanceof JurisdictionError)
        return { detail: `trading is no longer allowed for this account (${err.message}), so nothing was sent` };
      throw err;
    }
    return { tier };
  }

  /** Asked by the door at each step, of the stop as it is stored then: a yes from before counts for nothing. */
  private async sellsInFreeze(stop: SpotConditional, action: Pick<PreparedVenueAction, 'account' | 'intent'>): Promise<boolean> {
    const [row, since] = await Promise.all([this.deps.store.get(stop.userId, stop.id), this.deps.freeze?.since(stop.userId)]);
    return !!row && !!since && isItsSale(row, action) && staysInFreeze(row, since);
  }

  async sendAsAgent(
    row: Pick<SpotConditional, 'userId' | 'owner' | 'region'>,
    intent:
      | PlaceUserOrderIntent
      | PlaceUserOrdersIntent
      | { kind: 'cancel_order'; symbol: string; clientOrderKey: string }
      | (CancelUserOrdersIntent & { readonly actionKey: string }),
    opts: LastLook = {},
  ): Promise<AgentSend> {
    let tier: Principal['tier'] = 'none';
    const places = intent.kind === 'place_order' || intent.kind === 'place_orders';
    if (places) {
      const may = await this.mayPlace(row, opts.stop);
      if ('detail' in may) return { kind: 'refused', detail: may.detail };
      tier = may.tier;
    }
    const { stop } = opts;
    const caller: DoorCaller = stop ? { inFreeze: (action) => this.sellsInFreeze(stop, action) } : {};
    const actor = engineActor(row.userId, tier);
    this.requireSeed();
    const venue = await this.deps.door.venue();
    const { kind } = await this.agentOf(row.userId, row.owner);
    const signing = await this.keys.signingKeyFor(
      { userId: row.userId, venueId: venue.venue.id, owner: row.owner, kind },
      { venue, allowStoppedForCancel: !places, ...(stop ? { afterFreeze: (at) => staysInFreeze(stop, at) } : {}) },
    );
    if (!signing) {
      return {
        kind: 'refused',
        detail: !places
          ? 'no spot-order agent key is available to cancel this order'
          : 'your spot-order agent permission has been stopped or expired, so our engine sent no order',
      };
    }
    const { signer, key: activeKey } = signing;
    const key =
      intent.kind === 'cancel_orders' || intent.kind === 'place_orders'
        ? intent.actionKey
        : intent.kind === 'cancel_order'
          ? `cancel:${intent.clientOrderKey}`
          : intent.clientOrderKey;
    let stored = await this.deps.door.stored(actor, key);
    if (stored && (intent.kind === 'cancel_order' || intent.kind === 'cancel_orders')) {
      const prefix = `${key}:retry:`;
      let latestN = 1;
      for (const retry of await this.deps.door.storedByPrefix(actor, prefix)) {
        const n = Number(retry.businessKey.slice(prefix.length));
        if (Number.isInteger(n) && n > latestN) {
          stored = retry;
          latestN = n;
        }
      }
    }
    const reusable =
      stored !== null &&
      !((intent.kind === 'cancel_order' || intent.kind === 'cancel_orders') && stored.lastOutcome?.definite && !stored.lastOutcome.accepted)
        ? stored
        : null;
    let answer: Pick<PreparedAnswer, 'actionKey' | 'prepared' | 'signed' | 'lastOutcome'>;
    try {
      answer = reusable
        ? {
            actionKey: reusable.businessKey,
            prepared: reusable.prepared,
            signed: reusable.signature !== null,
            lastOutcome: reusable.lastOutcome,
          }
        : await this.deps.door.prepare(
            actor,
            {
              owner: row.owner,
              signer: { role: 'agent', address: activeKey.agentAddress },
              ...(intent.kind === 'cancel_orders'
                ? { intent: { kind: intent.kind, orders: intent.orders }, actionKey: key }
                : {
                    intent:
                      intent.kind === 'place_order'
                        ? await this.priced(intent, opts)
                        : intent.kind === 'place_orders'
                          ? { ...intent, orders: await Promise.all(intent.orders.map((order) => this.priced(order, opts))) }
                          : intent,
                  }),
            },
            caller,
          );
    } catch (err) {
      if (err instanceof AuthError)
        return { kind: 'refused', detail: `your verification level no longer allows an order (${err.message})` };
      if (err instanceof VenueRefusalError)
        return venueNotAsked(err)
          ? { kind: 'not_sent', detail: err.refusal.detail }
          : { kind: 'refused', detail: err.refusal.detail, code: err.refusal.code };
      // A stop that sells waits for somebody who buys.
      if (stop && noReferencePrice(err)) return { kind: 'not_sent', detail: err.message };
      const final = finalOrderRefusal(err);
      if (final !== null) return { kind: 'refused', detail: final };
      throw err;
    }
    if (answer.lastOutcome?.definite) return outcomeOf(answer.lastOutcome);
    const sentBy = answer.signed ? null : await opts.decide?.();
    if (!answer.signed && (sentBy === null || (opts.beforeSign && !(await opts.beforeSign()))))
      return { kind: 'refused', detail: 'it was cancelled before it was sent, so our engine sent nothing' };
    const signature = await signer.signTypedData(answer.prepared.typedData as TypedDataDefinition);
    let outcome: VenueSubmitOutcome;
    try {
      outcome = (
        await this.deps.door.submit(
          actor,
          answer.actionKey,
          { digest: answer.prepared.digest, signature, signedBy: activeKey.agentAddress },
          { ...caller, ...(sentBy ? { sentBy } : {}) },
        )
      ).outcome;
    } catch (err) {
      if (err instanceof VenueRefusalError)
        return venueNotAsked(err)
          ? { kind: 'not_sent', detail: err.refusal.detail }
          : { kind: 'refused', detail: err.refusal.detail, code: err.refusal.code };
      // A stop that sells waits for somebody who buys.
      if (stop && noReferencePrice(err)) return { kind: 'not_sent', detail: err.message };
      const final = finalOrderRefusal(err);
      if (final !== null) return { kind: 'refused', detail: final };
      throw err;
    }
    return outcomeOf(outcome);
  }

  /** An order at the market is sent with the worst price it may take now. */
  private async priced(order: PlaceUserOrderIntent, { tighterBps }: LastLook): Promise<PlaceUserOrderIntent> {
    if (order.type !== 'market' || order.price !== ZERO) return order;
    return { ...order, price: await this.deps.door.marketWorstPrice(order.symbol, order.side, tighterBps) };
  }

  private async view(row: SpotConditional, prices: Map<string, Promise<Amount | null>>): Promise<SpotConditionalView> {
    const live = LIVE.includes(row.status);
    const exitSide = exitSideOf(row);
    const hasEngineLeg = row.kind === 'stop_limit' || row.kind === 'stop_market' || row.kind === 'oco' || row.kind === 'bracket';
    const needFire = hasEngineLeg && (row.status === 'fired' || row.status === 'failed' || row.status === 'firing');
    const needEntry = ENTRY_KINDS.has(row.kind);
    const needTp = row.kind === 'oco' || row.kind === 'bracket';
    const needClose = row.kind === 'oto';
    const [last, fireRead, entryRead, tpRead, closeRead] = await Promise.all([
      live ? this.cachedLast(prices, row.symbol) : Promise.resolve(null),
      needFire ? this.salesOf(row).then(inAll, () => null) : Promise.resolve(null),
      needEntry ? this.orderOf(row, spotKeys.leg(row, 'entry')).catch(() => null) : Promise.resolve(null),
      needTp ? this.orderOf(row, spotKeys.leg(row, 'tp')).catch(() => null) : Promise.resolve(null),
      needClose ? this.orderOf(row, spotKeys.leg(row, 'close')).catch(() => null) : Promise.resolve(null),
    ]);
    const legs: SpotLegView[] = [];
    const pushVenueLeg = (leg: {
      role: SpotLegRole;
      key: string;
      side: 'buy' | 'sell';
      price: Amount;
      size: Amount;
      signedBy: 'wallet' | 'agent';
      linkedTo: SpotLegRole | null;
      read: VenueOrderByKey | null;
    }) => {
      const { role, key, side, price, size, signedBy, linkedTo, read } = leg;
      const order = read?.state === 'accepted' ? read.order : null;
      const status: SpotLegStatus = order
        ? legStatusOf(order)
        : read?.state === 'refused'
          ? 'failed'
          : row.status === 'cancelled' || row.status === 'failed' || row.status === 'expired'
            ? 'cancelled'
            : 'waiting';
      legs.push({
        role,
        side,
        type: 'limit',
        price: formatAmount(price),
        triggerPrice: null,
        quantity: formatAmount(size),
        restsOn: 'venue',
        signedBy,
        status,
        orderKey: key,
        venueClientOrderId: order?.venueClientOrderId ?? read?.venueClientOrderId ?? null,
        filled: order ? formatAmount(order.filled) : null,
        locked: order ? formatAmount(order.locked) : null,
        lockedAsset: order?.lockedAsset ?? null,
        linkedTo,
      });
      return order;
    };
    const pushEngineLeg = (role: SpotLegRole, size: Amount, sent: VenueOrderByKey | null) => {
      const order = sent?.state === 'accepted' ? sent.order : null;
      const status: SpotLegStatus =
        row.status === 'armed' || row.status === 'open'
          ? 'armed'
          : row.status === 'firing'
            ? 'triggered'
            : row.status === 'fired'
              ? order
                ? legStatusOf(order)
                : 'filled'
              : row.status === 'failed'
                ? 'failed'
                : row.status === 'entry' || row.status === 'placing'
                  ? 'waiting'
                  : 'cancelled';
      legs.push({
        role,
        side: exitSide,
        type: row.limitPrice === null ? 'market' : 'limit',
        price: fmt(row.limitPrice),
        triggerPrice: fmt(row.triggerPrice),
        quantity: formatAmount(size),
        restsOn: 'engine',
        signedBy: 'agent',
        status,
        orderKey: order && sent ? sent.actionKey : null,
        venueClientOrderId: order?.venueClientOrderId ?? null,
        filled: order ? formatAmount(order.filled) : null,
        locked: order ? formatAmount(order.locked) : null,
        lockedAsset: order?.lockedAsset ?? null,
        linkedTo: role === 'stop_loss' ? 'take_profit' : null,
      });
    };
    if (row.kind === 'stop_limit' || row.kind === 'stop_market') pushEngineLeg('stop', row.quantity, fireRead);
    if (needEntry && row.entryPrice !== null) {
      pushVenueLeg({
        role: 'entry',
        key: spotKeys.leg(row, 'entry'),
        side: row.side,
        price: row.entryPrice,
        size: row.quantity,
        signedBy: 'wallet',
        linkedTo: null,
        read: entryRead,
      });
    }
    if (needTp && row.takeProfitPrice !== null) {
      const size = row.exitQuantity ?? row.quantity;
      const tp = pushVenueLeg({
        role: 'take_profit',
        key: spotKeys.leg(row, 'tp'),
        side: exitSide,
        price: row.takeProfitPrice,
        size,
        signedBy: 'agent',
        linkedTo: row.kind === 'bracket' ? 'entry' : null,
        read: tpRead,
      });
      pushEngineLeg('stop_loss', tp ? sub(size, tp.filled) : size, fireRead);
    }
    if (needClose && row.closePrice !== null) {
      pushVenueLeg({
        role: 'close',
        key: spotKeys.leg(row, 'close'),
        side: exitSide,
        price: row.closePrice,
        size: row.exitQuantity ?? row.quantity,
        signedBy: 'agent',
        linkedTo: 'entry',
        read: closeRead,
      });
    }
    return {
      id: row.id,
      clientOrderId: row.clientKey,
      kind: row.kind,
      symbol: row.symbol,
      side: row.side,
      quantity: formatAmount(row.quantity),
      status: row.status === 'placing' && row.cancelReason !== null ? 'cancelling' : row.status,
      restsOn: 'engine',
      label: SPOT_ENGINE_LABEL,
      agentPermission: { agentAddress: row.agentAddress },
      triggerSource: 'last',
      triggerPrice: fmt(row.triggerPrice),
      limitPrice: fmt(row.limitPrice),
      takeProfitPrice: fmt(row.takeProfitPrice),
      entryPrice: fmt(row.entryPrice),
      entryTif: row.entryTif,
      closePrice: fmt(row.closePrice),
      exitQuantity: fmt(row.exitQuantity),
      expireAt: row.expireAt?.toISOString() ?? null,
      referencePrice: fmt(last),
      failure: row.failure,
      cancelReason: row.cancelReason,
      createdAt: row.createdAt.toISOString(),
      legs,
    };
  }
}

function legStatusOf(order: UserVenueOrder): SpotLegStatus {
  if (order.status === 'filled') return 'filled';
  if (VENUE_ORDER_FINAL[order.status]) return order.filled !== ZERO ? 'partially_filled' : 'cancelled';
  return order.filled !== ZERO ? 'partially_filled' : 'open';
}

/** One sale of a stop: the first, or a later one for what was left. */
interface Sale {
  readonly n: number;
  readonly stored: StoredVenueAction;
  readonly read: VenueOrderByKey;
}
/** So long after a sale that left something the next one waits, so that the book fills up again. Once others trade below what it took, it doesn't wait. */
const SELL_AGAIN_MS = 15_000;
/** Nobody buys at this moment. */
const NO_BID = Symbol('no bid');
const isSettled = ({ read }: Sale): boolean =>
  read.state === 'refused' || (read.state === 'accepted' && read.order !== null && VENUE_ORDER_FINAL[read.order.status]);
/** By our own clock: the exchange's may run ahead or behind. */
const answeredAt = ({ stored }: Sale): Date => stored.sentAt ?? stored.createdAt;
/** The sales since the last one that sold anything. One that never left says nothing about the exchange, so it doesn't count. */
function missedOf(sales: readonly Sale[]): Missed | null {
  const from = sales.findLastIndex(({ read }) => (read.order?.filled ?? ZERO) !== ZERO) + 1;
  const missed = sales.slice(from).filter(({ read }) => read.refusal?.code !== 'never_sent');
  const [first, last] = [missed[0], missed.at(-1)];
  if (!first || !last) return null;
  return {
    times: missed.length,
    since: answeredAt(first),
    last: answeredAt(last),
    retryAfterSeconds: last.read.refusal?.retryAfterSeconds,
  };
}
const soldBy = (sales: readonly Sale[]): Amount =>
  sales.reduce((sum, { read }) => (read.state === 'accepted' && read.order ? add(sum, read.order.filled) : sum), ZERO);
/** All sales of a stop as the one order that it is for a person: what they sold together, and where the last of them stands. */
function inAll(sales: readonly Sale[]): VenueOrderByKey | null {
  const { read } = sales.findLast((one) => one.read.order !== null) ?? sales.at(-1) ?? {};
  return read?.order ? { ...read, order: { ...read.order, filled: soldBy(sales) } } : (read ?? null);
}

const SPOT_VIEW_CONCURRENCY = 8;

async function mapBounded<T, R>(items: readonly T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  if (items.length === 0) return [];
  const results: R[] = Array.from({ length: items.length });
  const entries = items.entries();
  let failed = false;
  const worker = async () => {
    for (const [index, item] of entries) {
      if (failed) return;
      try {
        results[index] = await fn(item);
      } catch (err) {
        failed = true;
        throw err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

function outcomeOf(
  outcome: VenueSubmitOutcome,
):
  | { kind: 'done'; order: UserVenueOrder | null; bare?: string }
  | { kind: 'refused'; detail: string; code: VenueRefusalCode; sent: true }
  | { kind: 'pending' } {
  if (!outcome.definite) return { kind: 'pending' };
  if (!outcome.accepted) return { kind: 'refused', detail: outcome.refusal.detail, code: outcome.refusal.code, sent: true };
  const [entry, ...exits] = outcome.legs ?? [];
  if (entry) {
    if (!entry.accepted) return { kind: 'refused', detail: entry.refusal.detail, code: entry.refusal.code, sent: true };
    // After a lost answer the exchange may still list a stop that it refused.
    const gone = exits.find((one) => !one.accepted || one.order?.status === 'rejected');
    return {
      kind: 'done',
      order: entry.order ?? null,
      ...(gone ? { bare: gone.accepted ? 'the exchange refused its stop' : gone.refusal.detail } : {}),
    };
  }
  return { kind: 'done', order: outcome.order ?? null };
}
