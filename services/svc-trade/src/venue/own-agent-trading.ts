import { add, compare, div, formatAmount, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { Principal } from '@intafaced/auth';
import type { TypedDataDefinition } from 'viem';
import {
  AgentCapError,
  CappedAgentSigner,
  VenueRefusalError,
  assertAgentCapWithinCeiling,
  hasSubAccountReads,
  isTestVenue,
  type AgentCap,
  type AgentCapMarks,
  type PlaceUserOrderIntent,
  type PreparedVenueAction,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueMarket,
  type UserVenueOrder,
  type VenueIntent,
  type VenueRefusal,
  type VenueSignature,
  type VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import { AgentAccountError, assertPerson, capErrorAs, type AgentAccountValues } from './agent-account.js';
import { AgentVenueRefusal } from './agent-orders.js';
import { agentAddressFor, agentKeyFor } from './agent-key.js';
import {
  allowanceLeft,
  type AllowancePeriod,
  type AllowanceRecord,
  type AllowanceStore,
  type DrawRecord,
} from './own-agent-allowance-store.js';
import type { AgentEventStore } from './own-agent-plan-store.js';
import type { OwnAgentPolicy } from './own-agent-policy-client.js';
import type { AccountFreezeRead } from '../quant/live-run/ports.js';
import { mayStillLand } from './may-still-land.js';
import { assertNotSelfFrozen, freezePrincipal } from './self-freeze.js';
import type { SentBy } from './by-itself.js';
import { AGENT_ORDER_PREFIX, UserVenueDoorError, type UserVenueDoor } from './user-venue-door.js';
import { venueBoundPrice } from './venue-price.js';

export type OwnAgentTradingCode =
  | 'agents.allowance_amount_unset'
  | 'agents.allowance_amount_invalid'
  | 'agents.allowance_period_unset'
  | 'agents.allowance_request_invalid'
  | 'agents.allowance_unknown'
  | 'agents.allowance_live'
  | 'agents.allowance_reused'
  | 'agents.order_refused'
  | 'agents.allowance_unset'
  | 'agents.allowance_not_signed'
  | 'agents.allowance_ended'
  | 'agents.allowance_revoked'
  | 'agents.allowance_exceeded'
  | 'agents.allowance_action_unknown'
  | 'agents.allowance_action_signed'
  | 'agents.allowance_sub_account_unknown'
  | 'agents.policy_unavailable'
  | 'agents.order_market_unknown'
  | 'agents.order_price_unknown';

export class OwnAgentTradingError extends AgentAccountError {
  constructor(code: OwnAgentTradingCode | string, message: string, status: number, detail: Record<string, unknown> = {}) {
    super(code as never, message, status, detail);
    this.name = 'OwnAgentTradingError';
  }
}

export interface OwnAgentTradingDeps {
  readonly door: UserVenueDoor;
  readonly store: AllowanceStore;
  readonly policy: OwnAgentPolicy | null;
  readonly events?: AgentEventStore;
  readonly values: AgentAccountValues;
  readonly freeze: AccountFreezeRead | null;
  readonly now: () => Date;
}

const ALLOWANCE_PERIODS: readonly AllowancePeriod[] = ['day', 'week', 'month'];
const PERIOD_MS: Record<AllowancePeriod, number> = { day: 86_400_000, week: 7 * 86_400_000, month: 30 * 86_400_000 };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ADDRESS_RE = /^0x[0-9a-f]{40}$/;
const DECIMAL_RE = /^[0-9]+(\.[0-9]+)?$/;
const TWO = parseAmount('2');
const TEN_THOUSAND = parseAmount('10000');

export const allowanceApproveKey = (allowanceId: string) => `agent:allowance:${allowanceId}:approve`;
export const allowanceRevokeKey = (allowanceId: string) => `agent:allowance:${allowanceId}:revoke`;
export const ownAgentOrderKey = (agentId: string, orderId: string) => `${AGENT_ORDER_PREFIX}${agentId}:${orderId}`;

export interface AllowanceNext {
  readonly actionKey: string;
  readonly step: 'approve_agent' | 'revoke_agent';
  readonly prepared: PreparedVenueAction;
  readonly signed: boolean;
}

export interface AllowanceView {
  readonly allowanceId: string;
  readonly agentId: string;
  readonly status: 'signing' | 'active' | 'ended' | 'revoked' | 'abandoned';
  readonly owner: string;
  readonly subAccount: string;
  readonly asset: string;
  readonly amount: Amount;
  readonly left: Amount;
  readonly period: AllowancePeriod;
  readonly endsAt: Date;
  readonly agentAddress: string;
  readonly permissionOnVenue: boolean;
  readonly agentKeyHeld: boolean;
  readonly revokedAt: Date | null;
  readonly next: AllowanceNext | null;
  readonly refusal: VenueRefusal | null;
  readonly test: boolean;
}

export interface OwnAgentOrderPreview {
  readonly allowanceId: string;
  readonly subAccount: string;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly type: 'market' | 'limit';
  readonly size: Amount;
  readonly price: Amount;
  readonly notional: Amount;
  readonly asset: string;
  readonly fee: { readonly asset: string; readonly amount: Amount } | null;
  readonly left: Amount;
  readonly test: boolean;
}

export interface OwnAgentOrderView {
  readonly orderId: string;
  readonly actionKey: string;
  readonly allowanceId: string;
  readonly subAccount: string;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly type: 'market' | 'limit';
  readonly size: Amount;
  readonly price: Amount;
  readonly signedBy: string;
  readonly state: 'accepted' | 'refused' | 'unknown' | 'unsent';
  readonly order: UserVenueOrder | null;
  readonly refusal: VenueRefusal | null;
  readonly replayed: boolean;
  readonly test: boolean;
  readonly placedAt: Date;
}

export interface OwnAgentPnlDay {
  readonly day: string;
  readonly realised: Amount;
}

export interface OwnAgentPnlFill {
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly amount: Amount;
  readonly price: Amount;
  readonly realised: Amount;
  readonly filledAt: Date;
}

export interface OwnAgentPnlView {
  readonly asset: string | null;
  readonly days: readonly OwnAgentPnlDay[];
  readonly today: Amount;
  readonly week: Amount;
  readonly total: Amount;
  readonly fills: number;
  readonly best: OwnAgentPnlFill | null;
  readonly worst: OwnAgentPnlFill | null;
  readonly asOf: Date;
  readonly test: boolean;
}

const PNL_DAYS = 30;
const DAY_MS = 86_400_000;
const utcDay = (at: Date) => at.toISOString().slice(0, 10);

function fail(code: OwnAgentTradingCode, message: string, status: number, detail: Record<string, unknown> = {}): never {
  throw new OwnAgentTradingError(code, message, status, detail);
}

function uuid(value: unknown, label: string): string {
  const v = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!UUID_RE.test(v)) fail('agents.allowance_request_invalid', `${label} must be a UUID`, 400);
  return v;
}

function address(value: unknown, label: string): string {
  const v = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!ADDRESS_RE.test(v)) fail('agents.allowance_request_invalid', `${label} must be an address (0x and 40 hex)`, 400);
  return v;
}

