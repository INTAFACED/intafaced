import { randomUUID } from 'node:crypto';
import type { TypedDataDefinition } from 'viem';
import type { PrivateKeyAccount } from 'viem/accounts';
import { add, compare, formatAmount, max, min, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { AuthError, refuseKeys, type Principal } from '@intafaced/auth';
import { JurisdictionError } from '@intafaced/contracts/trpc';
import { sleep } from '@intafaced/contracts/sleep';
import { onlyThePersonLoosens } from '@intafaced/contracts/trpc';
import { movedLimitPrice } from '@intafaced/contracts/venue-price';
import type { AccountFreezeRead } from '../quant/live-run/ports.js';
import { assertPlaceEligible } from '../spot/place-eligibility.js';
import {
  VENUE_ORDER_FINAL,
  VenueRefusalError,
  type PreparedVenueAction,
  type PlaceUserOrderIntent,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueFill,
  type UserVenueMarket,
  type UserVenueOrder,
  type UserVenuePosition,
  type VenueRefusal,
  type VenueSignature,
  type VenueTrail,
  type VenueTrigger,
  exitProtectsNow,
  openingFeesOf,
  trailedPrice,
  trailsStops,
  venueClientOrderId,
} from '@intafaced/venue-contracts';
import { feeAdjustedBreakeven } from './breakeven.js';
import { requireCloseSlippageBps, stopWorstPrice } from './close-slippage.js';
import type { UncoveredNotices } from './uncovered-notice.js';
import { passes, passesUnsent, tryAgain, venueNotAsked, type Missed } from './door-refusal.js';
import type { PartsCover, VenueEntryExits } from './entry-exits.js';
import { floorTo } from './floor-to.js';
import type { EngineProtection, EngineProtectionStore } from './protection-store.js';
import { freezePrincipal } from './self-freeze.js';
import type { ServerAgentKeyStore } from './server-agent-keys.js';
import { isVenueAwayError } from './venue-capabilities.js';
import { VenueBotRuntime, type AgentUse } from './venue-bot-runtime.js';
import { inOrderLane } from './venue-lane.js';
import { listNaming } from './whole-list.js';
import { inPlaceOf } from './stops-by-key.js';
import {
  assertTradingLevel,
  type PreparedAnswer,
  type UserVenueDoor,
  UserVenueDoorError,
  type VenueOrderByKey,
  goesBy,
} from './user-venue-door.js';
import type { StoredVenueAction } from './prepared-action-store.js';
import { agentSignerOf, orderSigner } from './request-signer.js';

export type ProtectionKind = 'take_profit' | 'take_profit_limit' | 'stop_loss' | 'stop_market' | 'stop_limit' | 'trailing_stop';

const roleOf = (kind: ProtectionKind): 'take_profit' | 'stop_loss' =>
  kind === 'take_profit' || kind === 'take_profit_limit' ? 'take_profit' : 'stop_loss';
const atLimit = (kind: ProtectionKind): boolean => kind === 'stop_limit' || kind === 'take_profit_limit';
export type ProtectionSource = 'mark' | 'last' | 'index';

export type ProtectionErrorCode =
  | 'trade.protection_request_invalid'
  | 'trade.conditional_field_unsupported'
  | 'trade.conditional_would_increase'
  | 'trade.protection_above_position'
  | 'trade.protection_above_entry_fill'
  | 'trade.attached_entry_unfilled'
  | 'trade.protection_wrong_side'
  | 'trade.trigger_source_unset'
  | 'trade.protection_agent_unapproved'
  | 'trade.protection_agent_key_unset'
  | 'trade.protection_unknown'
  | 'trade.protection_final'
  | 'trade.breakeven_no_position'
  | 'trade.breakeven_fees_unknown'
  | 'trade.breakeven_history_short'
  | 'trade.breakeven_foreign_stop'
  | 'trade.trigger_move_not_offered'
  | 'trade.trigger_not_resting'
  | 'trade.account_frozen_self'
  | 'trade.freeze_unavailable';

export class ProtectionError extends Error {
  constructor(
    readonly code: ProtectionErrorCode,
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ProtectionError';
  }
}

const FIELDS: Readonly<Record<ProtectionKind, readonly ('triggerPrice' | 'limitPrice' | 'trailingDistance')[]>> = {
  take_profit: ['triggerPrice'],
  take_profit_limit: ['triggerPrice', 'limitPrice'],
  stop_loss: ['triggerPrice'],
  stop_market: ['triggerPrice'],
  stop_limit: ['triggerPrice', 'limitPrice'],
  trailing_stop: ['trailingDistance'],
};
const PRICE_FIELDS = ['triggerPrice', 'limitPrice', 'trailingDistance'] as const;

export const VENUE_LABEL = 'Rests on the venue as its trigger order';
export const ENGINE_LABEL = 'Runs on our engine under your agent permission';

export interface ProtectionRequest {
  readonly owner?: unknown;
  readonly symbol?: unknown;
  readonly kind?: unknown;
  readonly side?: unknown;
  readonly quantity?: unknown;
  readonly triggerPrice?: unknown;
  readonly limitPrice?: unknown;
  readonly trailingDistance?: unknown;
  readonly trailingPercent?: unknown;
  readonly triggerSource?: unknown;
  readonly clientOrderId?: unknown;
  readonly attachTo?: unknown;
  readonly replaces?: unknown;
  /** External: Hyperliquid's orders name chain 1337, which a wallet refuses, so only a session key signs them. */
  readonly signer?: unknown;
}

export interface ProtectionView {
  readonly id: string;
  readonly kind: ProtectionKind;
  readonly role: 'take_profit' | 'stop_loss';
  readonly restsOn: 'venue' | 'engine';
  readonly label: string;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly quantity: string;
  readonly triggerSource: ProtectionSource;
  readonly triggerPrice: string | null;
  readonly limitPrice: string | null;
  readonly trailingDistance: string | null;
  readonly trailingPercent?: string | null;
  readonly currentTrigger: string | null;
  readonly status: 'armed' | 'triggered' | 'filled' | 'failed' | 'cancelled';
  readonly failure: string | null;
  readonly cancelReason: string | null;
  readonly venueOrderId: string | null;
  readonly venueClientOrderId: string | null;
  readonly parentClientOrderId: string | null;
  readonly agentPermission: { readonly agentAddress: string } | null;
  readonly clientOrderId: string;
  readonly actionKey: string | null;
  readonly placedAt: string | null;
}

export type ProtectionCreated =
  | { readonly restsOn: 'venue'; readonly actionKey: string; readonly prepared: PreparedAnswer['prepared']; readonly reused: boolean }
  | { readonly restsOn: 'engine'; readonly protection: ProtectionView }
  | { readonly restsOn: 'entry'; readonly id: string };

export interface BreakevenRequest {
  readonly owner?: unknown;
  readonly symbol?: unknown;
  readonly clientOrderId?: unknown;
  readonly signer?: unknown;
}

export interface BreakevenAnswer {
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly quantity: string;
  readonly entryPrice: string;
  readonly openingFees: string;
  readonly closeFeeBps: string;
  readonly exactPrice: string;
  readonly triggerPrice: string;
  readonly steps: readonly {
    readonly does: 'place_stop' | 'cancel_stop';
    readonly actionKey: string;
    readonly prepared: PreparedAnswer['prepared'];
    readonly reused: boolean;
  }[];
  readonly replaces: readonly string[];
  readonly next: 'call_again' | 'done';
}

export interface TriggerMoveRequest {
  readonly owner?: unknown;
  readonly symbol?: unknown;
  readonly venueClientOrderId?: unknown;
  readonly triggerPrice?: unknown;
  readonly signer?: unknown;
}

/** External: Hyperliquid's one-action modify carries no builder fee, so a move there is place then cancel. */
export interface TriggerMoveAnswer {
  readonly symbol: string;
  readonly venueClientOrderId: string;
  readonly role: 'take_profit' | 'stop_loss';
  readonly from: string;
  readonly triggerPrice: string;
  readonly price: string;
  readonly actionKey: string;
  readonly prepared: PreparedAnswer['prepared'];
  readonly reused: boolean;
  readonly does: 'move' | 'place' | 'cancel';
  readonly next: 'call_again' | 'done';
}

const BREAKEVEN_FILLS_DAYS = 90;

export interface ProtectionsDeps {
  readonly door: UserVenueDoor;
  readonly store: EngineProtectionStore;
  readonly entryExits: Pick<VenueEntryExits, 'save' | 'coverParts'> & Partial<Pick<VenueEntryExits, 'settleForFreeze'>>;
  readonly keys?: ServerAgentKeyStore;
  readonly sharedWith?: () => readonly (AgentUse | null)[];
  readonly waitingExits?: (userId: string, owner: string) => Promise<number>;
  readonly keySeed: string;
  readonly closeSlippageBps: number | null;
  readonly liveTier: ((userId: string) => Promise<Principal['tier']>) | null;
  readonly freeze: AccountFreezeRead | null;
  readonly now: () => Date;
  readonly notices?: UncoveredNotices;
  /** How long a freeze waits for the exchange to take the stops over. Then the key ends all the same. */
  readonly handOverMs?: number;
}

/** A no that passes is mostly over within a second or two. Somebody whose stop still has not closed after this hears it. */
const TELL_AFTER_MS = 5_000;
const HAND_OVER_MS = 10_000;
const HAND_OVER_AGAIN_MS = 400;
/** Why a stop of ours ended: the exchange holds it now, at the same price. */
export const HANDED_OVER = 'handed_to_exchange';

const DECIMAL_RE = /^\d+(\.\d+)?$/;
const CLIENT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const REPLACES_MOST = 100;
const KINDS: ReadonlySet<string> = new Set(Object.keys(FIELDS));
const SOURCES: ReadonlySet<string> = new Set(['mark', 'last', 'index']);

function bad(message: string): never {
  throw new ProtectionError('trade.protection_request_invalid', message, 400);
}

const isGiven = (v: unknown): boolean => v !== undefined && v !== null && v !== '';

function positive(v: unknown, field: string): Amount {
  if (typeof v !== 'string' || !DECIMAL_RE.test(v)) bad(`${field} must be a decimal string`);
  const amount = parseAmount(v);
  if (compare(amount, ZERO) <= 0) bad(`${field} must be above zero`);
  return amount;
}

const sourceWords = (s: ProtectionSource) => (s === 'mark' ? 'mark price' : s === 'last' ? 'last traded price' : 'index price');

export interface EngineGates {
  readonly liveTier: ((userId: string) => Promise<Principal['tier']>) | null;
  readonly freeze: AccountFreezeRead | null;
}

export function engineActor(userId: string, tier: Principal['tier']): Principal {
  return {
    sub: userId,
    userId,
    scopes: ['trade:read', 'trade:write'],
    tier,
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
  } as unknown as Principal;
}

/**
 * For orders that only close. A freeze doesn't turn them down: it ends the key they are signed with, once what it guards is at the exchange, and until
 * then a stop that is reached still closes.
 */
export async function admitEngineOrder(
  gates: Pick<EngineGates, 'liveTier'>,
  row: { readonly userId: string; readonly region: string },
): Promise<{ readonly actor: Principal } | { readonly refusal: string }> {
  if (!gates.liveTier) throw new Error('the verification level cannot be read here, so our engine sends no order');
  const tier = await gates.liveTier(row.userId);
  try {
    assertPlaceEligible({ tier, region: row.region });
  } catch (err) {
    if (err instanceof AuthError) return { refusal: `your verification level no longer allows an order (${err.message})` };
    if (err instanceof JurisdictionError)
      return { refusal: `trading is no longer allowed for this account (${err.message}), so nothing was sent` };
    throw err;
  }
  return { actor: engineActor(row.userId, tier) };
}

interface HeldPositions {
  readonly signed: ReadonlyMap<string, Amount>;
  readonly fills: readonly UserVenueFill[] | null;
}

const signedPositions = (positions: readonly UserVenuePosition[]) =>
  new Map(positions.filter((p) => p.size !== ZERO).map((p) => [p.symbol, p.side === 'long' ? p.size : -p.size]));

const samePositions = (a: ReadonlyMap<string, Amount>, b: ReadonlyMap<string, Amount>) =>
  a.size === b.size && [...a].every(([symbol, size]) => b.get(symbol) === size);

async function heldPositions(venue: UserVenue, account: UserVenueAccount, since: Date): Promise<HeldPositions> {
  const before = signedPositions((await venue.positions(account)).value);
  const fills = await venue.fills(account, since).then(
    (read) => read.value,
    () => null,
  );
  if (fills === null) return { signed: before, fills: null };
  const after = signedPositions((await venue.positions(account)).value);
  if (!samePositions(before, after)) return { signed: after, fills: null };
  const ordered = fills.map((f, i) => [f, i] as const).sort(([a, i], [b, j]) => a.filledAt.getTime() - b.filledAt.getTime() || i - j);
  return { signed: after, fills: ordered.map(([f]) => f) };
}

export function positionEnded(row: Pick<EngineProtection, 'symbol' | 'side' | 'createdAt'>, held: HeldPositions): boolean {
  const onSide = (size: Amount) => (row.side === 'sell' ? size > ZERO : size < ZERO);
  let size = held.signed.get(row.symbol) ?? ZERO;
  if (!onSide(size)) return true;
  if (held.fills === null) return false;
  const after = held.fills.filter((f) => f.symbol === row.symbol && f.filledAt.getTime() > row.createdAt.getTime());
  let wentOff = false;
  for (const f of [...after].reverse()) {
    size = f.side === 'buy' ? size - f.amount : size + f.amount;
    if (!onSide(size)) wentOff = true;
    else if (wentOff) return true;
  }
  return false;
}

export const restsStill = (order: UserVenueOrder) => order.status === 'open' || order.status === 'partially_filled';

function requireRightSide(at: {
  kind: ProtectionKind;
  side: 'buy' | 'sell';
  triggerPrice: Amount;
  against: Amount;
  words: string;
  now?: boolean;
}): void {
  const above = (roleOf(at.kind) === 'take_profit') === (at.side === 'sell');
  if (above ? compare(at.triggerPrice, at.against) > 0 : compare(at.triggerPrice, at.against) < 0) return;
  throw new ProtectionError(
    'trade.protection_wrong_side',
    `That price is on the wrong side of the ${at.words} (${at.now ? 'now ' : ''}${formatAmount(at.against)}): it must be ${above ? 'above' : 'below'} it. Nothing was saved.`,
    400,
  );
}

export async function signForEngine(signer: PrivateKeyAccount, prepared: PreparedVenueAction) {
  const signature = await signer.signTypedData(prepared.typedData as TypedDataDefinition);
  return { digest: prepared.digest, signature, signedBy: signer.address.toLowerCase() };
}

const FINAL_ENGINE_VIEWS_CACHE_MAX = 5_000;

export class VenueProtections implements AgentUse {
  private readonly rt: VenueBotRuntime;
  private readonly finalEngineViews = new Map<string, ProtectionView>();
  private readonly firingSince = new Map<string, number>();
  private readonly toldOpen = new Set<string>();

  private cachedFinalEngineView(key: string): ProtectionView | undefined {
    const cached = this.finalEngineViews.get(key);
    if (cached === undefined) return undefined;
    this.finalEngineViews.delete(key);
    this.finalEngineViews.set(key, cached);
    return cached;
  }

  private keepFinalEngineView(key: string, view: ProtectionView): void {
    this.finalEngineViews.delete(key);
    this.finalEngineViews.set(key, view);
    if (this.finalEngineViews.size > FINAL_ENGINE_VIEWS_CACHE_MAX) {
      const oldest = this.finalEngineViews.keys().next().value;
      if (oldest !== undefined) this.finalEngineViews.delete(oldest);
    }
  }

  constructor(private readonly deps: ProtectionsDeps) {
    this.rt = new VenueBotRuntime({
      kind: 'protections',
      door: deps.door,
      ...(deps.keys ? { keys: deps.keys } : {}),
      ...(deps.sharedWith ? { sharedWith: deps.sharedWith } : {}),
      ...(deps.waitingExits ? { waitingExits: deps.waitingExits } : {}),
      keySeed: deps.keySeed,
      freeze: deps.freeze,
      now: deps.now,
      seedUnsetError: () =>
        new ProtectionError(
          'trade.protection_agent_key_unset',
          'no key seed is set for protection agent keys (owner value blank), so no protection runs on our engine',
          503,
        ),
    });
  }

  private get keys() {
    return this.rt.keys;
  }

  private requireSeed(): void {
    this.rt.requireSeed();
  }

  private worstPrice(side: 'buy' | 'sell', from: Amount, tick: Amount): Amount {
    return stopWorstPrice(side, { from, tick, closeSlippageBps: this.deps.closeSlippageBps });
  }

  protectionKey(userId: string, owner: string, generation = 0): PrivateKeyAccount {
    return this.rt.deriveKey(userId, owner, generation);
  }

  agent(principal: Principal, owner: string) {
    return this.rt.agentSummary({
      principal,
      owner,
      activeUses: (account) => this.uses(principal.userId, account.owner),
    });
  }

  async uses(userId: string, owner: string): Promise<number> {
    return (await this.deps.store.listForOwner(userId, owner)).filter((r) => r.status === 'armed' || r.status === 'firing').length;
  }

  async stopUses(userId: string, owner: string, reason: string): Promise<void> {
    const at = this.deps.now();
    for (const row of await this.deps.store.listForOwner(userId, owner)) {
      if (row.status === 'armed' || row.status === 'firing')
        await this.deps.store.move(row.id, row.status, 'cancelled', at, { cancelReason: reason });
    }
  }

  prepareAgent(principal: Principal, owner: string): Promise<PreparedAnswer> {
    return this.rt.prepareAgentApproval({
      principal,
      owner,
      frozenError: () =>
        new ProtectionError(
          'trade.protection_agent_unapproved',
          'your account is frozen, so no protection agent permission is prepared',
          409,
        ),
    });
  }

  revokeAgent(principal: Principal, owner: string) {
    return this.rt.revokeAgent({
      principal,
      owner,
      beforeStop: (account) => this.stopUses(principal.userId, account.owner, 'agent_revoked'),
    });
  }

  coverParts(principal: Principal, region: string): PartsCover {
    return this.deps.entryExits.coverParts(principal, region);
  }

  /** The key ends with every freeze. What it still guards goes to the exchange first, so that no open trade stands there without its stop. */
  async applySelfFreeze(userId: string): Promise<void> {
    const rows = await this.deps.store.listForUser(userId);
    const live = rows.filter((row) => row.status === 'armed' || row.status === 'firing');
    /** Why the exchange didn't take one, kept with it for the person. */
    const refused = new Map<string, string>();
    if (this.deps.keySeed.trim() !== '') {
      const until = performance.now() + (this.deps.handOverMs ?? HAND_OVER_MS);
      const over = Promise.all([
        ...live.map((row) => this.handOver(row, { until, refused })),
        this.deps.entryExits.settleForFreeze?.(userId, until),
      ]);
      await Promise.race([over, sleep(Math.max(0, until - performance.now()))]);
    }
    const at = this.deps.now();
    for (const row of live) {
      const failure = refused.get(row.id);
      await this.tellOpen(row, 'ends');
      for (const from of ['armed', 'firing'] as const)
        await this.deps.store.move(row.id, from, 'cancelled', at, { cancelReason: 'account_frozen', ...(failure ? { failure } : {}) });
    }
    if (this.deps.keySeed.trim() !== '') {
      await this.keys.freezeUser({
        door: this.deps.door,
        principal: freezePrincipal(userId, 'none'),
        userId,
        kind: 'protections',
        extraOwners: rows.map((r) => ({ venueId: r.venueId, owner: r.owner })),
      });
    }
  }

  /** Asks again until the exchange has it, it isn't needed any more, or the time is up. */
  private async handOver(
    { id, userId }: EngineProtection,
    { until, refused }: { until: number; refused: Map<string, string> },
  ): Promise<void> {
    while (performance.now() < until) {
      try {
        if (await this.rt.locked(id, () => inOrderLane(() => this.handOverOnce(userId, id, until)))) return;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        refused.set(id, message);
        process.stderr.write(
          `${JSON.stringify({ level: 'warn', msg: 'trade.protection_engine.hand_over_failed', protection: id, message })}\n`,
        );
        if (!mayTakeLater(err)) return;
      }
      await sleep(HAND_OVER_AGAIN_MS);
    }
  }

  /** The order that took it to the exchange, or may have: one nobody answered counts, one the exchange turned down doesn't. */
  private async signedOver(row: EngineProtection): Promise<StoredVenueAction | null> {
    const sent = await this.deps.door.storedByPrefix(engineActor(row.userId, 'none'), handOverKey(row));
    return sent.find((one) => one.signature !== null && !(one.lastOutcome?.definite && !one.lastOutcome.accepted)) ?? null;
  }

  private async handOverOnce(userId: string, id: string, until: number): Promise<boolean> {
    const row = await this.deps.store.get(userId, id);
    if (row?.status === 'firing') {
      await this.send(row);
      return (await this.deps.store.get(userId, id))?.status !== 'firing';
    }
    if (row?.status !== 'armed') return true;
    const venue = await this.deps.door.venue();
    if (venue.venue.id !== row.venueId) throw staysHere('it stands at an exchange that is not connected now');
    const account: UserVenueAccount = { venueId: row.venueId, owner: row.owner, subAccount: null };
    const held = await heldPositions(venue, account, row.createdAt);
    if (positionEnded(row, held)) {
      await this.deps.store.move(row.id, 'armed', 'cancelled', this.deps.now(), { cancelReason: 'position_closed' });
      return true;
    }
    const market = (await venue.markets(null)).value.find((m) => m.symbol === row.symbol);
    const wanted = triggerNow(row);
    if (wanted === null) throw staysHere('it had seen no price to follow yet');
    if (!market || !(market.triggerSources ?? []).includes('mark')) throw staysHere(`the exchange holds no stop for ${row.symbol}`);
    if (!market.mark.known || (market.feed.known && market.feed.value.state === 'stale')) return false;
    // Never further from the price than what they set.
    const trigger = row.side === 'sell' ? ceilTo(wanted, market.tickSize) : floorTo(wanted, market.tickSize);
    if (trigger <= ZERO) throw staysHere('its price is not above zero');
    const key = handOverKey(row);
    const sent = await this.signedOver(row);
    if (!sent && reached(row.side, market.mark.value, trigger)) {
      // The exchange judges it by its own mark, and that is there already: as with any stop, it closes.
      if (!(await this.deps.store.move(row.id, 'armed', 'firing', this.deps.now()))) return false;
      await this.send({ ...row, status: 'firing' }, market);
      return (await this.deps.store.get(userId, id))?.status !== 'firing';
    }
    const admitted = await admitEngineOrder(this.deps, row);
    if ('refusal' in admitted) throw staysHere(admitted.refusal);
    const signing = await this.signing(row);
    if (!signing) throw staysHere('your agent permission had ended already');
    const size = held.signed.get(row.symbol) ?? ZERO;
    // Another stop of theirs for the whole trade may stand there already. Both stay, as they set it: whichever is reached first closes.
    const beside = (await venue.openOrders(account)).value
      .filter(
        (o) => o.symbol === row.symbol && o.side === row.side && o.reduceOnly && o.trigger?.role === 'stop_loss' && exitProtectsNow(o),
      )
      .flatMap((o) => o.venueClientOrderId ?? []);
    const { actionKey, prepared, ...was } = await this.deps.door.prepare(
      admitted.actor,
      {
        owner: row.owner,
        signer: { role: 'agent', address: signing.key.agentAddress },
        intent: {
          kind: 'place_order',
          symbol: row.symbol,
          side: row.side,
          type: 'market',
          amount: min(row.quantity, size < ZERO ? -size : size),
          price: this.worstPrice(row.side, trigger, market.tickSize),
          timeInForce: 'IOC',
          reduceOnly: true,
          trigger: { price: trigger, source: 'mark', role: 'stop_loss' },
          clientOrderKey: key,
          builderFee: null,
        },
        retryRefused: true,
      },
      { protectionEngine: true, replacesClose: beside },
    );
    if (!(was.lastOutcome?.definite && was.lastOutcome.accepted)) {
      if (performance.now() >= until) return false;
      const signature = (sent?.businessKey === actionKey && sent.signature) || (await signForEngine(signing.signer, prepared));
      const { outcome } = await this.deps.door.submit(admitted.actor, actionKey, signature, { protectionEngine: true });
      if (!outcome.definite) return false;
      if (!outcome.accepted) throw new VenueRefusalError(outcome.refusal);
    }
    if (await this.deps.store.move(row.id, 'armed', 'cancelled', this.deps.now(), { cancelReason: HANDED_OVER })) return true;
    return (await this.deps.store.get(userId, id))?.status !== 'armed';
  }

  async create(principal: Principal, req: ProtectionRequest, region = ''): Promise<ProtectionCreated> {
    if (typeof req.kind !== 'string' || !KINDS.has(req.kind))
      bad('kind must be take_profit, take_profit_limit, stop_loss, stop_market, stop_limit or trailing_stop');
    const kind = req.kind as ProtectionKind;
    const byPercent = kind === 'trailing_stop' && isGiven(req.trailingPercent);
    if (byPercent && isGiven(req.trailingDistance)) bad('a trailing stop follows by a distance or by a percent, not by both');
    if (kind !== 'trailing_stop' && isGiven(req.trailingPercent))
      throw new ProtectionError('trade.conditional_field_unsupported', `a ${kind.replaceAll('_', ' ')} does not take trailingPercent`, 400);
    for (const field of PRICE_FIELDS) {
      if (field === 'trailingDistance' && byPercent) continue;
      const given = isGiven(req[field]);
      if (given && !FIELDS[kind].includes(field)) {
        throw new ProtectionError('trade.conditional_field_unsupported', `a ${kind.replaceAll('_', ' ')} does not take ${field}`, 400);
      }
      if (!given && FIELDS[kind].includes(field)) bad(`a ${kind.replaceAll('_', ' ')} needs ${field}`);
    }
    if (req.side !== 'buy' && req.side !== 'sell') bad('side must be buy or sell');
    const side = req.side;
    if (!atLimit(kind)) requireCloseSlippageBps(this.deps.closeSlippageBps);
    if (typeof req.symbol !== 'string' || req.symbol.trim() === '') bad('symbol is required');
    const symbol = req.symbol;
    const source = (req.triggerSource ?? 'mark') as ProtectionSource;
    if (!SOURCES.has(source)) bad('triggerSource must be mark, last or index');
    if (typeof req.clientOrderId !== 'string' || !CLIENT_ID_RE.test(req.clientOrderId))
      bad('clientOrderId must be 1 to 64 letters, digits, - or _');
    const clientOrderId = req.clientOrderId;
    const quantity = positive(req.quantity, 'quantity');
    const triggerPrice = FIELDS[kind].includes('triggerPrice') ? positive(req.triggerPrice, 'triggerPrice') : null;
    const limitPrice = FIELDS[kind].includes('limitPrice') ? positive(req.limitPrice, 'limitPrice') : null;
    const trailingDistance =
      FIELDS[kind].includes('trailingDistance') && !byPercent ? positive(req.trailingDistance, 'trailingDistance') : null;
    const trail: VenueTrail | null = byPercent
      ? { by: 'percent', retracement: positive(req.trailingPercent, 'trailingPercent') }
      : trailingDistance === null
        ? null
        : { by: 'price', retracement: trailingDistance };
    const attachTo = typeof req.attachTo === 'string' && req.attachTo !== '' ? req.attachTo : null;
    if (attachTo && kind !== 'take_profit' && kind !== 'stop_loss') bad('only a take profit or a stop loss is attached to an entry order');
    const replaces = [req.replaces ?? []].flat().filter((id) => id !== '');
    if (replaces.length > REPLACES_MOST || !replaces.every((id): id is string => typeof id === 'string' && /^\S{1,128}$/.test(id)))
      bad("replaces must be the venue's client id of the resting stop or take profit this one replaces, or a list of them");
    if (replaces.length > 0 && attachTo) bad('an exit attached to an entry replaces nothing');
    const agentSigner = agentSignerOf(req.signer, bad);

    const account = await this.deps.door.account(typeof req.owner === 'string' ? req.owner : '');
    const venue = await this.deps.door.venue();
    const market = (await venue.markets(account)).value.find((m) => m.symbol === symbol);
    if (!market || market.kind !== 'perpetual') bad(`${symbol} is not a perpetual on ${venue.venue.displayName}`);

    let parentKey = attachTo;
    const entry = attachTo ? (await venue.orderByClientId(account, venueClientOrderId(venue.venue.id, attachTo))).value : null;
    const unfilledEntry = entry && restsStill(entry) && entry.filled === ZERO && entry.side !== side ? entry : null;
    if (unfilledEntry && triggerPrice !== null)
      requireRightSide({ kind, side, triggerPrice, against: unfilledEntry.price, words: "entry's limit price" });
    if (attachTo && market.attachedExits !== true) {
      if (
        entry &&
        entry.symbol === symbol &&
        !entry.reduceOnly &&
        restsStill(entry) &&
        compare(quantity, entry.filled) > 0 &&
        triggerPrice !== null &&
        (kind === 'take_profit' || kind === 'stop_loss')
      ) {
        if (entry.side === side) bad('an exit is on the other side of its entry');
        if (source === 'index' || !(market.triggerSources ?? []).includes(source)) {
          throw new ProtectionError(
            'trade.trigger_source_unset',
            `${venue.venue.displayName} judges no ${kind.replaceAll('_', ' ')} on the ${sourceWords(source)} for ${symbol}`,
            400,
          );
        }
        this.requireSeed();
        assertTradingLevel(principal, 'place_order');
        await this.deps.door.assertOwnerConnected(principal, account.owner, {
          kind: 'place_order',
          symbol,
          side,
          type: 'market',
          amount: quantity,
          price: triggerPrice,
          timeInForce: 'IOC',
          reduceOnly: true,
          clientOrderKey: clientOrderId,
          builderFee: null,
        });
        const held = await this.deps.entryExits.save({
          userId: principal.userId,
          venueId: account.venueId,
          owner: account.owner,
          clientKey: clientOrderId,
          entryKey: attachTo,
          symbol,
          kind,
          side,
          triggerPrice,
          triggerSource: source,
          region,
        });
        return { restsOn: 'entry', id: held.id };
      }
      if (!entry || entry.symbol !== symbol || entry.reduceOnly || compare(entry.filled, ZERO) <= 0) {
        throw new ProtectionError(
          'trade.attached_entry_unfilled',
          `${venue.venue.displayName} links no exit to an entry that has filled nothing: set the ${kind.replaceAll('_', ' ')} once it fills, from the position's exit orders. Nothing was saved.`,
          409,
        );
      }
      if (compare(quantity, entry.filled) > 0) {
        throw new ProtectionError(
          'trade.protection_above_entry_fill',
          `${formatAmount(quantity)} is more than the entry filled (${formatAmount(entry.filled)})`,
          400,
        );
      }
      parentKey = null;
    }

    if (!parentKey) {
      const position = (await venue.positions(account)).value.find((p) => p.symbol === symbol && p.size !== ZERO);
      if (!position || (position.side === 'long') === (side === 'buy')) {
        throw new ProtectionError(
          'trade.conditional_would_increase',
          `a ${side} here would open or enlarge a position on ${symbol}, and a protection only closes one`,
          400,
        );
      }
      if (compare(quantity, position.size) > 0) {
        throw new ProtectionError(
          'trade.protection_above_position',
          `${formatAmount(quantity)} is more than the position holds (${formatAmount(position.size)})`,
          400,
        );
      }
    }

    // Where the venue moves the stop itself, it stands there whatever happens to us, and needs no permission of ours.
    const venueTrails = trail !== null && trailsStops(venue.venue) && source === 'mark';
    if (byPercent && !venueTrails) bad(`${venue.venue.displayName} follows no price by a percent on the ${sourceWords(source)}`);
    const venueTakes = (kind !== 'trailing_stop' || venueTrails) && (market.triggerSources ?? []).includes(source as 'mark' | 'last');
    const engineTakes = (kind === 'stop_market' || kind === 'trailing_stop') && (source === 'mark' || source === 'index');
    if (!venueTakes && !engineTakes) {
      throw new ProtectionError(
        'trade.trigger_source_unset',
        `${venue.venue.displayName} judges no ${kind.replaceAll('_', ' ')} on the ${sourceWords(source)} for ${symbol}, and our engine reads only the venue's mark and index`,
        400,
      );
    }
    const price = this.priceOf(market, source);
    if (!venueTakes && price === null) {
      throw new ProtectionError(
        'trade.trigger_source_unset',
        `${venue.venue.displayName} publishes no ${sourceWords(source)} for ${symbol}`,
        400,
      );
    }
    const beginsAt = venueTrails && trail && price !== null ? trailedPrice({ side, trail, best: price, tick: market.tickSize }) : null;
    if (venueTrails && (beginsAt === null || beginsAt <= ZERO))
      bad(
        price === null
          ? `no price of ${symbol} is known right now for the stop to follow`
          : 'that far behind the price there is no price left for the stop',
      );
    if (triggerPrice !== null && price !== null && !unfilledEntry)
      requireRightSide({ kind, side, triggerPrice, against: price, words: sourceWords(source), now: true });

    if (replaces.length > 0 && !venueTakes) bad('only an exit that rests on the venue replaces a resting one');
    if (venueTakes) {
      const role = roleOf(kind);
      const resting =
        replaces.length === 0
          ? []
          : (await listNaming({ venue, account }, replaces)).value.filter(
              (o) => o.symbol === symbol && o.reduceOnly && o.side === side && exitProtectsNow(o) && o.trigger?.role === role,
            );
      const replacesClose = replaces.map((id) => {
        if (resting.some((o) => goesBy(o, id))) return id;
        throw new ProtectionError(
          'trade.trigger_not_resting',
          `no ${role.replace('_', ' ')} ${id} waits on ${symbol} on ${venue.venue.displayName}: nothing was prepared`,
          409,
        );
      });
      const intent: PlaceUserOrderIntent = {
        kind: 'place_order',
        symbol,
        side,
        type: atLimit(kind) ? 'limit' : 'market',
        amount: quantity,
        price: atLimit(kind) ? (limitPrice as Amount) : this.worstPrice(side, (beginsAt ?? triggerPrice) as Amount, market.tickSize),
        timeInForce: atLimit(kind) ? 'GTC' : 'IOC',
        reduceOnly: true,
        trigger: {
          price: (beginsAt ?? triggerPrice) as Amount,
          source: source as 'mark' | 'last',
          role,
          ...(venueTrails && trail ? { trail } : {}),
        },
        parentClientOrderKey: parentKey,
        clientOrderKey: `protection:${account.owner}:${kind}:${clientOrderId}`,
        builderFee: null,
      };
      const answer = await this.deps.door.prepare(
        principal,
        { owner: account.owner, signer: orderSigner(agentSigner, account.owner), intent },
        { replacesClose },
      );
      return { restsOn: 'venue', actionKey: answer.actionKey, prepared: answer.prepared, reused: answer.reused };
    }

    // From here on nobody signs any more: our engine closes the position with the permission they gave it once.
    refuseKeys(principal);
    assertTradingLevel(principal, 'place_order');
    if (this.deps.freeze && (await this.deps.freeze.frozen(principal.userId))) {
      throw new ProtectionError('trade.protection_agent_unapproved', 'your account is frozen, so no engine protection can be armed', 409);
    }
    const agent = await this.agent(principal, account.owner);
    if (!agent.approved) {
      throw new ProtectionError(
        'trade.protection_agent_unapproved',
        `a ${kind.replaceAll('_', ' ')} on the ${sourceWords(source)} runs on our engine, which needs your agent permission on ${venue.venue.displayName}: approve it in your wallet first`,
        409,
      );
    }
    const now = this.deps.now();
    const stored = await this.deps.store.createOnce({
      id: randomUUID(),
      userId: principal.userId,
      venueId: account.venueId,
      owner: account.owner,
      clientKey: clientOrderId,
      symbol,
      kind: kind as 'stop_market' | 'trailing_stop',
      side,
      quantity,
      triggerSource: source as 'mark' | 'index',
      triggerPrice,
      trailingDistance,
      bestPrice: kind === 'trailing_stop' ? price : null,
      agentAddress: agent.agentAddress,
      region,
      status: 'armed',
      failure: null,
      cancelReason: null,
      firedAt: null,
      createdAt: now,
    });
    return { restsOn: 'engine', protection: engineView(stored, null) };
  }

  /** External: Hyperliquid's one-action modify carries no builder fee, so a stop is moved by placing the new one, then cancelling the old. */
  async breakeven(principal: Principal, req: BreakevenRequest): Promise<BreakevenAnswer> {
    if (typeof req.symbol !== 'string' || req.symbol.trim() === '') bad('symbol is required');
    const symbol = req.symbol;
    if (typeof req.clientOrderId !== 'string' || !CLIENT_ID_RE.test(req.clientOrderId))
      bad('clientOrderId must be 1 to 64 letters, digits, - or _');
    const clientOrderId = req.clientOrderId;
    const signer = agentSignerOf(req.signer, bad);

    const account = await this.deps.door.account(typeof req.owner === 'string' ? req.owner : '');
    const venue = await this.deps.door.venue();
    const market = (await venue.markets(account)).value.find((m) => m.symbol === symbol);
    if (!market || market.kind !== 'perpetual') bad(`${symbol} is not a perpetual on ${venue.venue.displayName}`);
    if (!(market.triggerSources ?? []).includes('mark')) {
      throw new ProtectionError(
        'trade.trigger_source_unset',
        `${venue.venue.displayName} rests no stop on the mark price for ${symbol}, so no breakeven stop can rest there`,
        400,
      );
    }
    const position = (await venue.positions(account)).value.find((p) => p.symbol === symbol && p.size !== ZERO);
    if (!position) throw new ProtectionError('trade.breakeven_no_position', `there is no open position on ${symbol} to protect`, 404);
    const side: 'buy' | 'sell' = position.side === 'long' ? 'sell' : 'buy';

    if (!market.takerFeeBps.known) {
      throw new ProtectionError(
        'trade.breakeven_fees_unknown',
        `${venue.venue.displayName} does not report this account's taker fee on ${symbol}, so no breakeven is computed`,
        503,
      );
    }
    const ours = await this.deps.door.builderFeeFor(symbol, side, 'perpetual');
    if (ours === null) {
      throw new ProtectionError(
        'trade.breakeven_fees_unknown',
        'our builder fee is not published (owner value blank), so no breakeven is computed',
        503,
      );
    }
    const closeFeeBps = add(market.takerFeeBps.value, ours.carries ? ours.feeBps : ZERO);
    const since = new Date(this.deps.now().getTime() - BREAKEVEN_FILLS_DAYS * 86_400_000);
    const fills = (await venue.fills(account, since)).value.filter((f) => f.symbol === symbol);
    const openingFees = openingFeesOf(position, fills);
    if (openingFees === null) {
      throw new ProtectionError(
        'trade.breakeven_history_short',
        `the fills ${venue.venue.displayName} reports for the last ${BREAKEVEN_FILLS_DAYS} days do not add up to the position on ${symbol}, so its opening fees are not known and no breakeven is computed`,
        409,
      );
    }
    const be = feeAdjustedBreakeven({
      side: position.side,
      size: position.size,
      entryPrice: position.entryPrice,
      openingFees,
      closeFeeBps,
      tick: market.tickSize,
    });

    const ourKeys = await this.orderKeys(principal, account);
    const resting = (await venue.openOrders(account)).value
      .filter((o) => o.symbol === symbol && o.trigger?.role === 'stop_loss' && exitProtectsNow(o))
      .map((o) => {
        const cloid = o.venueClientOrderId?.toLowerCase() ?? null;
        return { order: o, cloid, key: cloid === null ? null : (ourKeys.get(cloid) ?? null) };
      });
    const foreign = resting.filter((r) => r.key === null);
    if (foreign.length > 0) {
      throw new ProtectionError(
        'trade.breakeven_foreign_stop',
        `${foreign.length === 1 ? 'a stop' : `${foreign.length} stops`} on ${symbol} placed outside INTAFACED rest on ${venue.venue.displayName}; cancel ${foreign.length === 1 ? 'it' : 'them'} there first, so exactly one stop is left. Nothing was prepared`,
        409,
      );
    }
    const keep = resting.find(
      ({ order: o }) => o.side === side && o.reduceOnly && o.trigger?.price === be.price && o.remaining === position.size,
    );

    if (!market.mark.known || (side === 'sell' ? compare(be.price, market.mark.value) >= 0 : compare(be.price, market.mark.value) <= 0)) {
      throw new ProtectionError(
        'trade.protection_wrong_side',
        `Breakeven (${formatAmount(be.price)}) is on the wrong side of the mark price${market.mark.known ? ` (now ${formatAmount(market.mark.value)})` : ', which the venue does not report'}: it must be ${side === 'sell' ? 'below' : 'above'} it. Nothing was prepared.`,
        400,
      );
    }

    // The door asks this of each step as well. Asked first, nothing is made ready for a key that would only be refused halfway.
    const isCloser = ({ order: { trigger } }: (typeof resting)[number]): boolean =>
      trigger != null && (side === 'sell' ? compare(trigger.price, be.price) > 0 : compare(trigger.price, be.price) < 0);
    onlyThePersonLoosens(principal, resting.some(isCloser));

    const steps: BreakevenAnswer['steps'][number][] = [];
    const replaces = resting.flatMap(({ cloid, key }) => (cloid === null || key === null || cloid === keep?.cloid ? [] : [{ cloid, key }]));
    for (const { cloid, key } of keep ? replaces : []) {
      const answer = await this.deps.door.prepare(principal, {
        owner: account.owner,
        signer: orderSigner(signer, account.owner),
        intent: { kind: 'cancel_order', symbol, clientOrderKey: key },
        actionKey: `breakeven:cancel:${account.owner}:${clientOrderId}:${cloid}`,
      });
      steps.push({ does: 'cancel_stop', actionKey: answer.actionKey, prepared: answer.prepared, reused: answer.reused });
    }
    if (!keep) {
      const placed = await this.deps.door.prepare(
        principal,
        {
          owner: account.owner,
          signer: orderSigner(signer, account.owner),
          intent: {
            kind: 'place_order',
            symbol,
            side,
            type: 'market',
            amount: position.size,
            price: this.worstPrice(side, be.price, market.tickSize),
            timeInForce: 'IOC',
            reduceOnly: true,
            trigger: { price: be.price, source: 'mark', role: 'stop_loss' },
            parentClientOrderKey: null,
            clientOrderKey: `protection:${account.owner}:stop_market:${clientOrderId}`,
            builderFee: null,
          },
        },
        { replacesClose: resting.flatMap(({ order }) => order.venueClientOrderId ?? []) },
      );
      steps.push({ does: 'place_stop', actionKey: placed.actionKey, prepared: placed.prepared, reused: placed.reused });
    }
    return {
      symbol,
      side,
      quantity: formatAmount(position.size),
      entryPrice: formatAmount(position.entryPrice),
      openingFees: formatAmount(openingFees),
      closeFeeBps: formatAmount(closeFeeBps),
      exactPrice: formatAmount(be.exact),
      triggerPrice: formatAmount(be.price),
      steps,
      replaces: replaces.map(({ cloid }) => cloid),
      next: !keep && replaces.length > 0 ? 'call_again' : 'done',
    };
  }

  async move(principal: Principal, req: TriggerMoveRequest): Promise<TriggerMoveAnswer> {
    assertTradingLevel(principal, 'move_trigger');
    if (typeof req.symbol !== 'string' || req.symbol.trim() === '') bad('symbol is required');
    const symbol = req.symbol;
    if (typeof req.venueClientOrderId !== 'string' || !/^\S{1,128}$/.test(req.venueClientOrderId))
      bad("venueClientOrderId must be the venue's client id of the stop or take profit to move");
    const cloid = req.venueClientOrderId.toLowerCase();
    const triggerPrice = positive(req.triggerPrice, 'triggerPrice');
    const signer = agentSignerOf(req.signer, bad);

    const account = await this.deps.door.account(typeof req.owner === 'string' ? req.owner : '');
    const venue = await this.deps.door.venue();
    const market = (await venue.markets(account)).value.find((m) => m.symbol === symbol);
    if (!market || market.kind !== 'perpetual') bad(`${symbol} is not a perpetual on ${venue.venue.displayName}`);
    const resting = (await listNaming({ venue, account }, [cloid])).value.filter((o) => o.symbol === symbol && exitProtectsNow(o));
    const order = resting.find((o) => o.venueClientOrderId?.toLowerCase() === cloid);
    const orderId = order?.venueClientOrderId;
    if (!order?.trigger || !order.reduceOnly || !orderId) {
      throw new ProtectionError(
        'trade.trigger_not_resting',
        `no stop or take profit ${cloid} waits on ${symbol} on ${venue.venue.displayName}: nothing was moved`,
        409,
      );
    }
    if (order.trigger.trail) {
      throw new ProtectionError(
        'trade.trigger_move_not_offered',
        `${venue.venue.displayName} moves this stop itself, after the price: set another stop in its place to change it. Nothing was moved`,
        409,
      );
    }
    const { role, price: from } = order.trigger;
    if (role === 'stop_loss')
      onlyThePersonLoosens(principal, order.side === 'sell' ? compare(triggerPrice, from) < 0 : compare(triggerPrice, from) > 0);
    if (compare(triggerPrice, ZERO) <= 0 || triggerPrice % market.tickSize !== ZERO)
      bad(`the trigger price must be on ${symbol}'s tick (${formatAmount(market.tickSize)})`);
    const now = this.priceOf(market, order.trigger.source);
    if (now !== null) {
      const above = (role === 'take_profit') === (order.side === 'sell');
      if (above ? compare(triggerPrice, now) <= 0 : compare(triggerPrice, now) >= 0) {
        throw new ProtectionError(
          'trade.protection_wrong_side',
          `That price is on the wrong side of the ${sourceWords(order.trigger.source)} (now ${formatAmount(now)}): it must be ${above ? 'above' : 'below'} it. Nothing was moved.`,
          400,
        );
      }
    }
    const price =
      order.type === 'limit'
        ? parseAmount(
            movedLimitPrice(order.side, {
              limit: formatAmount(order.price),
              from: formatAmount(order.trigger.price),
              to: formatAmount(triggerPrice),
              tick: formatAmount(market.tickSize),
            }),
          )
        : this.worstPrice(order.side, triggerPrice, market.tickSize);
    if (compare(price, ZERO) <= 0) bad('the stop limit would move its limit price to zero or below');
    const moved = {
      symbol,
      venueClientOrderId: orderId,
      role,
      from: formatAmount(order.trigger.price),
      triggerPrice: formatAmount(triggerPrice),
      price: formatAmount(price),
    };
    if (venue.venue.movesTriggersInPlace !== true) {
      const keys = await this.orderKeys(principal, account);
      const oldKey = keys.get(cloid) ?? null;
      if (oldKey === null) {
        throw new ProtectionError(
          'trade.trigger_move_not_offered',
          `${venue.venue.displayName} does not move a resting stop or target in place, and this one was placed outside INTAFACED, so it can't be cancelled from here: change it on ${venue.venue.displayName}. Nothing was sent`,
          409,
        );
      }
      const at = formatAmount(triggerPrice);
      const held = (await venue.positions(account)).value.find(
        (p) => p.symbol === symbol && p.size > ZERO && (p.side === 'long') === (order.side === 'sell'),
      );
      // A part may have closed since it was placed. The new one is for no more than is open: a venue may refuse more.
      const amount = held && compare(held.size, order.remaining) < 0 ? held.size : order.remaining;
      const movesOf = (id: string) => inPlaceOf(account.owner, id);
      const base = `${movesOf(cloid)}${at}${amount === order.remaining ? '' : `:${formatAmount(amount)}`}`;
      const newKey = await this.unendedKey(venue, account, { base, keys, resting });
      const halves = resting.flatMap((o) => {
        const placedId = o.venueClientOrderId ?? '';
        const id = placedId.toLowerCase();
        const key = keys.get(id);
        if (!key || id === cloid || key === newKey || !o.reduceOnly || o.side !== order.side || o.trigger?.role !== role) return [];
        return key.startsWith(movesOf(cloid)) || oldKey.startsWith(movesOf(id)) ? [{ id, key, placedId }] : [];
      });
      for (const half of halves) {
        const cleared = await this.deps.door.prepare(principal, {
          owner: account.owner,
          signer: orderSigner(signer, account.owner),
          intent: { kind: 'cancel_order', symbol, clientOrderKey: half.key },
          replacedBy: orderId,
          actionKey: `trigger-move:cancel:${account.owner}:${half.id}:${moved.from}`,
        });
        if (cleared.lastOutcome?.definite === true && cleared.lastOutcome.accepted) continue;
        return {
          ...moved,
          actionKey: cleared.actionKey,
          prepared: cleared.prepared,
          reused: cleared.reused,
          does: 'cancel',
          next: 'call_again',
        };
      }
      const placed = await this.deps.door.prepare(
        principal,
        {
          owner: account.owner,
          signer: orderSigner(signer, account.owner),
          intent: {
            kind: 'place_order',
            symbol,
            side: order.side,
            type: order.type === 'limit' ? 'limit' : 'market',
            amount,
            price,
            timeInForce: order.type === 'limit' ? 'GTC' : 'IOC',
            reduceOnly: true,
            trigger: { price: triggerPrice, source: order.trigger.source, role },
            parentClientOrderKey: null,
            clientOrderKey: newKey,
            builderFee: null,
          },
          retryRefused: true,
        },
        { replacesClose: [orderId, ...halves.map((half) => half.placedId)] },
      );
      if (placed.lastOutcome?.definite !== true || !placed.lastOutcome.accepted) {
        return {
          ...moved,
          actionKey: placed.actionKey,
          prepared: placed.prepared,
          reused: placed.reused,
          does: 'place',
          next: 'call_again',
        };
      }
      const cancel = await this.deps.door.prepare(principal, {
        owner: account.owner,
        signer: orderSigner(signer, account.owner),
        intent: { kind: 'cancel_order', symbol, clientOrderKey: oldKey },
        replacedBy: placed.prepared.venueClientOrderId,
        actionKey: `trigger-move:cancel:${account.owner}:${cloid}:${at}`,
      });
      return { ...moved, actionKey: cancel.actionKey, prepared: cancel.prepared, reused: cancel.reused, does: 'cancel', next: 'done' };
    }
    const answer = await this.deps.door.prepare(principal, {
      owner: account.owner,
      signer: orderSigner(signer, account.owner),
      intent: { kind: 'move_trigger', symbol, venueClientOrderId: orderId, triggerPrice, price },
      actionKey: `trigger-move:${account.owner}:${cloid}:${formatAmount(triggerPrice)}`,
    });
    return { ...moved, actionKey: answer.actionKey, prepared: answer.prepared, reused: answer.reused, does: 'move', next: 'done' };
  }

  private async unendedKey(
    venue: UserVenue,
    account: UserVenueAccount,
    { base, keys, resting }: { base: string; keys: ReadonlyMap<string, string>; resting: readonly UserVenueOrder[] },
  ): Promise<string> {
    for (let n = 1; ; n += 1) {
      const key = n === 1 ? base : `${base}:again:${n}`;
      const cloid = clientIdOf(account.venueId, key);
      if (cloid === null || !keys.has(cloid) || resting.some((o) => o.venueClientOrderId?.toLowerCase() === cloid)) return key;
      const status = (await venue.orderByClientId(account, cloid)).value?.status;
      if (status === undefined || status === 'rejected' || !VENUE_ORDER_FINAL[status]) return key;
    }
  }

  private async orderKeys(principal: Principal, account: UserVenueAccount): Promise<ReadonlyMap<string, string>> {
    const keys = new Map<string, string>();
    for (const { venueClientOrderId: id, clientOrderKey } of await this.deps.door.placedOrderKeys(principal, account)) {
      const cloid = id.toLowerCase();
      if (clientIdOf(account.venueId, clientOrderKey) === cloid) keys.set(cloid, clientOrderKey);
    }
    return keys;
  }

  /** `engine`: only what this service holds. A screen asks for that every two seconds, and it costs the exchange nothing. */
  async list(principal: Principal, owner: string, restsOn?: 'engine'): Promise<readonly ProtectionView[]> {
    const account = await this.deps.door.account(owner);
    const out: ProtectionView[] = [];
    for (const o of restsOn === 'engine' ? [] : await this.deps.door.venueProtectionOrders(principal, account)) {
      const v = venueView(o);
      if (v) out.push(v);
    }
    const rows = await this.deps.store.listForOwner(principal.userId, account.owner);
    const engineViews = await Promise.all(
      rows.map(async (row) => {
        if (row.status === 'fired' || row.status === 'failed') {
          const cacheKey = `${row.userId}\u0000${row.id}`;
          const cached = this.cachedFinalEngineView(cacheKey);
          if (cached) return cached;
          const fired = await this.lastTry(engineActor(row.userId, 'none'), row).then((last) =>
            this.deps.door.orderByKey(engineActor(row.userId, 'none'), last?.key ?? fireKey(row)).catch(noOrderYet),
          );
          const view = engineView(row, fired?.order ?? null);
          if (fired?.order && VENUE_ORDER_FINAL[fired.order.status]) {
            this.keepFinalEngineView(cacheKey, view);
          }
          return view;
        }
        return engineView(row, null);
      }),
    );
    out.push(...engineViews);
    return out;
  }

  async cancel(principal: Principal, id: string): Promise<ProtectionView> {
    refuseKeys(principal);
    const row = await this.deps.store.get(principal.userId, id);
    if (!row) throw new ProtectionError('trade.protection_unknown', 'no engine protection with that id on your account', 404);
    if (row.status === 'armed' || row.status === 'firing') await this.assertMayGo(principal.userId);
    if (row.status === 'firing') await this.rt.locked(id, () => this.cancelFiring(principal.userId, id));
    if (!(await this.deps.store.move(row.id, 'armed', 'cancelled', this.deps.now()))) {
      const now = await this.deps.store.get(principal.userId, id);
      if (now?.status === 'cancelled') return engineView(now, null);
      throw new ProtectionError('trade.protection_final', `that protection is already ${now?.status ?? 'gone'}`, 409);
    }
    return engineView((await this.deps.store.get(principal.userId, id))!, null);
  }

  /** One that went off and waits to send again can still be called back. Not while an order of it is on its way: that one may close the trade. */
  private async cancelFiring(userId: string, id: string): Promise<void> {
    const row = await this.deps.store.get(userId, id);
    if (row?.status !== 'firing') return;
    const reader = engineActor(userId, 'none');
    const tries = await this.allTries(reader, row);
    const last = tries.at(-1);
    if (last && last.stored.signature === null) {
      const withdrawn = await this.deps.door.withdrawUnsent(reader, last.key);
      if (withdrawn === 'busy' || withdrawn === 'signed') return;
    }
    if ((await this.filledOfTries(reader, tries)) === null) return;
    await this.deps.store.move(id, 'firing', 'cancelled', this.deps.now());
  }

  /** In a frozen account no stop is taken off a trade, whoever asks, and without an answer about that it stays too. */
  private async assertMayGo(userId: string): Promise<void> {
    const frozen = this.deps.freeze ? await this.deps.freeze.frozen(userId).catch(() => null) : false;
    if (frozen === false) return;
    throw frozen
      ? new ProtectionError('trade.account_frozen_self', 'your account is frozen, so this stop stays. You can still close the trade', 423)
      : new ProtectionError(
          'trade.freeze_unavailable',
          'whether your account is frozen could not be read just now, so this stop stays. Try again in a minute',
          503,
        );
  }

  private priceOf(market: UserVenueMarket, source: ProtectionSource): Amount | null {
    if (source === 'mark') return market.mark.known ? market.mark.value : null;
    if (source === 'index') return market.index?.known ? market.index.value : null;
    return null;
  }

  async tick(): Promise<{ readonly fired: number }> {
    let fired = 0;
    const markets = new Map<string, Map<string, UserVenueMarket>>();
    const live = await this.deps.store.live();
    const held = new Map<string, Promise<HeldPositions>>();
    for (const row of live) {
      try {
        if (row.status === 'firing') {
          await this.rt.locked(row.id, async () => {
            const now = await this.deps.store.get(row.userId, row.id);
            if (now?.status !== 'firing') return;
            try {
              await inOrderLane(() => this.send(now));
            } finally {
              await this.tellOpen(now);
            }
          });
          continue;
        }
        const account: UserVenueAccount = { venueId: row.venueId, owner: row.owner, subAccount: null };
        const venue = await this.deps.door.venue();
        const heldKey = `${row.venueId}\u0000${row.owner}`;
        let positions = held.get(heldKey);
        if (!positions) {
          const since = live
            .filter((r) => r.status === 'armed' && r.venueId === row.venueId && r.owner === row.owner)
            .reduce((at, r) => (r.createdAt < at ? r.createdAt : at), row.createdAt);
          positions = heldPositions(venue, account, since);
          held.set(heldKey, positions);
        }
        if (positionEnded(row, await positions)) {
          await this.deps.store.move(row.id, 'armed', 'cancelled', this.deps.now(), { cancelReason: 'position_closed' });
          continue;
        }
        let byVenue = markets.get(row.venueId);
        if (!byVenue) {
          byVenue = new Map((await venue.markets(null)).value.map((m) => [m.symbol, m]));
          markets.set(row.venueId, byVenue);
        }
        const market = byVenue.get(row.symbol);
        const price = market ? this.priceOf(market, row.triggerSource) : null;
        if (price === null) continue;
        let now = row;
        if (row.kind === 'trailing_stop') {
          const best = row.side === 'sell' ? max(row.bestPrice ?? price, price) : min(row.bestPrice ?? price, price);
          if (best !== row.bestPrice) await this.deps.store.setBest(row.id, best, this.deps.now());
          now = { ...row, bestPrice: best };
        }
        const trigger = triggerNow(now);
        if (trigger === null || !reached(row.side, price, trigger)) continue;
        fired += await this.rt.locked(row.id, async () => {
          // A freeze has signed it over to the exchange: that one closes it.
          if (await this.signedOver(row)) return 0;
          if (!(await this.deps.store.move(row.id, 'armed', 'firing', this.deps.now()))) return 0;
          this.firingSince.set(row.id, this.deps.now().getTime());
          await inOrderLane(() => this.send({ ...row, status: 'firing' }, market));
          return 1;
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        process.stderr.write(
          `${JSON.stringify({ level: 'warn', msg: 'trade.protection_engine.pass_failed', protection: row.id, message })}\n`,
        );
        await this.deps.store
          .note(row.id, `our engine could not send the closing order (${message}); it tries again on every pass`, this.deps.now())
          .catch(() => undefined);
      }
    }
    const firing = new Set(live.filter(({ status }) => status === 'firing').map(({ id }) => id));
    for (const kept of [this.firingSince, this.toldOpen]) for (const id of kept.keys()) if (!firing.has(id)) kept.delete(id);
    await this.tellFailures();
    return { fired };
  }

  /** What this stop was to close and hasn't, never more than is still open. Null: what became of an order isn't known yet. */
  private async leftOpen(row: EngineProtection): Promise<Amount | null> {
    const reader = engineActor(row.userId, 'none');
    const closed = await this.filledOfTries(reader, await this.allTries(reader, row));
    if (closed === null) return null;
    const left = sub(row.quantity, closed.filled);
    const venue = await this.deps.door.venue();
    const account: UserVenueAccount = { venueId: row.venueId, owner: row.owner, subAccount: null };
    const open = await heldPositions(venue, account, row.createdAt).then(
      (held) => {
        const size = held.signed.get(row.symbol) ?? ZERO;
        return positionEnded(row, held) ? ZERO : size < ZERO ? -size : size;
      },
      () => left,
    );
    return max(min(left, open), ZERO);
  }

  /** `ends`: nothing of it is sent any more, so the person has to act, also when they heard before that we go on. */
  private async tellOpen({ userId, id }: EngineProtection, ends?: 'ends'): Promise<void> {
    const { notices, store, now } = this.deps;
    if (!notices || (!ends && this.toldOpen.has(id))) return;
    try {
      const row = await store.get(userId, id);
      if (row?.status !== 'firing') return;
      const since = this.firingSince.get(id) ?? now().getTime();
      this.firingSince.set(id, since);
      if (!ends && now().getTime() - since < TELL_AFTER_MS) return;
      const triggerPrice = triggerNow(row);
      const amount = await this.leftOpen(row);
      if (!amount || triggerPrice === null) return;
      const key = `engine-stop:${id}:${ends ? 'ended' : 'open'}`;
      await notices.uncovered({ key, userId, symbol: row.symbol, triggerPrice, amount, goesOn: !ends });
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
        const { id, userId, symbol, unprotected } = row;
        const triggerPrice = triggerNow(row);
        if (triggerPrice !== null && unprotected)
          await notices.uncovered({ key: `engine-stop:${id}:ended`, userId, symbol, triggerPrice, amount: unprotected, goesOn: false });
        await store.markTold(id, now());
      } catch (err) {
        this.untold(row.id, err);
      }
    }
  }

  private untold(protection: string, err: unknown): void {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`${JSON.stringify({ level: 'warn', msg: 'trade.protection_engine.notice_unsent', protection, message })}\n`);
  }

  private async send(row: EngineProtection, known?: UserVenueMarket): Promise<void> {
    const reader = engineActor(row.userId, 'none');
    const tries = await this.allTries(reader, row);
    const last = tries.at(-1) ?? null;
    if (last === null) return this.sendFresh(row, 1, { known });
    const read = await this.deps.door.orderByKey(reader, last.key);
    let judged: ReturnType<VenueProtections['judge']>;
    if (read.state === 'accepted' || read.state === 'refused') {
      judged = this.judge(read.state === 'refused' ? { refusal: read.refusal ?? null } : { order: read.order });
    } else {
      const admitted = await admitEngineOrder(this.deps, row);
      if ('refusal' in admitted) return this.settle(row, null, admitted.refusal);
      let signature = last.stored.signature;
      if (signature === null) {
        const signing = await this.signing(row);
        if (!signing) {
          return this.settle(row, null, 'your protection agent permission has been stopped or expired, so our engine sent no order');
        }
        const signedByReplacedKey = last.stored.prepared.signer.address.toLowerCase() !== signing.key.agentAddress.toLowerCase();
        if (signedByReplacedKey) return this.sendFresh(row, last.n + 1, { known });
        signature = await signForEngine(signing.signer, last.stored.prepared);
      }
      judged = this.judge(await this.submit(admitted.actor, last.key, signature));
    }
    if (judged.kind === 'filled' || judged.kind === 'pending') return this.act(row, judged);

    const venue = await this.deps.door.venue();
    const now = this.deps.now();
    const account: UserVenueAccount = { venueId: row.venueId, owner: row.owner, subAccount: null };
    const market = known ?? (await venue.markets(null)).value.find((m) => m.symbol === row.symbol);
    const feedStale = !market || !market.mark.known || (market.feed.known && market.feed.value.state === 'stale');

    if (judged.kind === 'feed_stale') {
      const held = await heldPositions(venue, account, row.createdAt).catch((err) => {
        if (err instanceof VenueRefusalError && err.refusal.code === 'feed_stale') return null;
        throw err;
      });
      if (held && positionEnded(row, held)) {
        const prior = await this.filledOfTries(reader, tries);
        if (prior && prior.filled !== ZERO && prior.order) return this.settle(row, prior.order, null);
        await this.deps.store.note(row.id, null, now);
        await this.deps.store.move(row.id, 'firing', 'cancelled', now, { cancelReason: 'position_closed' });
        return;
      }
      if (feedStale) {
        await this.deps.store.note(
          row.id,
          `our engine could not send the closing order because the ${row.symbol} feed is stale (${judged.detail}); it tries again once prices return`,
          now,
        );
        return;
      }
      return this.sendFresh(row, last.n + 1, { known: market });
    }

    const intent = last.stored.prepared.intent;
    const worst = intent.kind === 'place_order' ? intent.price : null;
    if (worst !== null && (!market || !market.mark.known)) {
      const now = this.deps.now();
      const account: UserVenueAccount = { venueId: row.venueId, owner: row.owner, subAccount: null };
      const held = await heldPositions(venue, account, row.createdAt);
      if (positionEnded(row, held)) {
        await this.deps.store.note(row.id, null, now);
        await this.deps.store.move(row.id, 'firing', 'cancelled', now, { cancelReason: 'position_closed' });
        return;
      }
      await this.deps.store.note(row.id, `our engine could not read a mark price for ${row.symbol}; it tries again on every pass`, now);
      return;
    }
    const ranPast =
      worst !== null &&
      market?.mark.known === true &&
      (row.side === 'sell' ? compare(market.mark.value, worst) < 0 : compare(market.mark.value, worst) > 0);

    if (judged.kind === 'partial') {
      const prior = await this.filledOfTries(reader, tries, { key: last.key, order: judged.order });
      if (prior === null) {
        await this.deps.store.note(row.id, NOT_ANSWERED, now);
        return;
      }
      const remainingTarget = sub(row.quantity, prior.filled);
      if (compare(remainingTarget, ZERO) <= 0) return this.settle(row, judged.order, null);
      const held = await heldPositions(venue, account, row.createdAt).catch((err) => {
        if (err instanceof VenueRefusalError && err.refusal.code === 'feed_stale') return null;
        throw err;
      });
      if (held && positionEnded(row, held)) return this.settle(row, judged.order, null);
      if (feedStale) {
        await this.deps.store.note(
          row.id,
          `our engine closed ${formatAmount(prior.filled)} of ${formatAmount(row.quantity)} ${row.symbol}; ${formatAmount(remainingTarget)} remains open while prices are unavailable`,
          now,
        );
        return;
      }
      const lastAt = last.stored.lastOutcome?.definite ? last.stored.lastOutcome.asOf.getTime() : last.stored.createdAt.getTime();
      if (!ranPast && now.getTime() - lastAt < PARTIAL_RETRY_MS) {
        await this.deps.store.note(
          row.id,
          `our engine closed ${formatAmount(prior.filled)} of ${formatAmount(row.quantity)} ${row.symbol}; ${formatAmount(remainingTarget)} remains open and it tries again`,
          now,
        );
        return;
      }
      return this.sendFresh(row, last.n + 1, { known: market, remaining: remainingTarget });
    }

    if (!ranPast) {
      const again = judged.passes ? tryAgain(missedOf(tries), now) : 'over';
      if (again === 'now') return this.sendFresh(row, last.n + 1, { known: market });
      if (again === 'wait') return this.deps.store.note(row.id, goesOn(judged.detail), now);
      const prior = tries.length > 1 ? await this.filledOfTries(reader, tries.slice(0, -1)) : null;
      const detail =
        prior && prior.filled !== ZERO
          ? `closed ${formatAmount(prior.filled)} of ${formatAmount(row.quantity)} ${row.symbol}; remaining close failed: ${judged.detail}`
          : judged.detail;
      return this.settle(row, null, detail);
    }
    return this.sendFresh(row, last.n + 1, { known: market });
  }

  private async sendFresh(
    row: EngineProtection,
    n: number,
    opts?: { readonly known?: UserVenueMarket; readonly remaining?: Amount },
  ): Promise<void> {
    const known = opts?.known;
    const remainingOverride = opts?.remaining;
    const now = this.deps.now();
    const key = tryKey(row, n);
    const reader = engineActor(row.userId, 'none');
    const account: UserVenueAccount = { venueId: row.venueId, owner: row.owner, subAccount: null };
    const venue = await this.deps.door.venue();
    const market = known ?? (await venue.markets(null)).value.find((m) => m.symbol === row.symbol);
    let priorFilled = ZERO;
    let priorOrder: UserVenueOrder | null = null;
    if (remainingOverride !== undefined) {
      priorFilled = sub(row.quantity, remainingOverride);
    } else if (n > 1) {
      const prior = await this.filledOfTries(reader, await this.allTries(reader, row));
      if (prior === null) {
        await this.deps.store.note(row.id, NOT_ANSWERED, now);
        return;
      }
      priorFilled = prior.filled;
      priorOrder = prior.order;
    }
    const targetQuantity = remainingOverride ?? sub(row.quantity, priorFilled);
    if (compare(targetQuantity, ZERO) <= 0 && priorOrder) return this.settle(row, priorOrder, null);
    const held = await heldPositions(venue, account, row.createdAt).catch((err) => {
      if (err instanceof VenueRefusalError && err.refusal.code === 'feed_stale') return null;
      throw err;
    });
    if (held && positionEnded(row, held)) {
      if (priorFilled !== ZERO && priorOrder) return this.settle(row, priorOrder, null);
      await this.deps.store.note(row.id, null, now);
      await this.deps.store.move(row.id, 'firing', 'cancelled', now, { cancelReason: 'position_closed' });
      return;
    }
    if (!held || !market || !market.mark.known || (market.feed.known && market.feed.value.state === 'stale')) {
      const note =
        !market || !market.mark.known
          ? `our engine could not read a mark price for ${row.symbol}; it tries again on every pass`
          : `our engine could not send the closing order while ${row.symbol} prices are unavailable; it tries again once prices return`;
      await this.deps.store.note(row.id, note, now);
      return;
    }
    const signedSize = held.signed.get(row.symbol) ?? ZERO;
    const positionSize = signedSize < ZERO ? -signedSize : signedSize;
    const intent: PlaceUserOrderIntent = {
      kind: 'place_order',
      symbol: row.symbol,
      side: row.side,
      type: 'market',
      amount: min(targetQuantity, positionSize),
      price: this.worstPrice(row.side, market.mark.value, market.tickSize),
      timeInForce: 'IOC',
      reduceOnly: true,
      clientOrderKey: key,
      builderFee: null,
    };
    const withPartialContext = (detail: string): string =>
      priorFilled !== ZERO ? `closed ${formatAmount(priorFilled)} of ${formatAmount(row.quantity)} ${row.symbol}; ${detail}` : detail;
    const admitted = await admitEngineOrder(this.deps, row);
    if ('refusal' in admitted) return this.settle(row, null, withPartialContext(admitted.refusal));
    const { actor } = admitted;
    const signing = await this.signing(row);
    if (!signing) {
      return this.settle(
        row,
        null,
        withPartialContext('your protection agent permission has been stopped or expired, so our engine sent no order'),
      );
    }
    let answer: PreparedAnswer;
    try {
      answer = await this.deps.door.prepare(
        actor,
        {
          owner: row.owner,
          signer: { role: 'agent', address: signing.key.agentAddress },
          intent,
        },
        { protectionEngine: true },
      );
    } catch (err) {
      if (err instanceof AuthError)
        return this.settle(row, null, withPartialContext(`your verification level no longer allows an order (${err.message})`));
      throw err;
    }
    const signature = await signForEngine(signing.signer, answer.prepared);
    const judged = this.judge(await this.submit(actor, answer.actionKey, signature));
    if (judged.kind === 'feed_stale') {
      await this.deps.store.note(
        row.id,
        `our engine could not send the closing order because the ${row.symbol} feed is stale (${judged.detail}); it tries again once prices return`,
        this.deps.now(),
      );
      return;
    }
    if (judged.kind === 'partial') {
      const totalFilled = add(priorFilled, judged.order.filled);
      const remaining = sub(row.quantity, totalFilled);
      if (compare(remaining, ZERO) <= 0) return this.settle(row, judged.order, null);
      await this.deps.store.note(
        row.id,
        `our engine closed ${formatAmount(totalFilled)} of ${formatAmount(row.quantity)} ${row.symbol}; ${formatAmount(remaining)} remains open and it tries again`,
        this.deps.now(),
      );
      return;
    }
    if (judged.kind === 'ended') {
      if (judged.passes) return this.deps.store.note(row.id, goesOn(judged.detail), this.deps.now());
      const detail =
        priorFilled !== ZERO
          ? `closed ${formatAmount(priorFilled)} of ${formatAmount(row.quantity)} ${row.symbol}; remaining close failed: ${judged.detail}`
          : judged.detail;
      return this.act(row, { kind: 'failed', detail });
    }
    return this.act(row, judged);
  }

  private async signing(row: EngineProtection) {
    this.requireSeed();
    const venue = await this.deps.door.venue();
    return this.keys.signingKeyFor({ userId: row.userId, venueId: row.venueId, owner: row.owner, kind: 'protections' }, { venue });
  }

  private async submit(actor: Principal, key: string, signature: VenueSignature) {
    try {
      const outcome = (await this.deps.door.submit(actor, key, signature, { protectionEngine: true })).outcome;
      if (!outcome.definite) return { pending: true as const };
      return outcome.accepted ? { order: outcome.order } : { refusal: outcome.refusal };
    } catch (err) {
      if (err instanceof VenueRefusalError && !venueNotAsked(err)) return { refusal: err.refusal, unsent: true as const };
      throw err;
    }
  }

  private judge(
    answer:
      | { readonly pending: true }
      | { readonly order: UserVenueOrder | null }
      | { readonly refusal: VenueRefusal | null; readonly unsent?: true },
  ):
    | { kind: 'filled'; order: UserVenueOrder }
    | { kind: 'partial'; order: UserVenueOrder }
    | { kind: 'pending' }
    | { kind: 'feed_stale'; detail: string }
    | { kind: 'ended'; detail: string; passes: boolean } {
    if ('pending' in answer) return { kind: 'pending' };
    if ('refusal' in answer) {
      const detail = answer.refusal?.detail ?? 'the venue refused the order';
      if (answer.refusal?.code === 'feed_stale') return { kind: 'feed_stale', detail };
      const { refusal, unsent } = answer;
      return { kind: 'ended', detail, passes: refusal === null || (unsent ? passesUnsent : passes)(refusal.code) };
    }
    const order = answer.order;
    if (!order || restsStill(order)) return { kind: 'pending' };
    if (order.filled !== ZERO) return compare(order.filled, order.amount) < 0 ? { kind: 'partial', order } : { kind: 'filled', order };
    return { kind: 'ended', detail: `the venue filled nothing of the order our engine sent (${order.status})`, passes: true };
  }

  private async act(
    row: EngineProtection,
    judged: { kind: 'filled'; order: UserVenueOrder } | { kind: 'pending' } | { kind: 'failed'; detail: string },
  ): Promise<void> {
    if (judged.kind === 'filled') return this.settle(row, judged.order, null);
    if (judged.kind === 'failed') return this.settle(row, null, judged.detail);
    await this.deps.store.note(row.id, NOT_ANSWERED, this.deps.now());
  }

  private async settle(row: EngineProtection, order: UserVenueOrder | null, refusal: string | null): Promise<void> {
    const at = this.deps.now();
    if (order && order.filled !== ZERO) {
      await this.deps.store.note(row.id, null, at);
      await this.deps.store.move(row.id, 'firing', 'fired', at, { firedAt: at });
      return;
    }
    const failure = refusal ?? `the venue filled nothing of the order our engine sent (${order?.status ?? 'no answer'})`;
    const unprotected = (await this.leftOpen(row).catch(() => null)) ?? row.quantity;
    await this.deps.store.move(row.id, 'firing', 'failed', at, { firedAt: at, failure, ...(unprotected ? { unprotected } : {}) });
  }

  private async allTries(
    reader: Principal,
    row: EngineProtection,
  ): Promise<readonly { readonly key: string; readonly n: number; readonly stored: StoredVenueAction }[]> {
    const first = await this.deps.door.stored(reader, fireKey(row));
    if (!first) return [];
    const list: { readonly key: string; readonly n: number; readonly stored: StoredVenueAction }[] = [
      { key: first.businessKey, n: 1, stored: first },
    ];
    for (const stored of await this.deps.door.storedByPrefix(reader, `${fireKey(row)}${TRY_INFIX}`)) {
      const n = Number(stored.businessKey.slice(fireKey(row).length + TRY_INFIX.length));
      if (Number.isInteger(n) && n > 1) list.push({ key: stored.businessKey, n, stored });
    }
    list.sort((a, b) => a.n - b.n);
    return list;
  }

  private async filledOfTries(
    reader: Principal,
    tries: readonly { readonly key: string; readonly n: number; readonly stored: StoredVenueAction }[],
    knownLast?: { readonly key: string; readonly order: UserVenueOrder },
  ): Promise<{ readonly filled: Amount; readonly order: UserVenueOrder | null } | null> {
    let filled = ZERO;
    let lastFilled: UserVenueOrder | null = null;
    for (const t of tries) {
      if (knownLast && t.key === knownLast.key) {
        if (knownLast.order.filled !== ZERO) {
          filled = add(filled, knownLast.order.filled);
          lastFilled = knownLast.order;
        }
        continue;
      }
      const read = await this.deps.door.orderByKey(reader, t.key);
      if (read.state === 'unknown') return null;
      if (read.state === 'accepted') {
        if (!read.order || restsStill(read.order)) return null;
        if (read.order.filled !== ZERO) {
          filled = add(filled, read.order.filled);
          lastFilled = read.order;
        }
      }
    }
    return { filled, order: lastFilled };
  }

  private async lastTry(
    reader: Principal,
    row: EngineProtection,
  ): Promise<{ readonly key: string; readonly n: number; readonly stored: StoredVenueAction } | null> {
    return (await this.allTries(reader, row)).at(-1) ?? null;
  }
}

const PARTIAL_RETRY_MS = 15_000;

const goesOn = (detail: string) => `our engine could not send the closing order (${detail}); it tries again`;

/** The tries in a row, up to the last, that closed nothing for now. By the time we sent them, never by the exchange's clock. */
function missedOf(tries: readonly { readonly stored: StoredVenueAction }[]): Missed {
  const closedNothing = ({ stored: { lastOutcome: said } }: { readonly stored: StoredVenueAction }) =>
    said?.definite === true && (said.accepted ? said.order?.filled === ZERO : passes(said.refusal.code));
  const from = tries.findLastIndex((one, i) => i < tries.length - 1 && !closedNothing(one)) + 1;
  const at = (stored: StoredVenueAction | undefined) => stored?.sentAt ?? stored?.createdAt ?? new Date(0);
  const last = tries.at(-1)?.stored;
  const said = last?.lastOutcome;
  return {
    times: tries.length - from,
    since: at(tries[from]?.stored),
    last: at(last),
    retryAfterSeconds: said?.definite && !said.accepted ? said.refusal.retryAfterSeconds : undefined,
  };
}

const clientIdOf = (venueId: string, key: string): string | null => {
  try {
    return venueClientOrderId(venueId, key).toLowerCase();
  } catch {
    return null;
  }
};

const handOverKey = (row: EngineProtection) => `protection:${row.owner}:stop_market:frozen-${row.id}`;

/** Said with the stop when a freeze ends it here and the exchange can't have it. */
const staysHere = (why: string) => new ProtectionError('trade.protection_final', `it could not go to the exchange: ${why}`, 409);

/** An exchange that is away, prices that are missing or an order still on its way pass. Every other no stays one. */
function mayTakeLater(err: unknown): boolean {
  if (err instanceof ProtectionError) return err.status >= 500;
  if (err instanceof VenueRefusalError) return isVenueAwayError(err);
  if (err instanceof UserVenueDoorError) return err.status >= 500 || err.code === 'trade.venue_market_busy';
  return true;
}

/** Where it stands now. One that follows the price stands behind the best it has seen. */
function triggerNow({ kind, side, triggerPrice, bestPrice, trailingDistance }: EngineProtection): Amount | null {
  if (kind !== 'trailing_stop') return triggerPrice;
  if (bestPrice === null || trailingDistance === null) return null;
  return side === 'sell' ? sub(bestPrice, trailingDistance) : add(bestPrice, trailingDistance);
}
const reached = (side: 'buy' | 'sell', price: Amount, trigger: Amount): boolean =>
  side === 'sell' ? compare(price, trigger) <= 0 : compare(price, trigger) >= 0;
const ceilTo = (value: Amount, step: Amount): Amount => {
  const down = floorTo(value, step);
  return down === value ? value : add(down, step);
};

const fireKey = (row: EngineProtection) => `protection:fire:${row.owner}:${row.clientKey}`;

const TRY_INFIX = ':try:';
const tryKey = (row: EngineProtection, n: number) => (n === 1 ? fireKey(row) : `${fireKey(row)}${TRY_INFIX}${n}`);

const NOT_ANSWERED =
  'the venue has not answered the closing order our engine sent, so the position may still be open; our engine reads it back and sends it again on every pass';

const noOrderYet = (err: unknown): null => {
  if (err instanceof UserVenueDoorError && err.code === 'trade.venue_action_unknown') return null;
  throw err;
};

function engineView(row: EngineProtection, order: UserVenueOrder | null): ProtectionView {
  const current = row.kind === 'trailing_stop' ? triggerNow(row) : null;
  const status: ProtectionView['status'] =
    row.status === 'armed'
      ? 'armed'
      : row.status === 'firing'
        ? 'triggered'
        : row.status === 'fired'
          ? 'filled'
          : row.status === 'failed'
            ? 'failed'
            : 'cancelled';
  return {
    id: row.id,
    kind: row.kind,
    role: 'stop_loss',
    restsOn: 'engine',
    label: ENGINE_LABEL,
    symbol: row.symbol,
    side: row.side,
    quantity: formatAmount(row.quantity),
    triggerSource: row.triggerSource,
    triggerPrice: row.triggerPrice === null ? null : formatAmount(row.triggerPrice),
    limitPrice: null,
    trailingDistance: row.trailingDistance === null ? null : formatAmount(row.trailingDistance),
    currentTrigger: current === null ? null : formatAmount(current),
    status,
    failure: row.failure,
    cancelReason: row.cancelReason,
    venueOrderId: order?.venueOrderId ?? null,
    venueClientOrderId: order?.venueClientOrderId ?? null,
    parentClientOrderId: null,
    agentPermission: { agentAddress: row.agentAddress },
    clientOrderId: row.clientKey,
    actionKey: null,
    placedAt: row.createdAt.toISOString(),
  };
}

const movedKind = ({ type }: UserVenueOrder, { role, trail }: VenueTrigger): ProtectionKind =>
  trail
    ? 'trailing_stop'
    : role === 'take_profit'
      ? type === 'limit'
        ? 'take_profit_limit'
        : 'take_profit'
      : type === 'limit'
        ? 'stop_limit'
        : 'stop_loss';

function venueView(o: VenueOrderByKey): ProtectionView | null {
  const placed = /^protection:0x[0-9a-f]{40}:(take_profit_limit|take_profit|stop_loss|stop_market|stop_limit|trailing_stop):(.+)$/.exec(
    o.clientOrderKey,
  );
  const moved = placed ? null : /^trigger-move:0x[0-9a-f]{40}:(.+)$/.exec(o.clientOrderKey);
  const sentWithEntry = placed || moved ? null : /^order:0x[0-9a-f]{40}:(.+:(?:take_profit|stop_loss))$/.exec(o.clientOrderKey);
  const clientOrderId = placed?.[2] ?? moved?.[1] ?? sentWithEntry?.[1];
  const order = o.order;
  const trigger = order?.trigger;
  if (clientOrderId === undefined || !order || !trigger) return null;
  const kind = placed ? (placed[1] as ProtectionKind) : movedKind(order, trigger);
  const status: ProtectionView['status'] =
    trigger.state === 'failed'
      ? 'failed'
      : order.status === 'filled'
        ? 'filled'
        : order.status === 'canceled' || order.status === 'rejected' || order.status === 'expired'
          ? order.filled !== ZERO
            ? 'filled'
            : 'cancelled'
          : trigger.state === 'triggered'
            ? 'triggered'
            : 'armed';
  return {
    id: o.actionKey,
    kind,
    role: trigger.role,
    restsOn: 'venue',
    label: VENUE_LABEL,
    symbol: order.symbol,
    side: order.side,
    quantity: formatAmount(order.amount),
    triggerSource: trigger.source,
    triggerPrice: formatAmount(trigger.price),
    limitPrice: atLimit(kind) ? formatAmount(order.price) : null,
    trailingDistance: trigger.trail?.by === 'price' ? formatAmount(trigger.trail.retracement) : null,
    trailingPercent: trigger.trail?.by === 'percent' ? formatAmount(trigger.trail.retracement) : null,
    currentTrigger: trigger.trail ? formatAmount(trigger.price) : null,
    status,
    failure: trigger.failure,
    cancelReason: order.cancelReason ?? null,
    venueOrderId: order.venueOrderId,
    venueClientOrderId: order.venueClientOrderId,
    parentClientOrderId: order.parentClientOrderId ?? null,
    agentPermission: null,
    clientOrderId,
    actionKey: o.clientOrderKey,
    placedAt: o.placedAt?.toISOString() ?? null,
  };
}
