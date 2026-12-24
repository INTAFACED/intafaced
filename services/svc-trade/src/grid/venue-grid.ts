import type { z } from 'zod';
import { venueGridSchema } from '@intafaced/contracts/trade-grid-procedures';
import type { PrivateKeyAccount } from 'viem/accounts';
import { add, compare, div, formatAmount, mul, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { Principal } from '@intafaced/auth';
import {
  VenueRefusalError,
  type PlaceUserOrderIntent,
  type UserVenueFill,
  type UserVenueMarket,
  type VenueSignature,
} from '@intafaced/venue-contracts';
import { assertBotVerification, type BotVerificationPolicy } from '../algo/bots-verification.js';
import { botOrdersHalted, newBotPausedReason, type PauseSnapshot } from '../controls/platform-pauses.js';
import type { AccountFreezeRead } from '../quant/live-run/ports.js';
import { engineActor } from '../venue/protections.js';
import { freezePrincipal } from '../venue/self-freeze.js';
import { serverAgentApprovalKey, type NextMode, type ServerAgentKeyStore } from '../venue/server-agent-keys.js';
import type { UserVenueDoor } from '../venue/user-venue-door.js';
import { finalOrderRefusal } from '../venue/door-refusal.js';
import { GridError } from './errors.js';
import { assertBoundsInBand, checkGridFields, gridApr, gridBotIdFor, type GridCreateInput } from './grid-input.js';
import { floorTo, levelsBelowMark, markInRange, planGrid } from './plan.js';
import type { GridPolicy } from './policy.js';
import { gridClientOrderId } from './types.js';
import { ADDRESS_RE, sha256Hex, sumOf, VenueBotRuntime } from '../venue/venue-bot-runtime.js';
import type { VenueGridBot, VenueGridOrder, VenueGridStatus, VenueGridStore } from './venue-grid-store.js';

export const gridAgentKey = (owner: string, agentAddress: string) => serverAgentApprovalKey('grid-bots', owner, agentAddress);

const LIVE: readonly VenueGridStatus[] = ['initializing', 'running', 'paused_range'];
const OUT_OF_RANGE = 'mark_outside_range';
export const WITHDRAW_REFUSED = "A bot's agent permission can't withdraw. Withdraw from the venue with your own wallet; nothing was moved.";

export interface VenueGridDeps {
  readonly door: UserVenueDoor;
  readonly store: VenueGridStore;
  readonly keys?: ServerAgentKeyStore;
  readonly policy: GridPolicy;
  readonly verification: () => BotVerificationPolicy;
  readonly keySeed: string;
  readonly liveTier: (userId: string) => Promise<Principal['tier']>;
  readonly freeze: AccountFreezeRead | null;
  readonly platformPauses?: () => Promise<PauseSnapshot>;
  readonly now: () => Date;
}

export type VenueGridView = z.output<typeof venueGridSchema>;
const NEXT_TYPED_DATA = venueGridSchema.shape.next.unwrap().shape.typedData;

const requestHash = (input: GridCreateInput & { owner: string }) =>
  sha256Hex([
    'venue',
    input.owner.toLowerCase(),
    input.symbol,
    input.lowerPrice ?? '',
    input.upperPrice ?? '',
    String(input.gridCount ?? ''),
    input.investment ?? '',
  ]);

export function pairProfit(
  market: Pick<UserVenueMarket, 'baseAsset' | 'quoteAsset'>,
  buy: readonly UserVenueFill[],
  sell: readonly UserVenueFill[],
): Amount {
  const fee = (fills: readonly UserVenueFill[], asset: string) =>
    sumOf(fills.filter((f) => f.feeAsset === asset).map((f) => add(f.venueFee, f.builderFee)));
  const quoteOf = (fills: readonly UserVenueFill[]) => sumOf(fills.map((f) => mul(f.price, f.amount, 'floor')));
  const received = sub(sumOf(buy.map((f) => f.amount)), fee(buy, market.baseAsset));
  const cost = add(quoteOf(buy), fee(buy, market.quoteAsset));
  const sold = add(sumOf(sell.map((f) => f.amount)), fee(sell, market.baseAsset));
  const share = compare(received, ZERO) > 0 ? div(mul(cost, sold, 'ceil'), received, 'ceil') : cost;
  return sub(sub(quoteOf(sell), fee(sell, market.quoteAsset)), share);
}

export class VenueGrid {
  private readonly rt: VenueBotRuntime;

  constructor(private readonly deps: VenueGridDeps) {
    this.rt = new VenueBotRuntime({
      kind: 'grid-bots',
      door: deps.door,
      ...(deps.keys ? { keys: deps.keys } : {}),
      keySeed: deps.keySeed,
      freeze: deps.freeze,
      ...(deps.platformPauses ? { platformPauses: deps.platformPauses } : {}),
      now: deps.now,
      seedUnsetError: () =>
        new GridError(
          'No key seed is set for the grid agent key (owner value blank), so no grid runs on the venue',
          'trade.bots_grid_agent_key_unset',
        ),
    });
  }

  gridKey(userId: string, owner: string, generation = 0): PrivateKeyAccount {
    return this.rt.deriveKey(userId, owner, generation);
  }

  private async market(owner: string, symbol: string): Promise<UserVenueMarket> {
    const { venue, account } = await this.rt.venueOf(owner);
    const market = (await venue.markets(account)).value.find((m) => m.symbol === symbol);
    if (!market) throw new GridError(`Market ${symbol} not found on ${venue.venue.displayName}`, 'trade.grid_market_not_found');
    if (market.kind !== 'spot' || (market.status !== null && market.status !== 'trading')) {
      throw new GridError(`${symbol} is not an open spot market`, 'trade.grid_market_not_spot');
    }
    return market;
  }

  private async mark(symbol: string): Promise<Amount | null> {
    return (await this.rt.bestBook(symbol)).mid;
  }

  async create(principal: Principal, input: GridCreateInput & { owner?: string | null }, region: string): Promise<VenueGridView> {
    assertBotVerification(this.deps.verification(), principal.tier);
    const botId = gridBotIdFor(principal.userId, input.clientRequestId);
    const owner = typeof input.owner === 'string' ? input.owner.trim().toLowerCase() : '';
    const hash = requestHash({ ...input, owner });
    const already = await this.deps.store.find(botId);
    if (already) {
      if (already.requestHash !== hash)
        throw new GridError('This request key already made a different grid bot', 'trade.grid_request_conflict');
      return this.rt.locked(botId, async () => this.view(principal, await this.advance(principal, already)));
    }
    const { lower, upper, investment, count } = checkGridFields(input, this.deps.policy);
    if (!ADDRESS_RE.test(owner)) {
      throw new GridError('Connect your wallet: the bot trades on your own venue account', 'trade.bots_grid_wallet_required', {
        field: 'Wallet',
      });
    }
    const market = await this.market(owner, input.symbol);
    const pausedWhy = newBotPausedReason(await this.rt.pauses(), 'grid', market.symbol);
    if (pausedWhy) throw new GridError(pausedWhy, 'trade.bots_paused_by_platform');
    const plan = planGrid({
      lower,
      upper,
      count,
      investment,
      market: {
        tickSize: market.tickSize,
        priceSignificantFigures: market.priceSignificantFigures ?? null,
        lotSize: market.lotSize,
        minQty: market.lotSize,
        minNotional: market.minOrderNotional ?? ZERO,
        maxQty: market.maxOrderQty,
      },
    });
    const mark = await this.mark(market.symbol);
    if (mark === null) throw new GridError(`${market.symbol} has no bid and ask to place a grid around`, 'trade.grid_mark_unavailable');
    assertBoundsInBand(this.deps.policy.boundsMaxDistanceBps, lower, upper, mark);

    const { venue, account } = await this.rt.venueOf(owner);
    if (this.deps.freeze && (await this.deps.freeze.frozen(principal.userId))) {
      throw new GridError('Your account is frozen, so no new grid bot can start', 'trade.bots_grid_not_signing');
    }
    let free: Amount;
    try {
      free = (await venue.balances(account)).value.find((b) => b.asset === market.quoteAsset)?.free ?? ZERO;
    } catch (err) {
      if (err instanceof VenueRefusalError) {
        throw new GridError(
          `${venue.venue.displayName} could not be read just now: ${err.refusal.detail}`,
          'trade.bots_grid_venue_unreadable',
        );
      }
      throw err;
    }
    if (compare(investment, free) > 0) {
      throw new GridError(
        `Investment ${formatAmount(investment)} ${market.quoteAsset} is more than the ${formatAmount(free)} ${market.quoteAsset} free on your ${venue.venue.displayName} account`,
        'trade.grid_reserve_exceeds_balance',
        { asset: market.quoteAsset, free: formatAmount(free) },
      );
    }
    await this.rt.assertBuilderFeeApproved({
      owner,
      symbol: market.symbol,
      onUnpublished: () =>
        new GridError(
          'Our builder fee is not published, so a grid would have no sell it could place',
          'trade.bots_grid_builder_fee_unapproved',
        ),
      onUnapproved: (name, feeBps) =>
        new GridError(
          `Approve our builder fee on your ${name} account first: every sell of the grid carries it`,
          'trade.bots_grid_builder_fee_unapproved',
          { feeBps },
        ),
    });

    this.rt.requireSeed();
    const key = await this.rt.keys.ensureActive(
      { userId: principal.userId, venueId: venue.venue.id, owner, kind: 'grid-bots' },
      venue.venue.agentValidityMaxMs,
    );
    const at = this.deps.now();
    const saved = await this.deps.store.insertOnce({
      botId,
      userId: principal.userId,
      clientRequestId: input.clientRequestId,
      requestHash: hash,
      venueId: venue.venue.id,
      owner,
      agentAddress: key.agentAddress,
      region,
      symbol: market.symbol,
      baseAsset: market.baseAsset,
      quoteAsset: market.quoteAsset,
      lowerPrice: lower,
      upperPrice: upper,
      gridCount: count,
      investment,
      levels: plan.levels,
      status: 'signing',
      statusReason: null,
      createdAt: at,
      updatedAt: at,
    });
    if (!saved.created && saved.bot.requestHash !== hash) {
      throw new GridError('This request key already made a different grid bot', 'trade.grid_request_conflict');
    }
    return this.rt.locked(botId, async () => this.view(principal, await this.advance(principal, saved.bot)));
  }

  private async permitted(bot: VenueGridBot): Promise<boolean> {
    const { venue, account } = await this.rt.venueOf(bot.owner);
    const status = await this.rt.keys.statusOnVenue({ userId: bot.userId, kind: 'grid-bots', venue, account });
    return status.approved && status.active !== null;
  }

  private async stored(botId: string): Promise<VenueGridBot> {
    const bot = await this.deps.store.find(botId);
    if (!bot) throw new GridError(`grid bot ${botId} not found`, 'trade.grid_not_found');
    return bot;
  }

  private async advance(principal: Principal, start: VenueGridBot): Promise<VenueGridBot> {
    let bot = start;
    if (bot.status === 'signing') {
      if (!(await this.permitted(bot))) return bot;
      const moved = await this.deps.store.setStatus({
        botId: bot.botId,
        status: 'initializing',
        reason: null,
        at: this.deps.now(),
        from: ['signing'],
      });
      bot = await this.stored(bot.botId);
      if (!moved) return bot;
    }
    if (LIVE.includes(bot.status)) await this.step(bot, principal.tier);
    return this.stored(bot.botId);
  }

  async submitPermission(
    principal: Principal,
    sent: { botId: string; actionKey: string; signature: VenueSignature },
  ): Promise<VenueGridView> {
    const bot = await this.own(principal, sent.botId);
    const outcome = await this.rt.submitPermission({
      principal,
      userId: bot.userId,
      venueId: bot.venueId,
      owner: bot.owner,
      actionKey: sent.actionKey,
      signature: sent.signature,
      legacyMatches: sent.actionKey === gridAgentKey(bot.owner, bot.agentAddress),
      requireSigning: {
        isSigning: bot.status === 'signing',
        allowRenewal: (s) => s === 'pending_renewal',
        isPermitted: () => this.permitted(bot),
        notSigningError: () =>
          new GridError(`The bot is ${bot.status}; its agent permission is no longer asked for`, 'trade.bots_grid_not_signing'),
      },
      notFoundError: () => new GridError(`${JSON.stringify(sent.actionKey)} is not this bot's agent permission`, 'trade.grid_not_found'),
      frozenError: () => new GridError('Your account is frozen, so no agent permission is sent', 'trade.bots_grid_not_signing'),
      refusedError: (kind, detail) =>
        new GridError(
          `The venue refused the ${kind === 'revoke' ? 'agent revoke' : 'agent permission'}: ${detail}`,
          'trade.bots_grid_not_signing',
        ),
    });
    return this.rt.locked(bot.botId, async () => {
      const current = await this.stored(bot.botId);
      return this.view(principal, outcome.step === 'revoked' ? current : await this.advance(principal, current));
    });
  }

  private async own(principal: Principal, botIdRaw: string): Promise<VenueGridBot> {
    const bot = await this.deps.store.find(String(botIdRaw ?? '').trim());
    if (!bot || bot.userId !== principal.userId) throw new GridError('Grid bot not found', 'trade.grid_not_found');
    return bot;
  }

  async has(botId: string): Promise<boolean> {
    return (await this.deps.store.find(botId)) !== null;
  }

  async get(principal: Principal, botId: string, opts: { prepare?: boolean } = {}): Promise<VenueGridView> {
    return this.view(principal, await this.own(principal, botId), opts.prepare ? 'strict' : 'ifConnected');
  }

  async list(principal: Principal): Promise<readonly VenueGridView[]> {
    const out: VenueGridView[] = [];
    for (const bot of await this.deps.store.listForUser(principal.userId)) out.push(await this.view(principal, bot, 'none'));
    return out;
  }

  async withdrawProfit(principal: Principal, botId: string): Promise<never> {
    await this.own(principal, botId);
    throw new GridError(WITHDRAW_REFUSED, 'trade.bots_grid_withdraw_not_permitted');
  }

  private stopKeyIfLastUse(userId: string, venueId: string, owner: string): Promise<void> {
    return this.rt.stopKeyIfLastUse({
      userId,
      venueId,
      owner,
      list: () => this.deps.store.listForUser(userId),
      isKept: (b) => b.status === 'signing' || LIVE.includes(b.status),
    });
  }

  async stop(principal: Principal, botId: string): Promise<VenueGridView> {
    const bot = await this.own(principal, botId);
    return this.rt.locked(bot.botId, async () => {
      const now = await this.stored(bot.botId);
      if (now.status === 'signing') {
        await this.deps.store.setStatus({
          botId: bot.botId,
          status: 'stopped',
          reason: 'user_stop',
          at: this.deps.now(),
          from: ['signing'],
        });
      }
      if (LIVE.includes(now.status)) {
        await this.deps.store.setStatus({ botId: bot.botId, status: 'stopped', reason: 'user_stop', at: this.deps.now(), from: LIVE });
        await this.cancelOpen(now, principal.tier);
      } else if (now.status === 'stopped' && (await this.deps.store.orders(bot.botId)).some((o) => o.status === 'open')) {
        await this.cancelOpen(now, principal.tier);
      }
      await this.stopKeyIfLastUse(now.userId, now.venueId, now.owner);
      return this.view(principal, await this.stored(bot.botId), 'ifConnected');
    });
  }

  async applySelfFreeze(userId: string): Promise<void> {
    const bots = await this.deps.store.listForUser(userId);
    const pendingCancels: string[] = [];
    for (const bot of bots) {
      const shouldStop = bot.status === 'signing' || LIVE.includes(bot.status);
      const needsCancel =
        shouldStop || (bot.status === 'stopped' && (await this.deps.store.orders(bot.botId)).some((o) => o.status === 'open'));
      if (!shouldStop && !needsCancel) continue;
      await this.rt.locked(bot.botId, async () => {
        const now = await this.stored(bot.botId);
        if (now.status === 'signing' || LIVE.includes(now.status)) {
          await this.deps.store.setStatus({
            botId: now.botId,
            status: 'stopped',
            reason: 'account_frozen',
            at: this.deps.now(),
            from: ['signing', ...LIVE],
          });
        }
        if (this.deps.keySeed.trim() !== '') {
          await this.rt.keys.stopKey({ userId, venueId: now.venueId, owner: now.owner, kind: 'grid-bots' }, 'account_frozen');
        }
        await this.cancelOpen(now, 'none');
        if ((await this.deps.store.orders(now.botId)).some((o) => o.status === 'open')) pendingCancels.push(now.botId);
      });
    }
    if (this.deps.keySeed.trim() !== '') {
      await this.rt.keys.freezeUser({
        door: this.deps.door,
        principal: freezePrincipal(userId, 'none'),
        userId,
        kind: 'grid-bots',
        extraOwners: bots.map((b) => ({ venueId: b.venueId, owner: b.owner })),
      });
    }
    if (pendingCancels.length > 0) throw new Error(`grid freeze cancel pending for bots: ${pendingCancels.join(', ')}`);
  }

  tickAll(): Promise<void> {
    return this.rt.tickEach({
      list: () => this.deps.store.live(),
      idOf: (b) => b.botId,
      find: (id) => this.deps.store.find(id),
      isLive: (b) => LIVE.includes(b.status),
      liveTier: this.deps.liveTier,
      step: (b, tier) => this.step(b, tier),
      logMsg: 'trade.venue_grid.tick_failed',
      logKey: 'bot',
    });
  }

  private async step(bot0: VenueGridBot, tier: Principal['tier']): Promise<void> {
    let bot = bot0;
    const actor = engineActor(bot.userId, tier);
    await this.readOrders(bot, actor);
    if (botOrdersHalted(await this.rt.pauses(), bot.symbol)) {
      if (
        await this.deps.store.setStatus({ botId: bot.botId, status: 'stopped', reason: 'platform_halt', at: this.deps.now(), from: LIVE })
      ) {
        await this.cancelOpen(bot, tier);
        await this.stopKeyIfLastUse(bot.userId, bot.venueId, bot.owner);
      }
      return;
    }
    const orders = await this.deps.store.orders(bot.botId);
    for (const buy of orders.filter((o) => o.side === 'buy' && o.status === 'filled')) {
      if (orders.some((o) => o.side === 'sell' && o.levelIndex === buy.levelIndex && o.cycle === buy.cycle)) continue;
      const up = bot.levels[buy.levelIndex + 1];
      if (!up) continue;
      const received = buy.feeAsset === bot.baseAsset ? sub(buy.filled, add(buy.venueFee, buy.builderFee)) : buy.filled;
      const qty = floorTo(received, (await this.market(bot.owner, bot.symbol)).lotSize);
      if (compare(qty, ZERO) <= 0) continue;
      if (await this.place(bot, actor, { levelIndex: buy.levelIndex, side: 'sell', cycle: buy.cycle, price: up.price, qty })) return;
    }
    const mark = await this.mark(bot.symbol);
    if (mark === null) return;
    const inRange = markInRange(bot.lowerPrice, bot.upperPrice, mark);
    const want: VenueGridStatus = inRange ? 'running' : 'paused_range';
    if (bot.status !== want) {
      await this.deps.store.setStatus({
        botId: bot.botId,
        status: want,
        reason: inRange ? null : OUT_OF_RANGE,
        at: this.deps.now(),
        from: LIVE,
      });
      bot = await this.stored(bot.botId);
    }
    if (!inRange) return;
    const after = await this.deps.store.orders(bot.botId);
    for (const level of levelsBelowMark(bot.levels, mark)) {
      if (level.index >= bot.gridCount - 1) continue;
      const mine = after.filter((o) => o.levelIndex === level.index);
      const busy =
        mine.some((o) => o.status === 'open') ||
        mine.some(
          (b) =>
            b.side === 'buy' &&
            b.status === 'filled' &&
            !mine.some((s) => s.side === 'sell' && s.cycle === b.cycle && s.status === 'filled'),
        );
      if (busy) continue;
      const cycle = mine.filter((o) => o.side === 'buy').reduce((n, o) => Math.max(n, o.cycle + 1), 0);
      if (await this.place(bot, actor, { levelIndex: level.index, side: 'buy', cycle, price: level.price, qty: level.qty })) return;
    }
    if (bot.status === 'initializing') {
      await this.deps.store.setStatus({ botId: bot.botId, status: 'running', reason: null, at: this.deps.now(), from: ['initializing'] });
    }
  }

  private async readOrders(bot: VenueGridBot, actor: Principal): Promise<void> {
    const market = await this.market(bot.owner, bot.symbol);
    await this.rt.readOpenOrders({
      actor,
      owner: bot.owner,
      since: bot.createdAt,
      orders: await this.deps.store.orders(bot.botId),
      onRefused: (o) => this.deps.store.updateOrder({ ...o, status: 'refused', closedAt: this.deps.now() }),
      onStillOpen: async (o, v) => {
        if (compare(v.filled, o.filled) !== 0) await this.deps.store.updateOrder({ ...o, filled: v.filled });
      },
      onClosed: async (o, v, fills) => {
        const whole = v.status === 'filled';
        const profit =
          whole && o.side === 'sell'
            ? pairProfit(
                market,
                await this.rt.fillsOf({
                  actor,
                  owner: bot.owner,
                  since: bot.createdAt,
                  orderKey: gridClientOrderId(bot.botId, o.levelIndex, 'buy', o.cycle),
                }),
                fills,
              )
            : null;
        await this.deps.store.updateOrder({
          ...o,
          status: whole ? 'filled' : compare(v.filled, ZERO) > 0 ? 'partial' : 'cancelled',
          filled: v.filled,
          venueFee: sumOf(fills.map((f) => f.venueFee)),
          builderFee: sumOf(fills.map((f) => f.builderFee)),
          feeAsset: fills[0]?.feeAsset ?? null,
          pairProfit: profit,
          closedAt: this.deps.now(),
        });
      },
    });
  }

  private async place(
    bot: VenueGridBot,
    actor: Principal,
    o: { levelIndex: number; side: 'buy' | 'sell'; cycle: number; price: Amount; qty: Amount },
  ): Promise<boolean> {
    const orderKey = gridClientOrderId(bot.botId, o.levelIndex, o.side, o.cycle);
    if (o.side === 'buy') {
      const open = (await this.deps.store.orders(bot.botId)).filter(
        (x) => x.side === 'buy' && x.status === 'open' && x.orderKey !== orderKey,
      );
      const held = sumOf(open.map((x) => mul(x.price, sub(x.qty, x.filled), 'ceil')));
      if (compare(add(held, mul(o.price, o.qty, 'ceil')), bot.investment) > 0) return false;
    }
    if (!(await this.rt.mayTrade(bot.userId, bot.region, actor.tier))) return false;
    const row = await this.deps.store.insertOrder({
      orderKey,
      botId: bot.botId,
      levelIndex: o.levelIndex,
      side: o.side,
      cycle: o.cycle,
      price: o.price,
      qty: o.qty,
      status: 'open',
      filled: ZERO,
      venueFee: ZERO,
      builderFee: ZERO,
      feeAsset: null,
      pairProfit: null,
      placedAt: this.deps.now(),
      closedAt: null,
    });
    const intent: PlaceUserOrderIntent = {
      kind: 'place_order',
      symbol: bot.symbol,
      side: row.side,
      type: 'limit',
      amount: row.qty,
      price: row.price,
      timeInForce: 'GTC',
      reduceOnly: false,
      clientOrderKey: orderKey,
      builderFee: null,
    };
    let sent: 'done' | 'refused' | 'pending';
    try {
      sent = await this.sendAsAgent(bot, actor, intent);
    } catch (err) {
      const refusal = finalOrderRefusal(err);
      if (refusal === null) throw err;
      await this.deps.store.updateOrder({ ...row, status: 'refused', closedAt: this.deps.now() });
      if (await this.deps.store.setStatus({ botId: bot.botId, status: 'stopped', reason: refusal, at: this.deps.now(), from: LIVE })) {
        await this.cancelOpen(bot, actor.tier);
        await this.stopKeyIfLastUse(bot.userId, bot.venueId, bot.owner);
      }
      return true;
    }
    if (sent === 'refused') await this.deps.store.updateOrder({ ...row, status: 'refused', closedAt: this.deps.now() });
    return false;
  }

  private async cancelOpen(bot: VenueGridBot, tier: Principal['tier']): Promise<void> {
    const actor = engineActor(bot.userId, tier);
    for (const o of (await this.deps.store.orders(bot.botId)).filter((x) => x.status === 'open')) {
      await this.sendAsAgent(bot, actor, { kind: 'cancel_order', symbol: bot.symbol, clientOrderKey: o.orderKey });
    }
    await this.readOrders(bot, actor);
  }

  private sendAsAgent(
    bot: VenueGridBot,
    actor: Principal,
    intent: PlaceUserOrderIntent | { kind: 'cancel_order'; symbol: string; clientOrderKey: string },
  ): Promise<'done' | 'refused' | 'pending'> {
    return this.rt.sendAsAgent({
      userId: bot.userId,
      venueId: bot.venueId,
      owner: bot.owner,
      actor,
      intent,
      allowStoppedForCancel: intent.kind === 'cancel_order',
      outsideMessage: (key) => `action ${key} was prepared outside bot ${bot.botId}'s account; nothing is signed`,
    });
  }

  private async view(principal: Principal, bot: VenueGridBot, mode: NextMode = 'strict'): Promise<VenueGridView> {
    const { venue, next } = await this.rt.venueSection({
      principal,
      mode,
      userId: bot.userId,
      venueId: bot.venueId,
      owner: bot.owner,
      agentAddress: bot.agentAddress,
      isSigning: bot.status === 'signing',
      isLive: LIVE.includes(bot.status),
      isEnded: bot.status === 'stopped',
      typedDataSchema: NEXT_TYPED_DATA,
    });
    const orders = await this.deps.store.orders(bot.botId);
    const pairs = orders.flatMap((o) => (o.side === 'sell' && o.status === 'filled' && o.pairProfit !== null ? [o.pairProfit] : []));
    const profit = sumOf(pairs);
    const fees = new Map<string, { venueFee: Amount; builderFee: Amount }>();
    for (const o of orders) {
      if (!o.feeAsset) continue;
      const f = fees.get(o.feeAsset) ?? { venueFee: ZERO, builderFee: ZERO };
      fees.set(o.feeAsset, { venueFee: add(f.venueFee, o.venueFee), builderFee: add(f.builderFee, o.builderFee) });
    }
    const openOn = (index: number) => {
      const o =
        orders.find((x) => x.side === 'buy' && x.status === 'open' && x.levelIndex === index) ??
        orders.find((x) => x.side === 'sell' && x.status === 'open' && x.levelIndex + 1 === index);
      return o ? { side: o.side, orderId: o.orderKey, clientOrderId: o.orderKey } : null;
    };
    return {
      botId: bot.botId,
      clientRequestId: bot.clientRequestId,
      symbol: bot.symbol,
      baseAsset: bot.baseAsset,
      quoteAsset: bot.quoteAsset,
      lowerPrice: formatAmount(bot.lowerPrice),
      upperPrice: formatAmount(bot.upperPrice),
      gridCount: bot.gridCount,
      investment: formatAmount(bot.investment),
      reinitCount: 0,
      status: bot.status,
      statusReason: bot.statusReason,
      reserve: null,
      levels: bot.levels.map((l) => ({
        index: l.index,
        price: formatAmount(l.price),
        qty: formatAmount(l.qty),
        hold: formatAmount(l.hold),
        openOrder: openOn(l.index),
      })),
      orders: orders.map((o: VenueGridOrder) => ({
        clientOrderId: o.orderKey,
        orderId: o.orderKey,
        levelIndex: o.levelIndex,
        side: o.side,
        cycle: o.cycle,
        price: formatAmount(o.price),
        qty: formatAmount(o.qty),
        holdAmount: o.side === 'buy' ? formatAmount(mul(o.price, o.qty, 'ceil')) : formatAmount(o.qty),
        status: o.status === 'refused' ? 'cancelled' : o.status,
        pairProfit: o.pairProfit === null ? null : formatAmount(o.pairProfit),
      })),
      gridProfit: formatAmount(profit),
      withdrawableProfit: '0',
      closedPairs: pairs.length,
      gridApr: gridApr(profit, bot.investment, this.deps.now().getTime() - bot.createdAt.getTime()),
      createdAt: bot.createdAt.toISOString(),
      venue,
      next,
      fees: [...fees].map(([asset, f]) => ({ asset, venueFee: formatAmount(f.venueFee), builderFee: formatAmount(f.builderFee) })),
    };
  }
}