function amountField(value: unknown, field: string, blankCode: OwnAgentTradingCode): Amount {
  const text = typeof value === 'string' ? value.trim() : typeof value === 'bigint' ? formatAmount(value) : '';
  if (text === '') fail(blankCode, `${field} is blank`, 422, { field });
  if (!DECIMAL_RE.test(text))
    fail('agents.allowance_amount_invalid', `${field} must be a decimal string (never a JSON number)`, 422, { field });
  const v = parseAmount(text);
  if (compare(v, ZERO) <= 0) fail('agents.allowance_amount_invalid', `${field} must be above zero`, 422, { field });
  return v;
}

interface Signed {
  readonly key: string;
  readonly signature: VenueSignature;
  readonly venue: UserVenue;
  readonly sentBy: SentBy;
}

export class OwnAgentTrading {
  private readonly signers = new Map<string, CappedAgentSigner>();
  private readonly marks = new Map<string, Map<string, Amount | null>>();

  constructor(private readonly deps: OwnAgentTradingDeps) {}

  private async venue(): Promise<UserVenue> {
    return this.deps.door.venue();
  }

  private sub(a: AllowanceRecord): UserVenueAccount {
    return { venueId: a.venueId, owner: a.owner, subAccount: a.subAccount };
  }

  private seed(): string {
    const seed = this.deps.values.keySeed;
    if (seed === null) {
      throw new AgentAccountError(
        'agents.agent_key_unset',
        'the agent key secret is not set (owner value blank), so no agent can be approved',
        422,
      );
    }
    return seed;
  }

  async assertPolicy(userId: string, agentId: string, subAccount: string | null): Promise<void> {
    const account = subAccount === null ? 'main' : (`sub:${subAccount}` as const);
    const answer = this.deps.policy ? await this.deps.policy.check(userId, agentId, 'place_order', account) : null;
    if (answer === null) {
      fail('agents.policy_unavailable', "the agent's rules could not be checked just now; nothing was granted or sent", 503);
    }
    if (!answer.allowed) {
      throw new OwnAgentTradingError(
        answer.code,
        answer.code === 'agents.agent.paused'
          ? 'this agent is paused, so it sends no order'
          : `the agent's rules refuse an order on ${subAccount === null ? 'the main account' : `sub-account ${subAccount}`}: ${answer.code}`,
        403,
        { account },
      );
    }
  }

