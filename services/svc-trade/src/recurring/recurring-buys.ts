import type { z } from 'zod';
import type { PrivateKeyAccount } from 'viem/accounts';
import { add, compare, div, formatAmount, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { refuseKeys, type Principal } from '@intafaced/auth';
import { recurringRuleSchema } from '@intafaced/contracts/trade-recurring-procedures';
import { onlyThePersonLoosens } from '@intafaced/contracts/trpc';
import type { PlaceUserOrderIntent, UserVenueMarket, VenueSignature } from '@intafaced/venue-contracts';
import type { Switch } from '../venue/by-itself.js';
import { assertBotVerification, type BotVerificationPolicy } from '../algo/bots-verification.js';
import { botOrdersHalted, newBotPausedReason, type PauseSnapshot } from '../controls/platform-pauses.js';
import type { AccountFreezeRead } from '../quant/live-run/ports.js';
import { mayStillLand } from '../venue/may-still-land.js';
import { engineActor } from '../venue/protections.js';
import { freezePrincipal } from '../venue/self-freeze.js';
import { serverAgentApprovalKey, type NextMode, type ServerAgentKeyStore } from '../venue/server-agent-keys.js';
import type { UserVenueDoor } from '../venue/user-venue-door.js';
import { floorTo } from '../venue/floor-to.js';
import { ADDRESS_RE, REQUEST_KEY, sha256Hex, sha256UuidV5, sumOf, VenueBotRuntime } from '../venue/venue-bot-runtime.js';
import type {
  BasketRow,
  OrderStatus,
  RecurringFrequency,
  RecurringOrder,
  RecurringRule,
  RecurringSlot,
  RecurringStatus,
  RecurringStore,
} from './store.js';

export const recurringAgentKey = (owner: string, agentAddress: string) => serverAgentApprovalKey('recurring-buys', owner, agentAddress);

const DECIMAL_RE = /^[0-9]+(\.[0-9]+)?$/;
const WEIGHT_RE = /^[0-9]+(\.[0-9]{1,2})?$/;
const HUNDRED = parseAmount('100');
const CENT = parseAmount('0.01');
const LIVE: readonly RecurringStatus[] = ['active', 'suspended_insufficient_funds'];
const KEPT: readonly RecurringStatus[] = [...LIVE, 'paused'];
const switchOf = (id: string): Switch => ({ sender: 'recurring_buy', id });
const PERIOD_MS: Record<RecurringFrequency, number> = { hourly: 3_600_000, daily: 86_400_000, weekly: 604_800_000 };
/** The first date of this rule that is still ahead, counted from one of its dates. */
function dateAhead(date: Date, frequency: RecurringFrequency, at: Date): Date {
  const [from, now, period] = [date.getTime(), at.getTime(), PERIOD_MS[frequency]];
  return new Date(from > now ? from : from + (Math.floor((now - from) / period) + 1) * period);
}
export const CARD_FUNDING_OFF = 'Card funding needs the card processor, which is switched off in this build. Nothing was saved.';

export type RecurringErrorCode =
  | 'trade.recurring_unavailable'
  | 'trade.recurring_field_invalid'
  | 'trade.recurring_weights_not_100'
  | 'trade.recurring_price_range_inverted'
  | 'trade.recurring_card_funding_off'
  | 'trade.recurring_market_not_found'
  | 'trade.recurring_wallet_required'
  | 'trade.recurring_builder_fee_unapproved'
  | 'trade.recurring_agent_key_unset'
  | 'trade.recurring_request_conflict'
  | 'trade.recurring_not_found'
  | 'trade.recurring_not_signing'
  | 'trade.recurring_ended'
  | 'trade.recurring_not_running'
  | 'trade.recurring_not_paused'
  | 'trade.recurring_buy_running'
  | 'trade.recurring_topup_no_max'
  | 'trade.recurring_topup_cap'
  | 'trade.recurring_topup_cap_unset'
  | 'trade.bots_paused_by_platform';

export class RecurringError extends Error {
  constructor(
    message: string,
    readonly code: RecurringErrorCode,
    readonly data?: Record<string, string>,
  ) {
    super(message);
    this.name = 'RecurringError';
  }
}

export interface RecurringNotices {
  suspended(input: { ruleId: string; userId: string; slot: number; asset: string; amount: Amount; free: Amount; at: Date }): Promise<void>;
}
const NO_RECURRING_NOTICES: RecurringNotices = { suspended: async () => {} };

export interface RecurringBuysDeps {
  readonly door: UserVenueDoor;
  readonly store: RecurringStore;
  readonly keys?: ServerAgentKeyStore;
  readonly verification: () => BotVerificationPolicy;
  readonly keySeed: string;
  readonly liveTier: (userId: string) => Promise<Principal['tier']>;
  readonly freeze: AccountFreezeRead | null;
  readonly notices?: RecurringNotices;
  readonly platformPauses?: () => Promise<PauseSnapshot>;
  readonly topUpCap?: ReadonlyMap<string, Amount>;
  readonly now: () => Date;
}

export type RecurringView = z.output<typeof recurringRuleSchema>;
const NEXT_TYPED_DATA = recurringRuleSchema.shape.next.unwrap().shape.typedData;

export interface RecurringCreateInput {
  readonly clientRequestId: string;
  readonly owner?: string | null;
  readonly funding: 'venue' | 'card';
  readonly basket: readonly {
    symbol: string;
    weightPct?: string | null;
    lowestPrice?: string | null;
    highestPrice?: string | null;
  }[];
  readonly amount?: string | null;
  readonly frequency: RecurringFrequency;
  readonly maxInvestment?: string | null;
}

function recurringRuleIdFor(userId: string, clientRequestId: string): string {
  if (!REQUEST_KEY.test(clientRequestId)) {
    throw new RecurringError('clientRequestId must be 8 to 120 letters, digits or : . _ -', 'trade.recurring_field_invalid', {
      field: 'clientRequestId',
    });
  }
  return sha256UuidV5('bots.recurring', userId, clientRequestId);
}

export const slotOrderKey = (ruleId: string, slot: number, symbol: string) => `recurring:${ruleId}:${slot}:${symbol}`;
export const convertOrderKey = (ruleId: string, symbol: string) => `recurring:${ruleId}:convert:${symbol}`;

function optionalAmount(raw: string | null | undefined, field: string): Amount | null {
  const v = typeof raw === 'string' ? raw.trim() : '';
  if (v === '') return null;
  if (!DECIMAL_RE.test(v) || compare(parseAmount(v), ZERO) <= 0) {
    throw new RecurringError(`${field} must be a number above zero`, 'trade.recurring_field_invalid', { field });
  }
  return parseAmount(v);
}

function requiredAmount(raw: string | null | undefined, field: string): Amount {
  const amount = optionalAmount(raw, field);
  if (amount === null) throw new RecurringError(`${field} is required`, 'trade.recurring_field_invalid', { field });
  return amount;
}

function checkRecurringFields(input: RecurringCreateInput) {
  if (input.funding === 'card') throw new RecurringError(CARD_FUNDING_OFF, 'trade.recurring_card_funding_off', { field: 'Funding' });
  const symbols = new Set<string>();
  const rows = input.basket.map((row, i) => {
    const n = i + 1;
    const symbol = row.symbol.trim();
    if (symbols.has(symbol)) {
      throw new RecurringError(`Coin ${n} is already in the basket`, 'trade.recurring_field_invalid', { field: `Coin ${n}` });
    }
    symbols.add(symbol);
    const w = typeof row.weightPct === 'string' ? row.weightPct.trim() : '';
    if (!WEIGHT_RE.test(w) || compare(parseAmount(w), ZERO) <= 0) {
      throw new RecurringError(`Weight ${n} must be a percentage above zero, two decimals at most`, 'trade.recurring_field_invalid', {
        field: `Weight ${n}`,
      });
    }
    const lowestPrice = optionalAmount(row.lowestPrice, `Lowest price ${n}`);
    const highestPrice = optionalAmount(row.highestPrice, `Highest price ${n}`);
    if (lowestPrice !== null && highestPrice !== null && compare(lowestPrice, highestPrice) >= 0) {
      throw new RecurringError(`Coin ${n}: the lowest price must be below the highest price`, 'trade.recurring_price_range_inverted', {
        field: `Lowest price ${n}`,
      });
    }
    return { symbol, weightPct: parseAmount(w), lowestPrice, highestPrice };
  });
  const total = rows.reduce((s, r) => add(s, r.weightPct), ZERO);
  if (compare(total, HUNDRED) !== 0) {
    throw new RecurringError(
      `The weights add up to ${formatAmount(total)}%. They must add up to 100%.`,
      'trade.recurring_weights_not_100',
      { total: formatAmount(total) },
    );
  }
  return {
    rows,
    amount: requiredAmount(input.amount, 'Amount each time'),
    maxInvestment: optionalAmount(input.maxInvestment, 'Most to invest'),
  };
}

const requestHash = (input: RecurringCreateInput, owner: string) =>
  sha256Hex([
    'venue',
    owner,
    input.funding,
    input.frequency,
    input.amount ?? '',
    input.maxInvestment ?? '',
    ...input.basket.map((b) => [b.symbol, b.weightPct ?? '', b.lowestPrice ?? '', b.highestPrice ?? ''].join('\u0001')),
  ]);

const isEnded = (status: RecurringStatus) => status === 'terminated' || status === 'completed';

export class RecurringBuys {
  private readonly rt: VenueBotRuntime;

  constructor(private readonly deps: RecurringBuysDeps) {
    this.rt = new VenueBotRuntime({
      kind: 'recurring-buys',
      door: deps.door,
      ...(deps.keys ? { keys: deps.keys } : {}),
      keySeed: deps.keySeed,
      freeze: deps.freeze,
      ...(deps.platformPauses ? { platformPauses: deps.platformPauses } : {}),
      now: deps.now,
      seedUnsetError: () =>
        new RecurringError(
          'No key seed is set for the recurring-buy agent key (owner value blank), so no recurring buy runs on the venue',
          'trade.recurring_agent_key_unset',
        ),
    });
  }

  agentKey(userId: string, owner: string, generation = 0): PrivateKeyAccount {
    return this.rt.deriveKey(userId, owner, generation);
  }

  private async spotMarkets(owner: string): Promise<readonly UserVenueMarket[]> {
    const { venue } = await this.rt.venueOf(owner);
    return (await venue.markets(null)).value.filter((m) => m.kind === 'spot' && (m.status === null || m.status === 'trading'));
  }

  private best(symbol: string) {
    return this.rt.bestBook(symbol);
  }

  private async free(owner: string, asset: string): Promise<Amount> {
    const { venue, account } = await this.rt.venueOf(owner);
    return (await venue.balances(account)).value.find((b) => b.asset === asset)?.free ?? ZERO;
  }

  async create(principal: Principal, input: RecurringCreateInput, region: string): Promise<RecurringView> {
    refuseKeys(principal);
    assertBotVerification(this.deps.verification(), principal.tier);
    const ruleId = recurringRuleIdFor(principal.userId, input.clientRequestId);
    const owner = typeof input.owner === 'string' ? input.owner.trim().toLowerCase() : '';
    const hash = requestHash(input, owner);
    const already = await this.deps.store.find(ruleId);
    if (already) {
      if (already.requestHash !== hash)
        throw new RecurringError('This request key already made a different recurring buy', 'trade.recurring_request_conflict');
      return this.rt.locked(ruleId, async () => this.view(principal, await this.advance(principal, already)));
    }
    const { rows, amount, maxInvestment } = checkRecurringFields(input);
    if (this.deps.freeze && (await this.deps.freeze.frozen(principal.userId))) {
      throw new RecurringError('Your account is frozen, so no recurring buy can be started', 'trade.recurring_not_signing');
    }
    if (!ADDRESS_RE.test(owner)) {
      throw new RecurringError(
        'Connect your wallet: the recurring buy trades on your own venue account',
        'trade.recurring_wallet_required',
        { field: 'Wallet' },
      );
    }
    const venue = await this.deps.door.venue();
    const markets = await this.spotMarkets(owner);
    const basket: BasketRow[] = [];
    let quoteAsset: string | null = null;
    for (const [i, row] of rows.entries()) {
      const market = markets.find((m) => m.symbol === row.symbol);
      if (!market) {
        throw new RecurringError(
          `Coin ${i + 1}: ${row.symbol} is not an open spot market on ${venue.venue.displayName}`,
          'trade.recurring_market_not_found',
          { field: `Coin ${i + 1}` },
        );
      }
      if (quoteAsset !== null && market.quoteAsset !== quoteAsset) {
        throw new RecurringError(`Coin ${i + 1}: every coin is bought with ${quoteAsset}`, 'trade.recurring_market_not_found', {
          field: `Coin ${i + 1}`,
        });
      }
      quoteAsset = market.quoteAsset;
      const pausedWhy = newBotPausedReason(await this.rt.pauses(), 'dca', market.symbol);
      if (pausedWhy) throw new RecurringError(pausedWhy, 'trade.bots_paused_by_platform');
      basket.push({ ...row, baseAsset: market.baseAsset });
    }
    const head = basket[0];
    if (!head || quoteAsset === null)
      throw new RecurringError('Add a coin to the basket', 'trade.recurring_field_invalid', { field: 'Coin 1' });
    await this.rt.assertBuilderFeeApproved({
      owner,
      symbol: head.symbol,
      onUnpublished: () =>
        new RecurringError(
          'Our builder fee is not published, so ending the recurring buy could not sell what it bought',
          'trade.recurring_builder_fee_unapproved',
        ),
      onUnapproved: (name, feeBps) =>
        new RecurringError(
          `Approve our builder fee on your ${name} account first: ending the recurring buy sells what it bought`,
          'trade.recurring_builder_fee_unapproved',
          { feeBps },
        ),
    });
    this.rt.requireSeed();
    const key = await this.rt.keys.ensureActive(
      { userId: principal.userId, venueId: venue.venue.id, owner, kind: 'recurring-buys' },
      venue.venue.agentValidityMaxMs,
    );
    const at = this.deps.now();
    const saved = await this.deps.store.insertOnce({
      ruleId,
      userId: principal.userId,
      clientRequestId: input.clientRequestId,
      requestHash: hash,
      venueId: venue.venue.id,
      owner,
      agentAddress: key.agentAddress,
      region,
      quoteAsset,
      basket,
      amount,
      frequency: input.frequency,
      maxInvestment,
      status: 'signing',
      statusReason: null,
      nextRunAt: null,
      createdAt: at,
      updatedAt: at,
    });
    if (!saved.created && saved.rule.requestHash !== hash) {
      throw new RecurringError('This request key already made a different recurring buy', 'trade.recurring_request_conflict');
    }
    return this.rt.locked(ruleId, async () => this.view(principal, await this.advance(principal, saved.rule)));
  }

  private async permitted(rule: RecurringRule): Promise<boolean> {
    const { venue, account } = await this.rt.venueOf(rule.owner);
    const status = await this.rt.keys.statusOnVenue({ userId: rule.userId, kind: 'recurring-buys', venue, account });
    return status.approved && status.active !== null && status.active.agentAddress === rule.agentAddress;
  }

  private async stored(ruleId: string): Promise<RecurringRule> {
    const rule = await this.deps.store.find(ruleId);
    if (!rule) throw new RecurringError(`recurring buy ${ruleId} not found`, 'trade.recurring_not_found');
    return rule;
  }

  private async advance(principal: Principal, start: RecurringRule): Promise<RecurringRule> {
    let rule = start;
    if (rule.status === 'signing') {
      if (!(await this.permitted(rule))) return rule;
      const at = this.deps.now();
      if (await this.deps.store.setStatus({ ruleId: rule.ruleId, status: 'active', reason: null, at, from: ['signing'] })) {
        await this.deps.store.setNextRun({ ruleId: rule.ruleId, from: null, to: at, at });
      }
      rule = await this.stored(rule.ruleId);
    }
    if (LIVE.includes(rule.status)) await this.step(rule, principal.tier);
    return this.stored(rule.ruleId);
  }

  async submitPermission(
    principal: Principal,
    sent: { ruleId: string; actionKey: string; signature: VenueSignature },
  ): Promise<RecurringView> {
    const rule = await this.own(principal, sent.ruleId);
    const outcome = await this.rt.submitPermission({
      principal,
      userId: rule.userId,
      venueId: rule.venueId,
      owner: rule.owner,
      actionKey: sent.actionKey,
      signature: sent.signature,
      legacyMatches: sent.actionKey === recurringAgentKey(rule.owner, rule.agentAddress),
      requireSigning: {
        isSigning: rule.status === 'signing',
        allowRenewal: (s) => s === 'pending_renewal' && LIVE.includes(rule.status),
        isPermitted: () => this.permitted(rule),
        notSigningError: () =>
          new RecurringError(
            `The recurring buy is ${rule.status}; its agent permission is no longer asked for`,
            'trade.recurring_not_signing',
          ),
      },
      notFoundError: () =>
        new RecurringError(`${JSON.stringify(sent.actionKey)} is not this recurring buy's agent permission`, 'trade.recurring_not_found'),
      frozenError: () => new RecurringError('Your account is frozen, so no agent permission is sent', 'trade.recurring_not_signing'),
      refusedError: (kind, detail) =>
        new RecurringError(
          `The venue refused the ${kind === 'revoke' ? 'agent revoke' : 'agent permission'}: ${detail}`,
          'trade.recurring_not_signing',
        ),
    });
    return this.rt.locked(rule.ruleId, async () => {
      const current = await this.stored(rule.ruleId);
      return this.view(principal, outcome.step === 'revoked' ? current : await this.advance(principal, current));
    });
  }

  private async own(principal: Principal, ruleIdRaw: string): Promise<RecurringRule> {
    const rule = await this.deps.store.find(String(ruleIdRaw ?? '').trim());
    if (!rule || rule.userId !== principal.userId) throw new RecurringError('Recurring buy not found', 'trade.recurring_not_found');
    return rule;
  }

  async get(principal: Principal, ruleId: string, opts: { prepare?: boolean } = {}): Promise<RecurringView> {
    return this.view(principal, await this.own(principal, ruleId), opts.prepare ? 'strict' : 'ifConnected');
  }

  async list(principal: Principal): Promise<readonly RecurringView[]> {
    const out: RecurringView[] = [];
    for (const rule of await this.deps.store.listForUser(principal.userId)) out.push(await this.view(principal, rule, 'none'));
    return out;
  }

  async update(principal: Principal, input: { ruleId: string; amount?: string | null; maxInvestment?: string | null }) {
    assertBotVerification(this.deps.verification(), principal.tier);
    const rule = await this.own(principal, input.ruleId);
    const amount = requiredAmount(input.amount, 'Amount each time');
    const maxInvestment = optionalAmount(input.maxInvestment, 'Most to invest');
    return this.rt.locked(rule.ruleId, async () => {
      const now = await this.stored(rule.ruleId);
      if (isEnded(now.status)) throw new RecurringError('This recurring buy has ended; nothing was changed', 'trade.recurring_ended');
      const isOver = (asked: Amount | null, most: Amount | null): boolean => most !== null && (asked === null || compare(asked, most) > 0);
      onlyThePersonLoosens(principal, isOver(amount, now.amount) || isOver(maxInvestment, now.maxInvestment));
      await this.deps.store.setTerms(rule.ruleId, { amount, maxInvestment }, this.deps.now());
      return this.view(principal, await this.stored(rule.ruleId), 'ifConnected');
    });
  }

  async topUp(principal: Principal, input: { ruleId: string; clientId: string; amount?: string | null }): Promise<RecurringView> {
    refuseKeys(principal);
    assertBotVerification(this.deps.verification(), principal.tier);
    const rule = await this.own(principal, input.ruleId);
    if (!REQUEST_KEY.test(input.clientId)) {
      throw new RecurringError('clientId must be 8 to 120 letters, digits or : . _ -', 'trade.recurring_field_invalid', {
        field: 'clientId',
      });
    }
    const amount = requiredAmount(input.amount, 'Amount');
    return this.rt.locked(rule.ruleId, async () => {
      const done = await this.deps.store.findTopUp(rule.ruleId, input.clientId);
      if (done) {
        if (compare(done.amount, amount) !== 0)
          throw new RecurringError('This top-up key already topped up a different amount', 'trade.recurring_request_conflict');
        return this.view(principal, await this.stored(rule.ruleId), 'ifConnected');
      }
      const now = await this.stored(rule.ruleId);
      if (isEnded(now.status)) throw new RecurringError('This recurring buy has ended; nothing was topped up', 'trade.recurring_ended');
      if (now.maxInvestment === null) {
        throw new RecurringError(
          'This recurring buy has no most to invest set, so it already buys with no limit: there is nothing to top up',
          'trade.recurring_topup_no_max',
          { field: 'Most to invest' },
        );
      }
      const cap = this.deps.topUpCap?.get(now.quoteAsset);
      if (cap === undefined) {
        throw new RecurringError(
          `No top-up cap is set for ${now.quoteAsset} (owner value blank), so no recurring buy can be topped up`,
          'trade.recurring_topup_cap_unset',
          { asset: now.quoteAsset },
        );
      }
      const after = add(now.maxInvestment, amount);
      if (compare(after, cap) > 0) {
        throw new RecurringError(
          `A top-up may take what one recurring buy invests to ${formatAmount(cap)} ${now.quoteAsset} at most; this one would take it to ${formatAmount(after)}. Nothing was topped up.`,
          'trade.recurring_topup_cap',
          { cap: formatAmount(cap), maxInvestment: formatAmount(now.maxInvestment), asset: now.quoteAsset },
        );
      }
      const saved = await this.deps.store.topUp({
        ruleId: now.ruleId,
        clientId: input.clientId,
        amount,
        maxBefore: now.maxInvestment,
        maxAfter: after,
        at: this.deps.now(),
      });
      if (!saved) {
        throw new RecurringError(
          'The recurring buy changed while it was topped up; nothing was topped up, send it again',
          'trade.recurring_request_conflict',
        );
      }
      return this.view(principal, await this.stored(rule.ruleId), 'ifConnected');
    });
  }

  async pause(principal: Principal, ruleId: string): Promise<RecurringView> {
    assertBotVerification(this.deps.verification(), principal.tier);
    const rule = await this.own(principal, ruleId);
    return this.rt.locked(rule.ruleId, async () => {
      const now = await this.stored(rule.ruleId);
      if (isEnded(now.status)) throw new RecurringError('This recurring buy has ended; nothing was paused', 'trade.recurring_ended');
      if (now.status !== 'paused') {
        if (!LIVE.includes(now.status)) {
          throw new RecurringError(
            'This recurring buy waits for your wallet to sign its permission, so it has nothing to pause yet',
            'trade.recurring_not_running',
          );
        }
        if ((await this.deps.store.slots(now.ruleId)).some((s) => s.outcome === 'pending')) {
          throw new RecurringError(
            'A buy of this recurring buy is running now; pause it once that buy has finished. Nothing was paused.',
            'trade.recurring_buy_running',
          );
        }
        await this.deps.store.setStatus({ ruleId: now.ruleId, status: 'paused', reason: 'user_pause', at: this.deps.now(), from: LIVE });
        await this.turnedOff(now);
      }
      return this.view(principal, await this.stored(rule.ruleId), 'ifConnected');
    });
  }

  /** What of theirs may still buy. Turned off while a buy was leaving, that one is on its way until the exchange said what became of it. */
  async acting(userId: string): Promise<readonly { readonly id: string; readonly isOnItsWay: boolean }[]> {
    const rules = await this.deps.store.listForUser(userId);
    const all = await Promise.all(
      rules.map(async ({ ruleId, status }) => {
        if (status === 'signing' || LIVE.includes(status)) return { id: ruleId, isOnItsWay: false };
        return (await this.isOnItsWay(userId, ruleId)) ? { id: ruleId, isOnItsWay: true } : null;
      }),
    );
    return all.filter((one) => one !== null);
  }

  /**
   * Off from this moment, whoever asks and whatever is running: a buy that is under way sends nothing more. One that was never signed is ended,
   * since it has nothing to go on with later.
   */
  async turnOff(userId: string, ruleId: string): Promise<void> {
    const rule = await this.deps.store.find(ruleId);
    if (!rule || rule.userId !== userId) throw new RecurringError('Recurring buy not found', 'trade.recurring_not_found');
    const at = this.deps.now();
    await this.deps.store.setStatus({ ruleId, status: 'terminated', reason: 'user_end', at, from: ['signing'] });
    await this.deps.store.setStatus({ ruleId, status: 'paused', reason: 'user_pause', at, from: LIVE });
    await this.turnedOff(rule);
  }

  private async isOnItsWay(userId: string, ruleId: string): Promise<boolean> {
    const open = (await this.deps.store.orders(ruleId)).filter((one) => one.kind === 'buy' && one.status === 'open');
    return (await Promise.all(open.map((one) => mayStillLand(this.deps.door, userId, one.orderKey)))).includes(true);
  }

  /** A buy that was cut off when it was turned off is over: what it had not bought by then it never buys. */
  private async closeCutOff(rule: RecurringRule, tier: Principal['tier']): Promise<void> {
    const cut = (await this.deps.store.slots(rule.ruleId)).filter((one) => one.outcome === 'pending');
    if (cut.length === 0) return;
    if (await this.isOnItsWay(rule.userId, rule.ruleId))
      throw new RecurringError(
        'The last buy of this recurring buy has no answer from the exchange yet; resume it once it has. Nothing was resumed.',
        'trade.recurring_buy_running',
      );
    await this.readOrders(rule, engineActor(rule.userId, tier));
    const orders = await this.deps.store.orders(rule.ruleId);
    for (const { slot } of cut) {
      const mine = orders.filter((one) => one.slot === slot);
      for (const one of mine.filter(({ status }) => status === 'open'))
        await this.deps.store.updateOrder({ ...one, status: 'refused', closedAt: this.deps.now() });
      const bought = mine.some(({ status }) => status === 'filled' || status === 'partial');
      await this.deps.store.setSlotOutcome(rule.ruleId, slot, bought ? 'bought' : 'skipped_not_permitted');
    }
  }

  async resume(principal: Principal, ruleId: string): Promise<RecurringView> {
    refuseKeys(principal);
    assertBotVerification(this.deps.verification(), principal.tier);
    const rule = await this.own(principal, ruleId);
    return this.rt.locked(rule.ruleId, async () => {
      const now = await this.stored(rule.ruleId);
      if (isEnded(now.status)) throw new RecurringError('This recurring buy has ended; nothing was resumed', 'trade.recurring_ended');
      if (now.status === 'paused') {
        await this.closeCutOff(now, principal.tier);
        const at = this.deps.now();
        const to = dateAhead(now.nextRunAt ?? at, now.frequency, at);
        await this.deps.store.setNextRun({ ruleId: now.ruleId, from: now.nextRunAt, to, at });
        await this.deps.store.setStatus({ ruleId: now.ruleId, status: 'active', reason: null, at, from: ['paused'] });
      } else if (!LIVE.includes(now.status)) {
        throw new RecurringError('This recurring buy is not paused; nothing was resumed', 'trade.recurring_not_paused');
      }
      return this.view(principal, await this.stored(rule.ruleId), 'ifConnected');
    });
  }

  private stopKeyIfLastUse(userId: string, venueId: string, owner: string): Promise<void> {
    return this.rt.stopKeyIfLastUse({
      userId,
      venueId,
      owner,
      list: () => this.deps.store.listForUser(userId),
      isKept: (r) => r.status === 'signing' || KEPT.includes(r.status),
    });
  }

  async terminate(principal: Principal, ruleId: string): Promise<RecurringView> {
    assertBotVerification(this.deps.verification(), principal.tier);
    const rule = await this.own(principal, ruleId);
    return this.rt.locked(rule.ruleId, async () => {
      const at = this.deps.now();
      await this.deps.store.setStatus({
        ruleId: rule.ruleId,
        status: 'terminated',
        reason: 'user_end',
        at,
        from: ['signing', 'active', 'suspended_insufficient_funds', 'paused', 'completed'],
      });
      await this.turnedOff(rule);
      const now = await this.stored(rule.ruleId);
      if (now.nextRunAt !== null) await this.deps.store.setNextRun({ ruleId: rule.ruleId, from: now.nextRunAt, to: null, at });
      await this.convert(now, principal.tier);
      await this.stopKeyIfLastUse(now.userId, now.venueId, now.owner);
      return this.view(principal, await this.stored(rule.ruleId), 'ifConnected');
    });
  }

  async applySelfFreeze(userId: string): Promise<{ readonly rules: number }> {
    const rules = await this.deps.store.listForUser(userId);
    let stopped = 0;
    for (const r of rules) {
      if (r.status !== 'signing' && !KEPT.includes(r.status)) continue;
      await this.rt.locked(r.ruleId, async () => {
        const current = await this.deps.store.find(r.ruleId);
        if (!current || (current.status !== 'signing' && !KEPT.includes(current.status))) return;
        const at = this.deps.now();
        if (
          await this.deps.store.setStatus({
            ruleId: current.ruleId,
            status: 'terminated',
            reason: 'account_frozen',
            at,
            from: ['signing', 'active', 'suspended_insufficient_funds', 'paused'],
          })
        ) {
          stopped += 1;
        }
        await this.turnedOff(current);
        const after = await this.deps.store.find(current.ruleId);
        if (after && after.nextRunAt !== null) {
          await this.deps.store.setNextRun({ ruleId: after.ruleId, from: after.nextRunAt, to: null, at });
        }
      });
    }
    await this.rt.keys.freezeUser({
      door: this.deps.door,
      principal: freezePrincipal(userId, 'none'),
      userId,
      kind: 'recurring-buys',
      extraOwners: rules.map((r) => ({ venueId: r.venueId, owner: r.owner })),
    });
    return { rules: stopped };
  }

  tickAll(): Promise<void> {
    return this.rt.tickEach({
      list: () => this.deps.store.live(),
      idOf: (r) => r.ruleId,
      find: (id) => this.deps.store.find(id),
      isLive: (r) => LIVE.includes(r.status),
      liveTier: this.deps.liveTier,
      step: (r, tier) => this.step(r, tier),
      logMsg: 'trade.recurring.tick_failed',
      logKey: 'rule',
    });
  }

  private async step(rule0: RecurringRule, tier: Principal['tier']): Promise<void> {
    const actor = engineActor(rule0.userId, tier);
    await this.readOrders(rule0, actor);
    let rule = rule0;
    const at = this.deps.now();
    if (rule.status === 'suspended_insufficient_funds') {
      if (compare(await this.free(rule.owner, rule.quoteAsset), rule.amount) < 0) return;
      await this.deps.store.setStatus({ ruleId: rule.ruleId, status: 'active', reason: null, at, from: ['suspended_insufficient_funds'] });
      rule = await this.stored(rule.ruleId);
    }
    const slots = await this.deps.store.slots(rule.ruleId);
    const pending = slots.find((s) => s.outcome === 'pending');
    if (pending) return this.runSlot(rule, actor, pending);
    if (rule.nextRunAt === null || rule.nextRunAt.getTime() > at.getTime()) return;
    // Dates that passed without money, or while nothing ran here, are bought once together and not one after the other.
    const slot = await this.deps.store.scheduleSlot(
      { ruleId: rule.ruleId, from: rule.nextRunAt, to: dateAhead(rule.nextRunAt, rule.frequency, at), at },
      { ruleId: rule.ruleId, slot: slots.length, amount: rule.amount, outcome: 'pending', at },
    );
    if (!slot) return;
    await this.runSlot(await this.stored(rule.ruleId), actor, slot);
  }

  private async runSlot(rule: RecurringRule, actor: Principal, slot: RecurringSlot): Promise<void> {
    const at = this.deps.now();
    const pauses = await this.rt.pauses();
    if (!(await this.rt.mayTrade(rule.userId, rule.region, actor.tier)) || rule.basket.some((b) => botOrdersHalted(pauses, b.symbol))) {
      await this.deps.store.setSlotOutcome(rule.ruleId, slot.slot, 'skipped_not_permitted');
      return;
    }
    const orders = await this.deps.store.orders(rule.ruleId);
    const mine = orders.filter((o) => o.slot === slot.slot);
    if (rule.maxInvestment !== null && mine.length === 0) {
      const spent = sumOf(orders.filter((o) => o.kind === 'buy').map((o) => this.cost(rule, o)));
      if (compare(add(spent, slot.amount), rule.maxInvestment) > 0) {
        await this.deps.store.setSlotOutcome(rule.ruleId, slot.slot, 'skipped_not_permitted');
        await this.deps.store.setStatus({ ruleId: rule.ruleId, status: 'completed', reason: 'max_investment_reached', at, from: LIVE });
        await this.deps.store.setNextRun({ ruleId: rule.ruleId, from: rule.nextRunAt, to: null, at });
        await this.stopKeyIfLastUse(rule.userId, rule.venueId, rule.owner);
        return;
      }
    }
    if (mine.length === 0) {
      const free = await this.free(rule.owner, rule.quoteAsset);
      if (compare(free, slot.amount) < 0) {
        await this.deps.store.setSlotOutcome(rule.ruleId, slot.slot, 'skipped_insufficient_funds');
        if (
          await this.deps.store.setStatus({
            ruleId: rule.ruleId,
            status: 'suspended_insufficient_funds',
            reason: 'insufficient_funds',
            at,
            from: ['active'],
          })
        ) {
          await (this.deps.notices ?? NO_RECURRING_NOTICES).suspended({
            ruleId: rule.ruleId,
            userId: rule.userId,
            slot: slot.slot,
            asset: rule.quoteAsset,
            amount: slot.amount,
            free,
            at,
          });
        }
        return;
      }
    }
    const markets = await this.spotMarkets(rule.owner);
    for (const row of rule.basket) {
      const key = slotOrderKey(rule.ruleId, slot.slot, row.symbol);
      if (mine.some((o) => o.orderKey === key && o.status !== 'open')) continue;
      const market = markets.find((m) => m.symbol === row.symbol);
      const share = div(mul(slot.amount, row.weightPct, 'floor'), HUNDRED, 'floor');
      const { ask } = await this.best(row.symbol);
      const inRange =
        ask !== null &&
        (row.lowestPrice === null || compare(ask, row.lowestPrice) >= 0) &&
        (row.highestPrice === null || compare(ask, row.highestPrice) <= 0);
      const qty = market && ask !== null ? floorTo(div(share, ask, 'floor'), market.lotSize) : ZERO;
      const status: OrderStatus = !inRange ? 'skipped_price_range' : compare(qty, ZERO) <= 0 ? 'refused' : 'open';
      const order = await this.deps.store.insertOrder({
        orderKey: key,
        ruleId: rule.ruleId,
        slot: slot.slot,
        kind: 'buy',
        symbol: row.symbol,
        price: ask ?? ZERO,
        qty,
        status,
        filled: ZERO,
        quote: ZERO,
        venueFee: ZERO,
        builderFee: ZERO,
        feeAsset: null,
        placedAt: at,
        closedAt: status === 'open' ? null : at,
      });
      if (order.status !== 'open') continue;
      // It may have been turned off since this buy began. Its line stands by now, so whoever turned it off sees what goes out here.
      if (!LIVE.includes((await this.stored(rule.ruleId)).status)) return;
      const sent = await this.send(rule, actor, {
        kind: 'place_order',
        symbol: order.symbol,
        side: 'buy',
        type: 'limit',
        amount: order.qty,
        price: order.price,
        timeInForce: 'IOC',
        reduceOnly: false,
        clientOrderKey: order.orderKey,
        builderFee: null,
      });
      if (sent === 'refused') await this.deps.store.updateOrder({ ...order, status: 'refused', closedAt: this.deps.now() });
    }
    await this.readOrders(rule, actor);
    const unanswered = (await this.deps.store.orders(rule.ruleId)).some((o) => o.slot === slot.slot && o.status === 'open');
    if (!unanswered) await this.deps.store.setSlotOutcome(rule.ruleId, slot.slot, 'bought');
  }

  private cost(rule: RecurringRule, o: RecurringOrder): Amount {
    return o.feeAsset === rule.quoteAsset ? add(o.quote, add(o.venueFee, o.builderFee)) : o.quote;
  }

  private received(rule: RecurringRule, o: RecurringOrder): Amount {
    const row = rule.basket.find((b) => b.symbol === o.symbol);
    return row && o.feeAsset === row.baseAsset ? sub(o.filled, add(o.venueFee, o.builderFee)) : o.filled;
  }

  private async convert(rule: RecurringRule, tier: Principal['tier']): Promise<void> {
    const actor = engineActor(rule.userId, tier);
    await this.readOrders(rule, actor);
    const orders = await this.deps.store.orders(rule.ruleId);
    const markets = await this.spotMarkets(rule.owner);
    const at = this.deps.now();
    const mayTrade = await this.rt.mayTrade(rule.userId, rule.region, tier);
    const pauses = await this.rt.pauses();
    for (const row of rule.basket) {
      const key = convertOrderKey(rule.ruleId, row.symbol);
      let order = orders.find((o) => o.orderKey === key);
      if (order && order.status !== 'open') continue;
      const blocked = !mayTrade || botOrdersHalted(pauses, row.symbol);
      if (order && blocked) continue;
      if (!order) {
        const bought = sumOf(orders.filter((o) => o.kind === 'buy' && o.symbol === row.symbol).map((o) => this.received(rule, o)));
        const market = markets.find((m) => m.symbol === row.symbol);
        const free = await this.free(rule.owner, row.baseAsset);
        const held = compare(bought, free) <= 0 ? bought : free;
        const qty = market ? floorTo(held, market.lotSize) : ZERO;
        if (compare(qty, ZERO) <= 0) continue;
        const { bid } = await this.best(row.symbol);
        order = await this.deps.store.insertOrder({
          orderKey: key,
          ruleId: rule.ruleId,
          slot: null,
          kind: 'convert',
          symbol: row.symbol,
          price: bid ?? ZERO,
          qty,
          status: blocked || bid === null ? 'refused' : 'open',
          filled: ZERO,
          quote: ZERO,
          venueFee: ZERO,
          builderFee: ZERO,
          feeAsset: null,
          placedAt: at,
          closedAt: blocked || bid === null ? at : null,
        });
        if (order.status !== 'open') continue;
      }
      const sent = await this.send(rule, actor, {
        kind: 'place_order',
        symbol: order.symbol,
        side: 'sell',
        type: 'limit',
        amount: order.qty,
        price: order.price,
        timeInForce: 'IOC',
        reduceOnly: false,
        clientOrderKey: order.orderKey,
        builderFee: null,
      });
      if (sent === 'refused') await this.deps.store.updateOrder({ ...order, status: 'refused', closedAt: this.deps.now() });
    }
    await this.readOrders(rule, actor);
  }

  private async readOrders(rule: RecurringRule, actor: Principal): Promise<void> {
    await this.rt.readOpenOrders({
      actor,
      owner: rule.owner,
      since: rule.createdAt,
      orders: await this.deps.store.orders(rule.ruleId),
      onRefused: (o) => this.deps.store.updateOrder({ ...o, status: 'refused', closedAt: this.deps.now() }),
      onClosed: (o, v, fills) =>
        this.deps.store.updateOrder({
          ...o,
          status: v.status === 'filled' ? 'filled' : compare(v.filled, ZERO) > 0 ? 'partial' : 'cancelled',
          filled: v.filled,
          quote: sumOf(fills.map((f) => mul(f.price, f.amount, 'floor'))),
          venueFee: sumOf(fills.map((f) => f.venueFee)),
          builderFee: sumOf(fills.map((f) => f.builderFee)),
          feeAsset: fills[0]?.feeAsset ?? null,
          closedAt: this.deps.now(),
        }),
    });
  }

  private async turnedOff({ userId, ruleId }: Pick<RecurringRule, 'userId' | 'ruleId'>): Promise<void> {
    await this.deps.door.byItself.off(userId, switchOf(ruleId));
  }

  /** A buy asks whether its rule still buys once more right before it is signed: being made ready takes a moment, and a stop can fall into it. */
  private send(rule: RecurringRule, actor: Principal, intent: PlaceUserOrderIntent): Promise<'done' | 'refused' | 'pending'> {
    const isOn = async () => LIVE.includes((await this.stored(rule.ruleId)).status);
    const decide = () => this.deps.door.byItself.decide(rule.userId, switchOf(rule.ruleId), isOn);
    return this.rt.sendAsAgent({
      userId: rule.userId,
      venueId: rule.venueId,
      owner: rule.owner,
      actor,
      intent,
      catchDoorError: true,
      checkTypedData: true,
      ...(intent.side === 'buy' ? { decide } : {}),
      outsideMessage: (key) => `order ${key} was prepared outside rule ${rule.ruleId}'s account; nothing is signed`,
    });
  }

  private async view(principal: Principal, rule: RecurringRule, mode: NextMode = 'strict'): Promise<RecurringView> {
    const { venue, next } = await this.rt.venueSection({
      principal,
      mode,
      userId: rule.userId,
      venueId: rule.venueId,
      owner: rule.owner,
      agentAddress: rule.agentAddress,
      isSigning: rule.status === 'signing',
      isLive: KEPT.includes(rule.status),
      isEnded: isEnded(rule.status),
      typedDataSchema: NEXT_TYPED_DATA,
    });
    const slots = await this.deps.store.slots(rule.ruleId);
    const orders = await this.deps.store.orders(rule.ruleId);
    const buys = orders.filter((o) => o.kind === 'buy');
    const conversions = orders.filter((o) => o.kind === 'convert');
    const cost = sumOf(buys.map((o) => this.cost(rule, o)));
    let value: Amount | null = ZERO;
    for (const row of rule.basket) {
      const held = sub(
        sumOf(buys.filter((o) => o.symbol === row.symbol).map((o) => this.received(rule, o))),
        sumOf(conversions.filter((o) => o.symbol === row.symbol).map((o) => o.filled)),
      );
      if (compare(held, ZERO) <= 0 || value === null) continue;
      const { bid, ask } = await this.best(row.symbol);
      value = bid !== null && ask !== null ? add(value, mul(held, div(add(bid, ask), parseAmount('2'), 'half-up'), 'floor')) : null;
    }
    if (conversions.length > 0 && value !== null) {
      value = add(
        value,
        sumOf(conversions.map((o) => sub(o.quote, o.feeAsset === rule.quoteAsset ? add(o.venueFee, o.builderFee) : ZERO))),
      );
    }
    const profitPct =
      value !== null && compare(cost, ZERO) > 0 ? formatAmount(floorTo(div(mul(sub(value, cost), HUNDRED), cost, 'half-up'), CENT)) : null;
    return {
      ruleId: rule.ruleId,
      clientRequestId: rule.clientRequestId,
      status: rule.status,
      statusReason: rule.statusReason,
      quoteAsset: rule.quoteAsset,
      amount: formatAmount(rule.amount),
      frequency: rule.frequency,
      maxInvestment: rule.maxInvestment === null ? null : formatAmount(rule.maxInvestment),
      funding: 'venue',
      basket: rule.basket.map((b) => ({
        symbol: b.symbol,
        baseAsset: b.baseAsset,
        weightPct: formatAmount(b.weightPct),
        lowestPrice: b.lowestPrice === null ? null : formatAmount(b.lowestPrice),
        highestPrice: b.highestPrice === null ? null : formatAmount(b.highestPrice),
      })),
      nextRunAt: rule.nextRunAt?.toISOString() ?? null,
      createdAt: rule.createdAt.toISOString(),
      slots: slots.map((s) => {
        const mine = buys.filter((o) => o.slot === s.slot);
        return {
          slot: s.slot,
          at: s.at.toISOString(),
          amount: formatAmount(s.amount),
          outcome: s.outcome,
          spent: formatAmount(sumOf(mine.map((o) => this.cost(rule, o)))),
          orders: mine.map((o) => ({
            orderKey: o.orderKey,
            symbol: o.symbol,
            status: o.status,
            qty: formatAmount(o.qty),
            filled: formatAmount(o.filled),
            spent: formatAmount(this.cost(rule, o)),
          })),
        };
      }),
      conversions: conversions.map((o) => ({
        orderKey: o.orderKey,
        symbol: o.symbol,
        status: o.status === 'skipped_price_range' ? 'refused' : o.status,
        qty: formatAmount(o.qty),
        filled: formatAmount(o.filled),
        received: formatAmount(o.quote),
      })),
      result: { cost: formatAmount(cost), value: value === null ? null : formatAmount(value), profitPct },
      venue,
      next,
    };
  }
}