  async grant(principal: Principal, agentIdRaw: string, req: Record<string, unknown>): Promise<AllowanceView> {
    assertPerson(principal);
    const agentId = uuid(agentIdRaw, 'agentId');
    const allowanceId = uuid(req.allowanceId, 'allowanceId');
    const amount = amountField(req.amount, 'amount', 'agents.allowance_amount_unset');
    const periodText = typeof req.period === 'string' ? req.period.trim() : '';
    if (!ALLOWANCE_PERIODS.includes(periodText as AllowancePeriod)) {
      fail('agents.allowance_period_unset', `period must be one of ${ALLOWANCE_PERIODS.join(', ')}`, 422, { field: 'period' });
    }
    const period = periodText as AllowancePeriod;
    const owner = address(req.owner, 'owner');
    const subAccount = address(req.subAccount, 'subAccount');
    const v = this.deps.values;
    if (v.asset === null) {
      throw new AgentAccountError('agents.account_asset_unset', 'the owner has published no asset an agent allowance is counted in', 422);
    }
    if (v.ceiling === null) {
      throw new AgentAccountError(
        'agents.account_ceiling_unset',
        'the owner has published no ceiling for an agent allowance, so none can be granted',
        422,
      );
    }
    try {
      assertAgentCapWithinCeiling(amount, v.ceiling, v.asset);
    } catch (error) {
      capErrorAs(error);
    }
    const seed = this.seed();
    await assertNotSelfFrozen(this.deps.freeze, principal.userId, 'granting an agent an allowance');
    const existing = await this.deps.store.find(principal.userId, allowanceId);
    if (existing) {
      if (
        existing.agentId !== agentId ||
        existing.amount !== amount ||
        existing.period !== period ||
        existing.subAccount !== subAccount ||
        existing.owner !== owner
      ) {
        fail('agents.allowance_reused', `allowance ${allowanceId} was granted with other terms; a new allowance needs a new id`, 409);
      }
      return this.advance(principal, existing);
    }
    await this.assertPolicy(principal.userId, agentId, subAccount);
    const venue = await this.venue();
    if (!hasSubAccountReads(venue)) {
      throw new AgentAccountError('agents.account_venue_no_sub_accounts', `${venue.venue.displayName} offers no sub-accounts`, 422);
    }
    const listed = (await venue.subAccounts({ venueId: venue.venue.id, owner, subAccount: null }, subAccount)).value;
    if (!listed.some((s) => s.subAccount.toLowerCase() === subAccount)) {
      fail('agents.allowance_sub_account_unknown', `the venue lists no sub-account ${subAccount} under ${owner}`, 422);
    }
    const now = this.deps.now();
    const record: AllowanceRecord = {
      userId: principal.userId,
      allowanceId,
      agentId,
      venueId: venue.venue.id,
      owner,
      subAccount,
      asset: v.asset,
      amount,
      period,
      agentAddress: agentAddressFor(seed, principal.userId, `allowance:${allowanceId}`),
      status: 'signing',
      createdAt: now,
      endsAt: new Date(now.getTime() + PERIOD_MS[period]),
      activeAt: null,
      revokedAt: null,
    };
    const stored = await this.deps.store.insertOnce(record);
    if ('live' in stored) {
      fail('agents.allowance_live', 'this agent already has an allowance; revoke it before granting another', 409, {
        allowanceId: stored.live.allowanceId,
      });
    }
    return this.advance(principal, stored.stored);
  }

  async list(principal: Principal, agentIdRaw: string): Promise<readonly AllowanceView[]> {
    assertPerson(principal);
    const agentId = uuid(agentIdRaw, 'agentId');
    const rows = await this.deps.store.listForAgent(principal.userId, agentId);
    return Promise.all(rows.map((a) => this.advance(principal, a)));
  }

  private async allowance(principal: Principal, agentId: string, allowanceIdRaw: unknown): Promise<AllowanceRecord> {
    const allowanceId = uuid(allowanceIdRaw, 'allowanceId');
    const a = await this.deps.store.find(principal.userId, allowanceId);
    if (!a || a.agentId !== agentId) fail('agents.allowance_unknown', `no allowance ${allowanceId} for this agent`, 404);
    return a;
  }

  private async prepare(principal: Principal, a: AllowanceRecord, intent: VenueIntent, actionKey: string): Promise<AllowanceNext> {
    const answer = await this.deps.door.prepare(
      principal,
      { owner: a.owner, subAccount: a.subAccount, signer: { role: 'owner', address: a.owner }, intent, actionKey },
      { agentAccount: true },
    );
    return {
      actionKey: answer.actionKey,
      step: intent.kind === 'approve_agent' ? 'approve_agent' : 'revoke_agent',
      prepared: answer.prepared,
      signed: answer.signed,
    };
  }

  private async advance(principal: Principal, start: AllowanceRecord): Promise<AllowanceView> {
    let a = start;
    const venue = await this.venue();
    let next: AllowanceNext | null = null;
    let refusal: VenueRefusal | null = null;
    let onVenue = false;
    if (a.status === 'signing' || a.status === 'active' || a.status === 'revoked') {
      onVenue = (await venue.agents(this.sub(a))).value.some((x) => x.address.toLowerCase() === a.agentAddress);
    }
    if (a.status === 'signing') {
      if (onVenue) a = await this.deps.store.activate(a.userId, a.allowanceId, this.deps.now());
      else {
        const o = (await this.deps.door.stored(principal, allowanceApproveKey(a.allowanceId)))?.lastOutcome ?? null;
        if (o?.definite && !o.accepted) {
          refusal = o.refusal;
          a = await this.deps.store.abandon(a.userId, a.allowanceId);
        } else {
          next = await this.prepare(
            principal,
            a,
            { kind: 'approve_agent', agentAddress: a.agentAddress, agentName: `agent-${a.agentId.slice(0, 8)}`, validUntil: a.endsAt },
            allowanceApproveKey(a.allowanceId),
          );
        }
      }
    }
    if (a.status === 'revoked' && onVenue) {
      next = await this.prepare(principal, a, { kind: 'revoke_agent', agentAddress: a.agentAddress }, allowanceRevokeKey(a.allowanceId));
    }
    const draws = await this.deps.store.draws(a.userId, a.allowanceId);
    const ended = a.status === 'active' && this.deps.now().getTime() >= a.endsAt.getTime();
    return {
      allowanceId: a.allowanceId,
      agentId: a.agentId,
      status: ended ? 'ended' : a.status,
      owner: a.owner,
      subAccount: a.subAccount,
      asset: a.asset,
      amount: a.amount,
      left: allowanceLeft(a.amount, draws),
      period: a.period,
      endsAt: a.endsAt,
      agentAddress: a.agentAddress,
      permissionOnVenue: onVenue,
      agentKeyHeld: this.signers.has(a.agentAddress),
      revokedAt: a.revokedAt,
      next,
      refusal,
      test: isTestVenue(venue.venue),
    };
  }

  async submit(principal: Principal, agentIdRaw: string, allowanceIdRaw: string, actionKey: unknown, signature: VenueSignature) {
    assertPerson(principal);
    const agentId = uuid(agentIdRaw, 'agentId');
    const a = await this.allowance(principal, agentId, allowanceIdRaw);
    const key = typeof actionKey === 'string' ? actionKey.trim() : '';
    const approve = key === allowanceApproveKey(a.allowanceId);
    if (!approve && key !== allowanceRevokeKey(a.allowanceId)) {
      fail('agents.allowance_action_unknown', `${JSON.stringify(key)} is not an action of allowance ${a.allowanceId}`, 404);
    }
    if (approve && a.status !== 'signing') {
      fail('agents.allowance_not_signed', `allowance ${a.allowanceId} is ${a.status}; its agent permission is no longer asked for`, 409);
    }
    if (!approve && a.status !== 'revoked') {
      fail('agents.allowance_action_unknown', `allowance ${a.allowanceId} is not revoked, so there is no revoke to send`, 409);
    }
    if (approve) await assertNotSelfFrozen(this.deps.freeze, a.userId, "signing an agent's permission");
    await this.deps.door.submit(principal, key, signature, { agentAccount: true });
    return this.advance(principal, (await this.deps.store.find(a.userId, a.allowanceId))!);
  }

  /** One step says whether its permission was signed and, where it wasn't, that nobody signs it any more. False: it was, or is being signed right now. */
  private async takenBack(principal: Principal, a: AllowanceRecord): Promise<boolean> {
    return !['signed', 'busy'].includes(await this.deps.door.withdrawUnsent(principal, allowanceApproveKey(a.allowanceId)));
  }

  async abandon(principal: Principal, agentIdRaw: string, allowanceIdRaw: string): Promise<AllowanceView> {
    assertPerson(principal);
    const agentId = uuid(agentIdRaw, 'agentId');
    const a = await this.allowance(principal, agentId, allowanceIdRaw);
    if (a.status !== 'signing') fail('agents.allowance_not_signed', `allowance ${a.allowanceId} is ${a.status}`, 409);
    if (!(await this.takenBack(principal, a))) {
      fail('agents.allowance_action_signed', 'the agent permission is signed, so it is read back from the venue, not abandoned', 409);
    }
    return this.advance(principal, await this.deps.store.abandon(a.userId, a.allowanceId));
  }

  async revoke(principal: Principal, agentIdRaw: string, allowanceIdRaw: string): Promise<AllowanceView> {
    assertPerson(principal);
    const agentId = uuid(agentIdRaw, 'agentId');
    const a = await this.allowance(principal, agentId, allowanceIdRaw);
    if (a.status === 'signing') return this.abandon(principal, agentIdRaw, allowanceIdRaw);
    const revoked = a.status === 'active' ? await this.deps.store.revoke(a.userId, a.allowanceId, this.deps.now()) : a;
    this.signers.delete(revoked.agentAddress);
    this.marks.delete(revoked.agentAddress);
    return this.advance(principal, revoked);
  }

  async applySelfFreeze(userId: string): Promise<{ readonly allowances: number }> {
    const live = await this.deps.store.listLive(userId);
    const now = this.deps.now();
    for (const a of live) {
      let current = a;
      if (current.status === 'signing') {
        if (await this.takenBack(freezePrincipal(userId, 'none'), current)) {
          await this.deps.store.abandon(current.userId, current.allowanceId);
          continue;
        }
        current = await this.deps.store.activate(current.userId, current.allowanceId, now);
      }
      if (current.status === 'active') await this.deps.store.revoke(current.userId, current.allowanceId, now);
      this.signers.delete(current.agentAddress);
      this.marks.delete(current.agentAddress);
    }
    return { allowances: live.length };
  }

  private async usable(userId: string, agentId: string): Promise<AllowanceRecord> {
    const rows = await this.deps.store.listForAgent(userId, agentId);
    const live = rows.find((r) => r.status === 'signing' || r.status === 'active');
    if (!live) {
      const last = rows[0];
      if (last?.status === 'revoked') {
        fail('agents.allowance_revoked', 'this agent’s allowance was revoked, so it places no order; nothing was sent', 409);
      }
      fail(
        'agents.allowance_unset',
        'this agent has no allowance, and your wallet has signed no agent permission for it; nothing was sent',
        409,
      );
    }
    if (live.status === 'signing') {
      fail(
        'agents.allowance_not_signed',
        'the agent permission for this allowance is not signed by your wallet yet; nothing was sent',
        409,
      );
    }
    if (this.deps.now().getTime() >= live.endsAt.getTime()) {
      fail('agents.allowance_ended', `this agent's allowance ended at ${live.endsAt.toISOString()}; nothing was sent`, 409);
    }
    return live;
  }

  private async market(venue: UserVenue, _sub: UserVenueAccount, base: string, asset: string): Promise<UserVenueMarket> {
    const m = (await venue.markets(null)).value.find((x) => x.kind === 'spot' && x.baseAsset === base && x.quoteAsset === asset);
    if (!m) fail('agents.order_market_unknown', `${venue.venue.displayName} lists no ${base}-${asset} spot market`, 422);
    return m;
  }

  private async terms(
    venue: UserVenue,
    a: AllowanceRecord,
    req: Record<string, unknown>,
  ): Promise<{ market: UserVenueMarket; side: 'buy' | 'sell'; type: 'market' | 'limit'; size: Amount; price: Amount }> {
    const side = req.side;
    if (side !== 'buy' && side !== 'sell') fail('agents.allowance_request_invalid', 'side must be buy or sell', 400);
    const type = req.type ?? 'market';
    if (type !== 'market' && type !== 'limit') fail('agents.allowance_request_invalid', 'type must be market or limit', 400);
    const base = typeof req.base === 'string' ? req.base.trim().toUpperCase() : '';
    if (!/^[A-Z0-9]{2,16}$/.test(base)) fail('agents.allowance_request_invalid', 'base must be an asset symbol', 400);
    const size = amountField(req.size, 'size', 'agents.allowance_amount_invalid');
    const market = await this.market(venue, this.sub(a), base, a.asset);
    if (type === 'limit') return { market, side, type, size, price: amountField(req.price, 'price', 'agents.allowance_amount_invalid') };
    const bps = this.deps.values.bounds.worstPriceBps;
    if (bps === null) {
      throw new AgentAccountError(
        'agents.price_bound_unset',
        'the owner has published no worst price against the mark for agent orders',
        422,
      );
    }
    const book = (await venue.book(market.symbol, 1)).value;
    const bid = book.bids[0]?.price;
    const ask = book.asks[0]?.price;
    if (bid === undefined || ask === undefined) {
      fail('agents.order_price_unknown', `${market.symbol} has no two-sided book just now, so no worst price can be set`, 422);
    }
    const mid = div(add(bid, ask), TWO, 'half-up');
    const worst =
      side === 'buy'
        ? venueBoundPrice('buy', {
            moved: div(mul(mid, add(TEN_THOUSAND, bps), 'floor'), TEN_THOUSAND, 'floor'),
            reference: mid,
            tick: market.tickSize,
          })
        : venueBoundPrice('sell', {
            moved: div(mul(mid, sub(TEN_THOUSAND, bps), 'ceil'), TEN_THOUSAND, 'ceil'),
            reference: mid,
            tick: market.tickSize,
          });
    return { market, side, type, size, price: worst };
  }

  private intent(
    key: string,
    t: { market: UserVenueMarket; side: 'buy' | 'sell'; type: 'market' | 'limit'; size: Amount; price: Amount },
  ): PlaceUserOrderIntent {
    return {
      kind: 'place_order',
      symbol: t.market.symbol,
      side: t.side,
      type: t.type,
      amount: t.size,
      price: t.price,
      timeInForce: t.type === 'market' ? 'IOC' : 'GTC',
      reduceOnly: false,
      clientOrderKey: key,
      builderFee: null,
    };
  }

  async rebalanceRoom(
    principal: Principal,
    agentIdRaw: string,
  ): Promise<{ agentId: string; allowance: AllowanceRecord; venue: UserVenue; account: UserVenueAccount; left: Amount }> {
    assertPerson(principal);
    const agentId = uuid(agentIdRaw, 'agentId');
    const a = await this.usable(principal.userId, agentId);
    await this.assertPolicy(principal.userId, agentId, a.subAccount);
    const venue = await this.venue();
    const left = allowanceLeft(a.amount, await this.deps.store.draws(a.userId, a.allowanceId));
    return { agentId, allowance: a, venue, account: this.sub(a), left };
  }

  async onTestVenue(): Promise<boolean> {
    return isTestVenue((await this.venue()).venue);
  }

  async quote(
    venue: UserVenue,
    a: AllowanceRecord,
    order: { readonly side: 'buy' | 'sell'; readonly base: string; readonly size: Amount },
  ): Promise<{ symbol: string; lotSize: Amount; tickSize: Amount; price: Amount; notional: Amount }> {
    const t = await this.terms(venue, a, { side: order.side, base: order.base, size: formatAmount(order.size), type: 'market' });
    return {
      symbol: t.market.symbol,
      lotSize: t.market.lotSize,
      tickSize: t.market.tickSize,
      price: t.price,
      notional: mul(t.size, t.price, 'ceil'),
    };
  }

  async preview(principal: Principal, agentIdRaw: string, req: Record<string, unknown>): Promise<OwnAgentOrderPreview> {
    assertPerson(principal);
    const agentId = uuid(agentIdRaw, 'agentId');
    const a = await this.usable(principal.userId, agentId);
    await this.assertPolicy(principal.userId, agentId, a.subAccount);
    const venue = await this.venue();
    const t = await this.terms(venue, a, req);
    const notional = mul(t.size, t.price, 'ceil');
    const left = allowanceLeft(a.amount, await this.deps.store.draws(a.userId, a.allowanceId));
    const preview = (await venue.preview(this.sub(a), this.intent(ownAgentOrderKey(agentId, 'preview'), t))).value;
    return {
      allowanceId: a.allowanceId,
      subAccount: a.subAccount,
      symbol: t.market.symbol,
      side: t.side,
      type: t.type,
      size: t.size,
      price: t.price,
      notional,
      asset: a.asset,
      fee: preview.venueFee.known ? { asset: preview.venueFee.value.asset, amount: preview.venueFee.value.amount } : null,
      left,
      test: isTestVenue(venue.venue),
    };
  }

  private signerFor(a: AllowanceRecord, venue: UserVenue): CappedAgentSigner {
    let s = this.signers.get(a.agentAddress);
    if (!s) {
      const key = agentKeyFor(this.seed(), a.userId, `allowance:${a.allowanceId}`);
      if (key.address.toLowerCase() !== a.agentAddress)
        throw new Error(`agent key of allowance ${a.allowanceId} does not derive to its address`);
      const marks = new Map<string, Amount | null>();
      const look: AgentCapMarks = (asset) => {
        const v = marks.get(asset);
        return v === undefined || v === null ? { known: false } : { known: true, value: v };
      };
      s = new CappedAgentSigner({
        sign: async (prepared: PreparedVenueAction): Promise<VenueSignature> => ({
          digest: prepared.digest,
          signature: await key.signTypedData(prepared.typedData as TypedDataDefinition),
          signedBy: key.address.toLowerCase(),
        }),
        venue,
        marks: look,
        bounds: this.deps.values.bounds,
        pending: (account) => this.deps.door.pendingAgentActions(a.userId, account),
        now: this.deps.now,
      });
      this.signers.set(a.agentAddress, s);
      this.marks.set(a.agentAddress, marks);
    }
    return s;
  }

  private async refreshMarks(a: AllowanceRecord, venue: UserVenue, base: string, symbol: string): Promise<void> {
    const marks = this.marks.get(a.agentAddress)!;
    const sub = this.sub(a);
    const [markets, balances] = await Promise.all([venue.markets(null), venue.balances(sub)]);
    const mid = async (s: string) => {
      const book = (await venue.book(s, 1)).value;
      const bid = book.bids[0]?.price;
      const ask = book.asks[0]?.price;
      return bid !== undefined && ask !== undefined ? div(add(bid, ask), TWO, 'half-up') : null;
    };
    marks.set(base, await mid(symbol));
    for (const b of balances.value) {
      if (b.asset === a.asset || b.asset === base || compare(b.total, ZERO) === 0) continue;
      const m = markets.value.find((x) => x.kind === 'spot' && x.baseAsset === b.asset && x.quoteAsset === a.asset);
      marks.set(b.asset, m ? await mid(m.symbol) : null);
    }
  }

  async place(principal: Principal, agentIdRaw: string, req: Record<string, unknown>, sentBy: SentBy): Promise<OwnAgentOrderView> {
    try {
      return await this.placeOnce(principal, agentIdRaw, { req, sentBy });
    } catch (error) {
      await this.noteRefused({ userId: principal.userId, agentId: agentIdRaw }, req, error);
      throw error;
    }
  }

  private async noteRefused(of: { userId: string; agentId: string }, req: Record<string, unknown>, error: unknown): Promise<void> {
    const events = this.deps.events;
    const code =
      error instanceof AgentVenueRefusal
        ? `trade.venue.${error.refusal.code}`
        : error instanceof AgentAccountError && error.status !== 400 && error.status !== 404 && error.status < 500
          ? error.code
          : null;
    if (!events || code === null || typeof req.orderId !== 'string') return;
    const detail: Record<string, string> = { code };
    for (const field of ['side', 'size'] as const) if (typeof req[field] === 'string') detail[field] = req[field];
    if (error instanceof AgentAccountError)
      for (const field of ['asked', 'left'] as const) {
        const value = error.detail?.[field];
        if (typeof value === 'string') detail[field] = value;
      }
    await events.add({
      userId: of.userId,
      agentId: of.agentId.trim().toLowerCase(),
      key: `refused:${req.orderId}:${code}`,
      kind: 'refused',
      detail,
      at: this.deps.now(),
    });
  }

  async release(principal: Principal, agentId: string, orderId: string): Promise<'released' | 'kept'> {
    const draw = await this.deps.store.findDraw(principal.userId, orderId);
    if (!draw || draw.state === 'refused') return 'released';
    if ((await this.deps.door.stored(principal, ownAgentOrderKey(agentId, orderId)))?.signature) return 'kept';
    await this.deps.store.refuse(principal.userId, orderId);
    return 'released';
  }

  /** Whether an order of an agent that was stopped may still do something. One that nobody signed yet is called back with the question. */
  async mayStillLand(userId: string, agentId: string, orderId: string): Promise<boolean> {
    return mayStillLand(this.deps.door, userId, ownAgentOrderKey(agentId, orderId));
  }

  async drew(userId: string, orderId: string): Promise<boolean> {
    return (await this.deps.store.findDraw(userId, orderId)) !== null;
  }

  private async placeOnce(
    principal: Principal,
    agentIdRaw: string,
    { req, sentBy }: { readonly req: Record<string, unknown>; readonly sentBy: SentBy },
  ): Promise<OwnAgentOrderView> {
    assertPerson(principal);
    const agentId = uuid(agentIdRaw, 'agentId');
    const orderId = uuid(req.orderId, 'orderId');
    await assertNotSelfFrozen(this.deps.freeze, principal.userId, "an agent's order");
    const key = ownAgentOrderKey(agentId, orderId);
    const venue = await this.venue();
    const earlier = await this.deps.store.findDraw(principal.userId, orderId);
    let a: AllowanceRecord;
    if (earlier) {
      a = (await this.deps.store.find(principal.userId, earlier.allowanceId))!;
      if (a.agentId !== agentId) fail('agents.allowance_unknown', `order ${orderId} belongs to another agent`, 404);
      const stored = await this.deps.door.stored(principal, key);
      if (stored?.signature) return this.readBackOrResend(principal, a, earlier, { key, signature: stored.signature, venue, sentBy });
    } else a = await this.usable(principal.userId, agentId);
    await this.assertPolicy(principal.userId, agentId, a.subAccount);
    const t = await this.terms(venue, a, req);
    const draw: DrawRecord = {
      userId: principal.userId,
      allowanceId: a.allowanceId,
      orderId,
      symbol: t.market.symbol,
      side: t.side,
      type: t.type,
      size: t.size,
      price: t.price,
      amount: mul(t.size, t.price, 'ceil'),
      state: 'admitted',
      createdAt: this.deps.now(),
    };
    const admitted = await this.deps.store.admit(
      earlier ? { ...draw, price: earlier.price, amount: earlier.amount, createdAt: earlier.createdAt } : draw,
      this.deps.now(),
    );
    if (!admitted.admitted) {
      const left = { left: formatAmount(admitted.left), asset: a.asset };
      switch (admitted.refusal) {
        case 'revoked':
          fail('agents.allowance_revoked', 'this agent’s allowance was revoked, so it places no order; nothing was sent', 409);
        case 'ended':
          fail('agents.allowance_ended', `this agent's allowance ended at ${a.endsAt.toISOString()}; nothing was sent`, 409);
        case 'not_active':
          fail('agents.allowance_not_signed', 'the agent permission for this allowance is not signed yet; nothing was sent', 409);
        case 'exceeded':
          fail(
            'agents.allowance_exceeded',
            `this order commits ${formatAmount(draw.amount)} ${a.asset}; the allowance has ${left.left} left; nothing was sent`,
            422,
            { ...left, asked: formatAmount(draw.amount) },
          );
        case 'draw_refused':
          fail('agents.order_refused', `the order ${orderId} was refused and is never sent again; a new order needs a new id`, 409);
        case 'order_reused':
          throw new UserVenueDoorError(
            `the order id ${orderId} was already used for a different order; a new order needs a new id`,
            'idempotency.conflict',
            409,
          );
      }
    }
    const d = admitted.draw;
    const intent = this.intent(key, { market: t.market, side: d.side, type: d.type, size: d.size, price: d.price });
    let prepared: PreparedVenueAction;
    try {
      prepared = (
        await this.deps.door.prepare(
          principal,
          { owner: a.owner, subAccount: a.subAccount, signer: { role: 'agent', address: a.agentAddress }, intent },
          { agentAccount: true, ownWorstPrice: true },
        )
      ).prepared;
    } catch (error) {
      throw this.venueNamed(error, venue, key);
    }
    if (
      prepared.account.owner.toLowerCase() !== a.owner ||
      prepared.account.subAccount !== a.subAccount ||
      prepared.signer.role !== 'agent' ||
      prepared.signer.address.toLowerCase() !== a.agentAddress
    ) {
      throw new Error(`agent order ${key} was prepared outside its allowance's sub-account; nothing is signed`);
    }
    const now = (await this.deps.store.find(a.userId, a.allowanceId))!;
    if (now.status !== 'active') {
      await this.deps.store.refuse(a.userId, orderId);
      fail('agents.allowance_revoked', 'this agent’s allowance was revoked before the order was signed; nothing was sent', 409);
    }
    try {
      await this.assertPolicy(a.userId, agentId, a.subAccount);
    } catch (error) {
      await this.deps.store.refuse(a.userId, orderId);
      throw error;
    }
    const signer = this.signerFor(now, venue);
    await this.refreshMarks(now, venue, t.market.baseAsset, t.market.symbol);
    const cap: AgentCap = {
      account: this.sub(now),
      agentAddress: now.agentAddress,
      asset: now.asset,
      cap: now.amount,
      validUntil: now.endsAt,
      revokedAt: now.revokedAt,
    };
    let signature: VenueSignature;
    try {
      ({ signature } = await signer.sign(prepared, cap));
    } catch (error) {
      await this.deps.door.abandon(principal, key);
      await this.deps.store.refuse(a.userId, orderId);
      if (error instanceof AgentCapError) capErrorAs(error);
      if (error instanceof VenueRefusalError && error.refusal.code.startsWith('agent_cap')) {
        throw new AgentAccountError(
          error.refusal.code === 'agent_cap_exceeded' ? 'agents.order_cap_exceeded' : 'agents.order_cap_refused',
          error.refusal.detail,
          422,
          { capCode: error.refusal.code },
        );
      }
      throw this.venueNamed(error, venue, key);
    }
    return this.send(principal, now, d, { key, signature, venue, sentBy, replayed: false });
  }

  private async send(
    principal: Principal,
    a: AllowanceRecord,
    d: DrawRecord,
    { key, signature, venue, sentBy, replayed }: Signed & { readonly replayed: boolean },
  ): Promise<OwnAgentOrderView> {
    let outcome: VenueSubmitOutcome;
    let wasReplay = replayed;
    try {
      const sent = await this.deps.door.submit(principal, key, signature, { agentAccount: true, sentBy });
      outcome = sent.outcome;
      wasReplay = wasReplay || sent.replayed;
    } catch (error) {
      throw this.venueNamed(error, venue, key);
    }
    const cloid = (await this.deps.door.stored(principal, key))?.prepared.venueClientOrderId ?? null;
    if (outcome.definite) {
      if (cloid) this.signers.get(a.agentAddress)?.settle(cloid);
      if (!outcome.accepted) {
        await this.deps.store.refuse(a.userId, d.orderId);
        throw new AgentVenueRefusal(outcome.refusal, venue.venue.displayName, key);
      }
      return this.view(a, d, key, venue, 'accepted', outcome.order ?? null, null, wasReplay);
    }
    return this.view(a, d, key, venue, 'unknown', null, null, wasReplay);
  }

  private async readBackOrResend(principal: Principal, a: AllowanceRecord, d: DrawRecord, signed: Signed): Promise<OwnAgentOrderView> {
    const { key, venue } = signed;
    const read = await this.deps.door.orderByKey(principal, key);
    if (read.state === 'accepted') {
      if (read.venueClientOrderId) this.signers.get(a.agentAddress)?.settle(read.venueClientOrderId);
      return this.view(a, d, key, venue, 'accepted', read.order, null, true);
    }
    if (read.state === 'refused' && read.refusal) {
      if (read.venueClientOrderId) this.signers.get(a.agentAddress)?.settle(read.venueClientOrderId);
      await this.deps.store.refuse(a.userId, d.orderId);
      throw new AgentVenueRefusal(read.refusal, venue.venue.displayName, key);
    }
    await this.assertPolicy(principal.userId, a.agentId, a.subAccount);
    return this.send(principal, a, d, { ...signed, replayed: true });
  }

  async orders(principal: Principal, agentIdRaw: string): Promise<readonly OwnAgentOrderView[]> {
    assertPerson(principal);
    const agentId = uuid(agentIdRaw, 'agentId');
    const venue = await this.venue();
    const out: OwnAgentOrderView[] = [];
    for (const a of await this.deps.store.listForAgent(principal.userId, agentId)) {
      for (const d of await this.deps.store.draws(a.userId, a.allowanceId)) {
        const key = ownAgentOrderKey(agentId, d.orderId);
        const stored = await this.deps.door.stored(principal, key);
        if (!stored?.signature) {
          out.push(this.view(a, d, key, venue, 'unsent', null, null, false));
          continue;
        }
        const read = await this.deps.door.orderByKey(principal, key);
        out.push(
          this.view(
            a,
            d,
            key,
            venue,
            read.state === 'accepted' ? 'accepted' : read.state === 'refused' ? 'refused' : 'unknown',
            read.order,
            read.refusal ?? null,
            false,
          ),
        );
      }
    }
    return out.sort((x, y) => (x.orderId < y.orderId ? -1 : 1));
  }

  private venueNamed(error: unknown, venue: UserVenue, key: string): unknown {
    if (error instanceof VenueRefusalError && error.refusal.code !== 'venue_down')
      return new AgentVenueRefusal(error.refusal, venue.venue.displayName, key);
    return error;
  }

  private view(
    a: AllowanceRecord,
    d: DrawRecord,
    key: string,
    venue: UserVenue,
    state: OwnAgentOrderView['state'],
    order: UserVenueOrder | null,
    refusal: VenueRefusal | null,
    replayed: boolean,
  ): OwnAgentOrderView {
    return {
      orderId: d.orderId,
      actionKey: key,
      allowanceId: a.allowanceId,
      subAccount: a.subAccount,
      symbol: d.symbol,
      side: d.side,
      type: d.type,
      size: d.size,
      price: d.price,
      signedBy: a.agentAddress,
      state,
      order,
      refusal,
      replayed,
      test: isTestVenue(venue.venue),
      placedAt: d.createdAt,
    };
  }

  async pnl(principal: Principal, agentIdRaw: string): Promise<OwnAgentPnlView> {
    assertPerson(principal);
    const agentId = uuid(agentIdRaw, 'agentId');
    const venue = await this.venue();
    const now = this.deps.now();
    const todayStart = Date.parse(`${utcDay(now)}T00:00:00Z`);
    const since = new Date(todayStart - (PNL_DAYS - 1) * DAY_MS);
    const weekFrom = todayStart - 6 * DAY_MS;
    const allowances = await this.deps.store.listForAgent(principal.userId, agentId);
    const asset = allowances[0]?.asset ?? null;
    const ours = new Set<string>();
    const accounts = new Map<string, AllowanceRecord>();
    for (const a of allowances) {
      if (a.asset !== asset) continue;
      accounts.set(`${a.venueId}|${a.owner}|${a.subAccount}`, a);
      for (const d of await this.deps.store.draws(a.userId, a.allowanceId)) {
        const key = ownAgentOrderKey(agentId, d.orderId);
        const stored = await this.deps.door.stored(principal, key);
        if (!stored?.signature) continue;
        const read = await this.deps.door.orderByKey(principal, key);
        if (read.venueClientOrderId) ours.add(read.venueClientOrderId);
      }
    }
    const byDay = new Map<string, Amount>();
    for (let i = 0; i < PNL_DAYS; i++) byDay.set(utcDay(new Date(since.getTime() + i * DAY_MS)), ZERO);
    let today: Amount = ZERO;
    let week: Amount = ZERO;
    let total: Amount = ZERO;
    let fills = 0;
    let best: OwnAgentPnlFill | null = null;
    let worst: OwnAgentPnlFill | null = null;
    let asOf = now;
    if (ours.size > 0 && asset !== null) {
      const quoteOf = new Map<string, string>();
      for (const m of (await venue.markets(null)).value) quoteOf.set(m.symbol, m.quoteAsset);
      for (const a of accounts.values()) {
        const read = await venue.fills(this.sub(a), since);
        if (read.asOf < asOf) asOf = read.asOf;
        for (const f of read.value) {
          if (f.realisedPnl === null || f.venueClientOrderId === null || !ours.has(f.venueClientOrderId)) continue;
          if (f.filledAt < since || f.filledAt > now || quoteOf.get(f.symbol) !== asset) continue;
          const day = utcDay(f.filledAt);
          byDay.set(day, add(byDay.get(day) ?? ZERO, f.realisedPnl));
          total = add(total, f.realisedPnl);
          if (f.filledAt.getTime() >= weekFrom) week = add(week, f.realisedPnl);
          if (f.filledAt.getTime() >= todayStart) today = add(today, f.realisedPnl);
          fills++;
          const fill: OwnAgentPnlFill = {
            symbol: f.symbol,
            side: f.side,
            amount: f.amount,
            price: f.price,
            realised: f.realisedPnl,
            filledAt: f.filledAt,
          };
          if (compare(f.realisedPnl, ZERO) > 0 && (!best || compare(f.realisedPnl, best.realised) > 0)) best = fill;
          if (compare(f.realisedPnl, ZERO) < 0 && (!worst || compare(f.realisedPnl, worst.realised) < 0)) worst = fill;
        }
      }
    }
    return {
      asset,
      days: [...byDay].map(([day, realised]) => ({ day, realised })),
      today,
      week,
      total,
      fills,
      best,
      worst,
      asOf,
      test: isTestVenue(venue.venue),
    };
  }
}
