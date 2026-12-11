import { createHash } from 'node:crypto';
import { div, formatAmount, mul, parseAmount, type Amount } from '@intafaced/ledger-client';
import type { Principal } from '@intafaced/auth';
import type { StepUpCheck } from '@intafaced/contracts';
import { assertBotVerification, type BotVerificationPolicy } from '../algo/bots-verification.js';
import { captureAlgoPlaceGrant, principalFromAlgoGrant } from '../algo/durable-principal.js';
import type { PlaceOrderInput } from '../spot/trade-service.js';
import type { FillRecord, Market, OrderRecord } from '../spot/types.js';
import { ORDER_FINAL } from '../spot/order-status.js';
import { GridError } from './errors.js';
import { GRID_COUNT_FLOOR } from './policy.js';
import { orderIdFor } from '../spot/ids.js';
import { floorTo, levelsBelowMark, markInRange, planGrid, type GridLevelPlan } from './plan.js';
import type { GridPolicy } from './policy.js';
import { NO_PAUSES, botOrdersHalted, newBotPausedReason, type PauseSnapshot } from '../copy/platform-pauses.js';
import type { GridStore } from './store.js';
import {
  gridBusinessId,
  gridClientOrderId,
  gridReserveKey,
  gridTopUpKey,
  gridWithdrawalKey,
  type GridBot,
  type GridOrder,
  type GridReserve,
  type GridStatus,
  type GridTopUp,
  type GridWithdrawal,
} from './types.js';

export interface GridPorts {
  readonly store: GridStore;
  readonly policy: GridPolicy;
  readonly verification: () => BotVerificationPolicy;
  marketBySymbol(symbol: string): Promise<Market | null>;
  depth(marketId: string): Promise<{ bids: ReadonlyArray<readonly [string, string]>; asks: ReadonlyArray<readonly [string, string]> }>;
  freeBalance(userId: string, asset: string): Promise<Amount>;
  copyUnusedReserves(userId: string, asset: string): Promise<Amount>;
  admitStart(principal: Principal, businessId: string, payload: unknown): Promise<unknown>;
  placeLevel(principal: Principal, input: PlaceOrderInput, botId: string): Promise<OrderRecord>;
  findOrder(orderId: string): Promise<OrderRecord | null>;
  cancelOrder(principal: Principal, orderId: string): Promise<unknown>;
  fillsForOrder(principal: Principal, orderId: string): Promise<FillRecord[]>;
  readonly stepUp: StepUpCheck;
  readonly platformPauses?: () => Promise<PauseSnapshot>;
  now?: () => Date;
}

export interface GridWithdrawInput {
  readonly botId: string;
  readonly requestId: string;
  readonly asset: string;
  readonly amount?: string | null;
  readonly stepUpApprovalId?: string | null;
}

export interface GridWithdrawalView {
  readonly withdrawalId: string;
  readonly botId: string;
  readonly asset: string;
  readonly amount: string;
  readonly profitBefore: string;
  readonly profitAfter: string;
  readonly reserveBefore: string;
  readonly reserveAfter: string;
  readonly dailyCap: string;
  readonly capUsed: string;
  readonly capRemaining: string;
  readonly stepUpEventId: string;
  readonly appliedAt: string;
}

export interface GridTopUpInput {
  readonly botId: string;
  readonly requestId: string;
  readonly asset?: string | null;
  readonly amount?: string | null;
}

export interface GridTopUpView {
  readonly topUpId: string;
  readonly botId: string;
  readonly asset: string;
  readonly amount: string;
  readonly investmentBefore: string;
  readonly investmentAfter: string;
  readonly freeBefore: string;
  readonly appliedAt: string;
  readonly bot: GridBotView;
}

export interface GridModifyInput {
  readonly botId: string;
  readonly trailing?: boolean | null;
  readonly shiftLimitPercent?: string | null;
  readonly minGridCount?: number | null;
}

export interface GridExitsInput {
  readonly botId: string;
  readonly stopBelow?: string | null;
  readonly stopAbove?: string | null;
  readonly rsiBelow?: string | null;
  readonly rsiAbove?: string | null;
}

export interface GridExitsView {
  readonly stopBelow: string | null;
  readonly stopAbove: string | null;
  readonly rsi: { readonly source: null };
}

const PRICE_EXIT_REASON = 'price_exit';

const GRID_WITHDRAW_STEP_UP_SCOPE = 'trade.step_up.bots.grid.withdrawProfit' as const;

export interface GridCreateInput {
  readonly clientRequestId: string;
  readonly symbol: string;
  readonly lowerPrice?: string | null;
  readonly upperPrice?: string | null;
  readonly gridCount?: number | null;
  readonly investment?: string | null;
}

export interface GridLevelView {
  readonly index: number;
  readonly price: string;
  readonly qty: string;
  readonly hold: string;
  readonly openOrder: { readonly side: 'buy' | 'sell'; readonly orderId: string; readonly clientOrderId: string } | null;
}

export interface GridBotView {
  readonly botId: string;
  readonly clientRequestId: string;
  readonly symbol: string;
  readonly baseAsset: string;
  readonly quoteAsset: string;
  readonly lowerPrice: string;
  readonly upperPrice: string;
  readonly gridCount: number;
  readonly investment: string;
  readonly reinitCount: number;
  readonly status: GridStatus;
  readonly statusReason: string | null;
  readonly reserve: { readonly key: string; readonly asset: string; readonly amount: string; readonly releasedAt: string | null } | null;
  readonly levels: readonly GridLevelView[];
  readonly orders: ReadonlyArray<{
    readonly clientOrderId: string;
    readonly orderId: string;
    readonly levelIndex: number;
    readonly side: 'buy' | 'sell';
    readonly cycle: number;
    readonly price: string;
    readonly qty: string;
    readonly holdAmount: string;
    readonly status: GridOrder['status'];
    readonly pairProfit: string | null;
  }>;
  readonly exits: GridExitsView;
  readonly gridProfit: string;
  readonly withdrawableProfit: string;
  readonly closedPairs: number;
  readonly gridApr: { readonly state: 'under_a_day'; readonly percent: null } | { readonly state: 'set'; readonly percent: string };
  readonly createdAt: string;
}

export interface GridPresetsView {
  readonly source: null;
  readonly presets: readonly [];
}

export interface GridSetupView {
  readonly countRange: { readonly min: number; readonly max: number } | null;
  readonly boundsMaxDistanceBps: number | null;
}

const REQUEST_KEY = /^[A-Za-z0-9:._-]{8,120}$/;
const STEP_UP_REQUEST_ID_MAX = 128;
const TICK_AUTHORITY_MS = 60_000;

export function gridBotIdFor(userId: string, clientRequestId: string): string {
  if (!REQUEST_KEY.test(clientRequestId)) {
    throw new GridError('clientRequestId must be 8 to 120 letters, digits or : . _ -', 'trade.grid_request_key_invalid');
  }
  const hex = createHash('sha256').update(`bots.grid\0${userId}\0${clientRequestId}`).digest('hex');
  const variant = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function positiveAmount(raw: string | null | undefined, code: GridError['code'], label: string): Amount {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (value === '') throw new GridError(`${label} is required`, code, { field: label });
  let amount: Amount;
  try {
    amount = parseAmount(value);
  } catch {
    throw new GridError(`${label} must be a decimal number`, code, { field: label });
  }
  if (amount <= 0n) throw new GridError(`${label} must be above zero`, code, { field: label });
  return amount;
}

export function checkGridFields(
  input: Pick<GridCreateInput, 'lowerPrice' | 'upperPrice' | 'gridCount' | 'investment'>,
  policy: Pick<GridPolicy, 'countRange'>,
): { lower: Amount; upper: Amount; investment: Amount; count: number } {
  const lower = positiveAmount(input.lowerPrice, 'trade.bots_grid_bounds_not_set', 'Lower price');
  const upper = positiveAmount(input.upperPrice, 'trade.bots_grid_bounds_not_set', 'Upper price');
  if (!(lower < upper)) throw new GridError('Lower price must be below upper price', 'trade.grid_bounds_inverted');
  const investment = positiveAmount(input.investment, 'trade.grid_investment_required', 'Investment');
  const count = input.gridCount;
  if (count === null || count === undefined) throw new GridError('Grids is required', 'trade.grid_count_required', { field: 'Grids' });
  const range = policy.countRange;
  if (!range) throw new GridError('The platform has not set how many grids a bot may use', 'trade.grid_count_range_not_set');
  if (!Number.isInteger(count) || count < range.min || count > range.max) {
    throw new GridError(`Grids must be from ${range.min} to ${range.max}`, 'trade.bots_grid_count_out_of_range', {
      field: 'Grids',
      min: String(range.min),
      max: String(range.max),
    });
  }
  return { lower, upper, investment, count };
}

const withdrawHash = (botId: string, asset: string, amount: Amount): string =>
  createHash('sha256')
    .update(['bots.grid.withdraw', botId, asset, formatAmount(amount)].join('\0'))
    .digest('hex');

const topUpHash = (botId: string, asset: string, amount: Amount): string =>
  createHash('sha256')
    .update(['bots.grid.topup', botId, asset, formatAmount(amount)].join('\0'))
    .digest('hex');

const withdrawalView = (w: GridWithdrawal): GridWithdrawalView => ({
  withdrawalId: w.withdrawalId,
  botId: w.botId,
  asset: w.asset,
  amount: formatAmount(w.amount),
  profitBefore: formatAmount(w.profitBefore),
  profitAfter: formatAmount(w.profitAfter),
  reserveBefore: formatAmount(w.reserveBefore),
  reserveAfter: formatAmount(w.reserveAfter),
  dailyCap: formatAmount(w.dailyCap),
  capUsed: formatAmount(w.capUsed),
  capRemaining: formatAmount(w.capRemaining),
  stepUpEventId: w.stepUpEventId,
  appliedAt: w.appliedAt.toISOString(),
});

function requestHash(input: GridCreateInput): string {
  const body = [input.symbol, input.lowerPrice ?? '', input.upperPrice ?? '', String(input.gridCount ?? ''), input.investment ?? ''];
  return createHash('sha256').update(body.join('\0')).digest('hex');
}

function markOf(depth: Awaited<ReturnType<GridPorts['depth']>>): Amount | null {
  const bid = depth.bids[0]?.[0];
  const ask = depth.asks[0]?.[0];
  if (!bid || !ask) return null;
  return (parseAmount(bid) + parseAmount(ask)) / 2n;
}

const LIVE: readonly GridStatus[] = ['running', 'paused_range'];
const isLive = (status: GridStatus) => LIVE.includes(status);
const STOPPABLE: readonly GridStatus[] = ['initializing', ...LIVE];
const INITIALIZING_STALE_MS = 120_000;
const DAY_MS = 86_400_000;
const HUNDREDTH = parseAmount('0.01');

export function assertBoundsInBand(bps: number | null, lower: Amount, upper: Amount, mark: Amount): void {
  if (bps === null) {
    throw new GridError('The platform has not set how far the bounds may be from the market price', 'trade.bots_grid_bounds_band_not_set');
  }
  const percent = formatAmount(div(parseAmount(String(bps)), parseAmount('100')));
  const floor = bps >= 10_000 ? 0n : (mark * BigInt(10_000 - bps)) / 10_000n;
  const ceiling = (mark * BigInt(10_000 + bps)) / 10_000n;
  const details = { maxDistancePercent: percent, mark: formatAmount(mark), min: formatAmount(floor), max: formatAmount(ceiling) };
  if (lower < floor) {
    throw new GridError(`Lower price must be within ${percent}% of the market price`, 'trade.bots_grid_bounds_out_of_band', {
      field: 'Lower price',
      ...details,
    });
  }
  if (upper > ceiling) {
    throw new GridError(`Upper price must be within ${percent}% of the market price`, 'trade.bots_grid_bounds_out_of_band', {
      field: 'Upper price',
      ...details,
    });
  }
}

export function gridApr(profit: Amount, invested: Amount, elapsedMs: number): GridBotView['gridApr'] {
  if (elapsedMs < DAY_MS) return { state: 'under_a_day', percent: null };
  const num = profit * 100n * 100n * 365n * BigInt(DAY_MS);
  const den = invested * BigInt(Math.floor(elapsedMs));
  const hundredths = num / den - (num % den < 0n ? 1n : 0n);
  return { state: 'set', percent: formatAmount(hundredths * HUNDREDTH) };
}
const exitsView = (bot: Pick<GridBot, 'exitBelow' | 'exitAbove'>): GridExitsView => ({
  stopBelow: bot.exitBelow === null ? null : formatAmount(bot.exitBelow),
  stopAbove: bot.exitAbove === null ? null : formatAmount(bot.exitAbove),
  rsi: { source: null },
});
const INITIALIZATION_FAILED = 'The grid could not place its levels; nothing is left running';

interface OrderSlot {
  readonly clientOrderId: string;
  readonly levelIndex: number;
  readonly side: 'buy' | 'sell';
  readonly cycle: number;
}

export class GridService {
  private readonly driving = new Set<string>();

  constructor(private readonly ports: GridPorts) {}

  private now(): Date {
    return this.ports.now?.() ?? new Date();
  }

  presets(): GridPresetsView {
    return { source: this.ports.policy.presetSource, presets: [] };
  }

  setup(principal: Principal): GridSetupView {
    assertBotVerification(this.ports.verification(), principal.tier);
    return { countRange: this.ports.policy.countRange, boundsMaxDistanceBps: this.ports.policy.boundsMaxDistanceBps };
  }

  private pauses(): Promise<PauseSnapshot> {
    return this.ports.platformPauses ? this.ports.platformPauses() : Promise.resolve(NO_PAUSES);
  }

  async create(principal: Principal, input: GridCreateInput): Promise<GridBotView> {
    assertBotVerification(this.ports.verification(), principal.tier);
    const botId = gridBotIdFor(principal.userId, input.clientRequestId);
    const hash = requestHash(input);
    const already = await this.ports.store.findBot(botId);
    if (already) return this.sameRequest(already, hash);

    const { lower, upper, investment, count } = checkGridFields(input, this.ports.policy);

    const market = await this.ports.marketBySymbol(input.symbol);
    if (!market) throw new GridError(`Market ${input.symbol} not found`, 'trade.grid_market_not_found');
    if (market.kind !== 'spot' || market.paper || market.status !== 'active') {
      throw new GridError(`${market.symbol} is not an open spot market`, 'trade.grid_market_not_spot');
    }
    const pausedWhy = newBotPausedReason(await this.pauses(), 'grid', market.symbol, market.id);
    if (pausedWhy) throw new GridError(pausedWhy, 'trade.bots_paused_by_platform');
    const plan = planGrid({ lower, upper, count, investment, market });
    const mark = markOf(await this.ports.depth(market.id));
    if (mark === null) throw new GridError(`${market.symbol} has no bid and ask to place a grid around`, 'trade.grid_mark_unavailable');
    assertBoundsInBand(this.ports.policy.boundsMaxDistanceBps, lower, upper, mark);

    const asset = market.quoteAsset;
    const fits = async (gridUnused: Amount) => {
      const free = await this.ports.freeBalance(principal.userId, asset);
      const left = free - (await this.ports.copyUnusedReserves(principal.userId, asset)) - gridUnused;
      if (investment > left) {
        throw new GridError(
          `Investment ${formatAmount(investment)} ${asset} is more than the ${formatAmount(left > 0n ? left : 0n)} ${asset} free`,
          'trade.grid_reserve_exceeds_balance',
          {
            asset,
            free: formatAmount(left > 0n ? left : 0n),
          },
        );
      }
    };
    await fits(await this.ports.store.sumUnusedReserves(principal.userId, asset));

    const grant = captureAlgoPlaceGrant(principal);
    await this.ports.admitStart(principal, gridBusinessId(botId), {
      botId,
      symbol: market.symbol,
      lowerPrice: formatAmount(lower),
      upperPrice: formatAmount(upper),
      gridCount: count,
      investment: formatAmount(investment),
    });

    const at = this.now();
    const bot: GridBot = {
      botId,
      userId: principal.userId,
      clientRequestId: input.clientRequestId,
      requestHash: hash,
      marketId: market.id,
      symbol: market.symbol,
      baseAsset: market.baseAsset,
      quoteAsset: asset,
      lowerPrice: lower,
      upperPrice: upper,
      gridCount: count,
      investment,
      levels: plan.levels,
      reinitCount: 0,
      exitBelow: null,
      exitAbove: null,
      status: markInRange(lower, upper, mark) ? 'initializing' : 'paused_range',
      statusReason: null,
      placeGrant: grant,
      createdAt: at,
      updatedAt: at,
    };
    const reserve: GridReserve = {
      reserveKey: gridReserveKey(botId),
      botId,
      userId: principal.userId,
      asset,
      amount: investment,
      heldAt: at,
      releasedAt: null,
    };
    const saved = await this.ports.store.createWithReserve(bot, reserve, fits);
    if (!saved.created) return this.sameRequest(saved.bot, hash);

    if (bot.status === 'initializing') {
      this.driving.add(botId);
      try {
        try {
          await this.placeMissingBuys(principal, bot, market, mark, []);
        } catch (error) {
          await this.failInitialization(principal, bot, error);
        }
        if (!(await this.ports.store.setStatus(botId, 'running', null, this.now(), ['initializing']))) {
          const after = await this.stored(botId);
          if (!isLive(after.status)) await this.windDown(principal, after);
        }
      } finally {
        this.driving.delete(botId);
      }
    }
    return this.view(await this.stored(botId));
  }

  private async stored(botId: string): Promise<GridBot> {
    const bot = await this.ports.store.findBot(botId);
    if (!bot) throw new GridError('Grid bot not found', 'trade.grid_not_found');
    return bot;
  }

  private async sameRequest(bot: GridBot, hash: string): Promise<GridBotView> {
    if (bot.requestHash !== hash) {
      throw new GridError('This request key already made a different grid bot', 'trade.grid_request_conflict');
    }
    if (bot.status === 'initialization_failed') {
      throw new GridError(INITIALIZATION_FAILED, 'trade.grid_initialization_failed', {
        reason: bot.statusReason ?? 'trade.grid_initialization_failed',
      });
    }
    if (isLive(bot.status)) await this.tick(bot);
    return this.view(await this.stored(bot.botId));
  }

  private async failInitialization(principal: Principal, bot: GridBot, error: unknown): Promise<void> {
    const reason = (error as { code?: string })?.code ?? 'trade.grid_initialization_failed';
    if (!(await this.ports.store.setStatus(bot.botId, 'initialization_failed', reason, this.now(), ['initializing']))) {
      if (isLive((await this.stored(bot.botId)).status)) return;
    }
    try {
      await this.windDown(principal, bot);
    } catch {
    }
    throw new GridError(INITIALIZATION_FAILED, 'trade.grid_initialization_failed', { reason });
  }

  private async placeMissingBuys(
    principal: Principal,
    bot: GridBot,
    market: Market,
    mark: Amount,
    orders: readonly GridOrder[],
  ): Promise<void> {
    for (const level of levelsBelowMark(bot.levels, mark)) {
      if (level.index === bot.gridCount - 1) continue;
      const atLevel = orders.filter((o) => o.levelIndex === level.index);
      if (atLevel.some((o) => o.status === 'open')) continue;
      const cycle = atLevel.filter((o) => o.side === 'buy').length;
      await this.placeAndRecord(principal, bot, market, level, 'buy', cycle, level.price, level.qty);
    }
  }

  private async placeAndRecord(
    principal: Principal,
    bot: GridBot,
    market: Market,
    level: GridLevelPlan,
    side: 'buy' | 'sell',
    cycle: number,
    price: Amount,
    qty: Amount,
  ): Promise<GridOrder> {
    const clientOrderId = gridClientOrderId(bot.botId, level.index, side, cycle);
    const placed = await this.ports.placeLevel(
      principal,
      { marketId: market.id, side, type: 'limit', tif: 'GTC', price, qty, clientOrderId },
      bot.botId,
    );
    return this.ports.store.saveOrder({
      clientOrderId,
      botId: bot.botId,
      levelIndex: level.index,
      side,
      cycle,
      orderId: placed.id,
      price,
      qty,
      holdAmount: placed.holdAmount,
      status: 'open',
      pairProfit: null,
      placedAt: this.now(),
      closedAt: null,
    });
  }

  async get(principal: Principal, botId: string): Promise<GridBotView> {
    const bot = await this.ports.store.findBot(botId);
    if (!bot || bot.userId !== principal.userId) throw new GridError('Grid bot not found', 'trade.grid_not_found');
    return this.view(bot);
  }

  async withdrawProfit(principal: Principal, input: GridWithdrawInput): Promise<GridWithdrawalView> {
    assertBotVerification(this.ports.verification(), principal.tier);
    if (!REQUEST_KEY.test(input.requestId)) {
      throw new GridError('requestId must be 8 to 120 letters, digits or : . _ -', 'trade.grid_request_key_invalid');
    }
    const amount = positiveAmount(input.amount, 'trade.bots_withdraw_amount_invalid', 'Amount');
    const asset = input.asset;
    const cap = this.ports.policy.withdrawDailyCap.get(asset);
    if (cap === undefined) {
      throw new GridError(`The platform has not set a daily withdrawal cap for ${asset}`, 'trade.bots_withdraw_cap_unset', { asset });
    }
    const withdrawalId = gridWithdrawalKey(input.botId, input.requestId);
    if (withdrawalId.length > STEP_UP_REQUEST_ID_MAX) {
      throw new GridError('requestId is too long for this bot', 'trade.grid_request_key_invalid');
    }
    const stepUp = await this.ports.stepUp.require({
      scope: GRID_WITHDRAW_STEP_UP_SCOPE,
      userId: principal.userId,
      sessionId: principal.sid,
      approvalId: input.stepUpApprovalId,
      fields: { botId: input.botId, requestId: input.requestId, asset, amount: (input.amount ?? '').trim() },
      requestId: withdrawalId,
    });

    const bot = await this.ports.store.findBot(input.botId);
    if (!bot || bot.userId !== principal.userId) throw new GridError('Grid bot not found', 'trade.grid_not_found');
    if (bot.quoteAsset !== asset) {
      throw new GridError(`This bot's profit is in ${bot.quoteAsset}, not ${asset}`, 'trade.bots_withdraw_asset_mismatch', {
        asset: bot.quoteAsset,
      });
    }
    const hash = withdrawHash(bot.botId, asset, amount);
    const same = (w: GridWithdrawal): GridWithdrawalView => {
      if (w.requestHash !== hash) {
        throw new GridError('This request key already withdrew a different amount', 'trade.bots_withdraw_conflict');
      }
      return withdrawalView(w);
    };
    const stored = await this.ports.store.findWithdrawal(withdrawalId);
    if (stored) return same(stored);

    const free = await this.ports.freeBalance(principal.userId, asset);
    const at = this.now();
    const result = await this.ports.store.withdraw({ withdrawalId, botId: bot.botId, userId: principal.userId, asset, at }, (state) => {
      const reserve = state.reserve;
      if (!reserve || reserve.releasedAt !== null) {
        throw new GridError(
          'This bot has stopped and released its reserve; its profit is already free',
          'trade.bots_withdraw_reserve_released',
        );
      }
      const remaining = cap > state.usedToday ? cap - state.usedToday : 0n;
      if (amount > remaining) {
        throw new GridError(
          `That is more than today's withdrawal cap allows: ${formatAmount(remaining)} ${asset} left`,
          'trade.bots_withdraw_cap_exceeded',
          {
            cap: formatAmount(cap),
            used: formatAmount(state.usedToday),
            remaining: formatAmount(remaining),
          },
        );
      }
      const profit = reserve.amount > bot.investment ? reserve.amount - bot.investment : 0n;
      if (amount > profit) {
        throw new GridError(`That is more than the bot's profit: ${formatAmount(profit)} ${asset}`, 'trade.bots_withdraw_exceeds_profit', {
          available: formatAmount(profit),
        });
      }
      if (amount > free) {
        throw new GridError(
          `That is more than your free ${asset}: ${formatAmount(free > 0n ? free : 0n)} ${asset}`,
          'trade.bots_withdraw_exceeds_balance',
          { available: formatAmount(free > 0n ? free : 0n) },
        );
      }
      return {
        withdrawalId,
        botId: bot.botId,
        userId: principal.userId,
        requestId: input.requestId,
        requestHash: hash,
        asset,
        amount,
        profitBefore: profit,
        profitAfter: profit - amount,
        reserveBefore: reserve.amount,
        reserveAfter: reserve.amount - amount,
        dailyCap: cap,
        capUsed: state.usedToday + amount,
        capRemaining: remaining - amount,
        stepUpEventId: stepUp.stepUpEventId,
        appliedAt: at,
      };
    });
    return result.created ? withdrawalView(result.withdrawal) : same(result.withdrawal);
  }

  async list(principal: Principal): Promise<GridBotView[]> {
    const bots = await this.ports.store.listBots(principal.userId);
    return Promise.all(bots.map((b) => this.view(b)));
  }

  async topUp(principal: Principal, input: GridTopUpInput): Promise<GridTopUpView> {
    assertBotVerification(this.ports.verification(), principal.tier);
    if (!REQUEST_KEY.test(input.requestId)) {
      throw new GridError('requestId must be 8 to 120 letters, digits or : . _ -', 'trade.grid_request_key_invalid');
    }
    const bot = await this.ports.store.findBot(input.botId);
    if (!bot || bot.userId !== principal.userId) throw new GridError('Grid bot not found', 'trade.grid_not_found');
    const asset = (input.asset ?? '').trim().toUpperCase();
    if (asset !== bot.quoteAsset) {
      throw new GridError(`A grid is topped up in ${bot.quoteAsset} only`, 'trade.bots_grid_topup_quote_only', {
        field: 'Asset',
        asset: bot.quoteAsset,
      });
    }
    const amount = positiveAmount(input.amount, 'trade.bots_grid_topup_amount_invalid', 'Amount');
    const topUpId = gridTopUpKey(bot.botId, input.requestId);
    const hash = topUpHash(bot.botId, asset, amount);
    const stored = await this.ports.store.findTopUp(topUpId);
    if (stored) return this.sameTopUp(stored, hash);
    if (!isLive(bot.status)) throw new GridError('This grid bot is not running', 'trade.grid_not_running');
    const market = await this.ports.marketBySymbol(bot.symbol);
    if (!market) throw new GridError(`Market ${bot.symbol} not found`, 'trade.grid_market_not_found');

    const saved = await this.ports.store.topUp(
      { topUpId, botId: bot.botId, userId: principal.userId, asset },
      async ({ bot: current, reserve, gridUnused }) => {
        if (!isLive(current.status) || !reserve || reserve.releasedAt !== null) {
          throw new GridError('This grid bot is not running', 'trade.grid_not_running');
        }
        const left = await this.freeForTopUp(principal.userId, asset, gridUnused);
        if (amount > left) {
          throw new GridError(
            `Top-up ${formatAmount(amount)} ${asset} is more than the ${formatAmount(left)} ${asset} free`,
            'trade.bots_grid_topup_exceeds_free',
            { field: 'Amount', asset, free: formatAmount(left) },
          );
        }
        const investmentAfter = current.investment + amount;
        const plan = planGrid({
          lower: current.lowerPrice,
          upper: current.upperPrice,
          count: current.gridCount,
          investment: investmentAfter,
          market,
        });
        const topUp: GridTopUp = {
          topUpId,
          botId: current.botId,
          userId: principal.userId,
          requestId: input.requestId,
          requestHash: hash,
          asset,
          amount,
          investmentBefore: current.investment,
          investmentAfter,
          freeBefore: left,
          appliedAt: this.now(),
        };
        return { topUp, levels: plan.levels };
      },
    );
    if (!saved.created) return this.sameTopUp(saved.topUp, hash);
    const after = await this.stored(bot.botId);
    if (isLive(after.status)) await this.tick(after).catch(() => undefined);
    return this.topUpView(saved.topUp);
  }

  private async freeForTopUp(userId: string, asset: string, gridUnused: Amount): Promise<Amount> {
    const free = await this.ports.freeBalance(userId, asset);
    const rest = free - (await this.ports.copyUnusedReserves(userId, asset)) - gridUnused;
    return rest > 0n ? rest : 0n;
  }

  async topUpFree(principal: Principal, botId: string): Promise<{ readonly asset: string; readonly free: string }> {
    assertBotVerification(this.ports.verification(), principal.tier);
    const bot = await this.ports.store.findBot(botId);
    if (!bot || bot.userId !== principal.userId) throw new GridError('Grid bot not found', 'trade.grid_not_found');
    const asset = bot.quoteAsset;
    const unused = await this.ports.store.sumUnusedReserves(principal.userId, asset);
    return { asset, free: formatAmount(await this.freeForTopUp(principal.userId, asset, unused)) };
  }

  private async sameTopUp(stored: GridTopUp, hash: string): Promise<GridTopUpView> {
    if (stored.requestHash !== hash) {
      throw new GridError('This request key already made a different top-up', 'trade.bots_grid_topup_conflict');
    }
    return this.topUpView(stored);
  }

  private async topUpView(t: GridTopUp): Promise<GridTopUpView> {
    return {
      topUpId: t.topUpId,
      botId: t.botId,
      asset: t.asset,
      amount: formatAmount(t.amount),
      investmentBefore: formatAmount(t.investmentBefore),
      investmentAfter: formatAmount(t.investmentAfter),
      freeBefore: formatAmount(t.freeBefore),
      appliedAt: t.appliedAt.toISOString(),
      bot: await this.view(await this.stored(t.botId)),
    };
  }

  async modify(principal: Principal, input: GridModifyInput): Promise<GridBotView> {
    assertBotVerification(this.ports.verification(), principal.tier);
    const bot = await this.ports.store.findBot(input.botId);
    if (!bot || bot.userId !== principal.userId) throw new GridError('Grid bot not found', 'trade.grid_not_found');
    if (!isLive(bot.status)) throw new GridError('This grid bot is not running', 'trade.grid_not_running');
    if (input.trailing) {
      const raw = (input.shiftLimitPercent ?? '').trim();
      if (raw === '') {
        throw new GridError('Shift limit is required to trail the grid', 'trade.bots_grid_trailing_shift_limit_required', {
          field: 'Shift limit',
        });
      }
      let limit: Amount | null = null;
      try {
        limit = parseAmount(raw);
      } catch {
        limit = null;
      }
      if (limit === null || limit <= 0n || limit > parseAmount('100')) {
        throw new GridError('Shift limit must be a percent above 0 and at most 100', 'trade.bots_grid_trailing_shift_limit_invalid', {
          field: 'Shift limit',
        });
      }
    }
    const min = input.minGridCount;
    if (min !== null && min !== undefined) {
      if (!Number.isInteger(min) || min < GRID_COUNT_FLOOR) {
        throw new GridError(
          `Minimum grid count must be a whole number of at least ${GRID_COUNT_FLOOR}`,
          'trade.bots_grid_min_count_invalid',
          {
            field: 'Minimum grid count',
          },
        );
      }
      if (min > bot.gridCount) {
        throw new GridError(
          `Minimum grid count can't be more than the grid count (${bot.gridCount})`,
          'trade.bots_grid_min_count_above_count',
          { field: 'Minimum grid count', gridCount: String(bot.gridCount) },
        );
      }
    }
    if (input.trailing || (min !== null && min !== undefined)) {
      throw new GridError('Trailing a grid is not built; the grid keeps its range', 'trade.bots_grid_trailing_not_built');
    }
    return this.view(bot);
  }

  async setExits(principal: Principal, input: GridExitsInput): Promise<GridExitsView> {
    assertBotVerification(this.ports.verification(), principal.tier);
    const bot = await this.ports.store.findBot(input.botId);
    if (!bot || bot.userId !== principal.userId) throw new GridError('Grid bot not found', 'trade.grid_not_found');
    for (const [raw, field] of [
      [input.rsiBelow, 'RSI exit'],
      [input.rsiAbove, 'RSI exit'],
    ] as const) {
      if ((raw ?? '').trim() !== '') {
        throw new GridError('No RSI source is connected, so an RSI exit can’t be saved', 'trade.bots_grid_rsi_source_not_set', { field });
      }
    }
    const price = (raw: string | null | undefined, field: string): Amount | null => {
      const value = (raw ?? '').trim();
      if (value === '') return null;
      let amount: Amount | null = null;
      try {
        amount = parseAmount(value);
      } catch {
        amount = null;
      }
      if (amount === null || amount <= 0n)
        throw new GridError(`${field} must be a price above zero`, 'trade.bots_grid_exit_price_invalid', { field });
      return amount;
    };
    const exitBelow = price(input.stopBelow, 'Stop when the price falls to');
    const exitAbove = price(input.stopAbove, 'Stop when the price rises to');
    if (exitBelow !== null && exitAbove !== null && exitBelow >= exitAbove) {
      throw new GridError('The falls-to price must be below the rises-to price', 'trade.bots_grid_exit_price_invalid', {
        field: 'Stop when the price falls to',
      });
    }
    if (!(await this.ports.store.setExits({ botId: bot.botId, exits: { exitBelow, exitAbove }, at: this.now(), from: LIVE }))) {
      throw new GridError('This grid bot is not running', 'trade.grid_not_running');
    }
    return exitsView({ ...bot, exitBelow, exitAbove });
  }

  async setIdleYield(principal: Principal, input: { botId: string; on: boolean }): Promise<{ on: false }> {
    assertBotVerification(this.ports.verification(), principal.tier);
    const bot = await this.ports.store.findBot(input.botId);
    if (!bot || bot.userId !== principal.userId) throw new GridError('Grid bot not found', 'trade.grid_not_found');
    if (!isLive(bot.status)) throw new GridError('This grid bot is not running', 'trade.grid_not_running');
    if (!input.on) return { on: false };
    throw new GridError(
      'Idle-fund yield goes through the bank earn door, which is not connected; nothing was moved',
      'trade.bots_grid_idle_yield_unwired',
      {
        door: 'bank.earn',
      },
    );
  }

  async stop(principal: Principal, botId: string): Promise<GridBotView> {
    const bot = await this.ports.store.findBot(botId);
    if (!bot || bot.userId !== principal.userId) throw new GridError('Grid bot not found', 'trade.grid_not_found');
    await this.ports.store.setStatus(botId, 'stopped', 'owner_stop', this.now(), STOPPABLE);
    await this.windDown(principal, bot);
    return this.view(await this.stored(botId));
  }

  private async windDown(principal: Principal, bot: GridBot): Promise<void> {
    const orders = await this.ports.store.listOrders(bot.botId);
    let left = 0;
    for (const order of orders.filter((o) => o.status === 'open')) {
      try {
        if (!(await this.closeOne(principal, bot, order))) left += 1;
      } catch {
        left += 1;
      }
    }
    for (const slot of this.unsavedSlots(bot, orders)) {
      try {
        const record = await this.ports.findOrder(orderIdFor(bot.userId, bot.marketId, slot.clientOrderId));
        if (!record) continue;
        const order = await this.ports.store.saveOrder({
          ...slot,
          botId: bot.botId,
          orderId: record.id,
          price: record.price ?? 0n,
          qty: record.qty,
          holdAmount: record.holdAmount,
          status: 'open',
          pairProfit: null,
          placedAt: this.now(),
          closedAt: null,
        });
        if (order.status === 'open' && !(await this.closeOne(principal, bot, order))) left += 1;
      } catch {
        left += 1;
      }
    }
    if (left === 0) await this.ports.store.releaseReserve(bot.botId, this.now());
  }

  private async closeOne(principal: Principal, bot: GridBot, order: GridOrder): Promise<boolean> {
    let record = await this.ports.findOrder(order.orderId);
    if (!record) return true;
    if (!ORDER_FINAL[record.status]) {
      await this.ports.cancelOrder(principal, order.orderId);
      record = await this.ports.findOrder(order.orderId);
    }
    if (!record || !ORDER_FINAL[record.status]) return false;
    await this.settle(principal, bot, null, order, record);
    return true;
  }

  private unsavedSlots(bot: GridBot, orders: readonly GridOrder[]): OrderSlot[] {
    const saved = new Set(orders.map((o) => o.clientOrderId));
    const slots: OrderSlot[] = [];
    for (const level of bot.levels) {
      if (level.index === bot.gridCount - 1) continue;
      const buys = orders.filter((o) => o.levelIndex === level.index && o.side === 'buy');
      slots.push({ clientOrderId: '', levelIndex: level.index, side: 'buy', cycle: buys.length });
      for (const buy of buys)
        if (buy.status !== 'cancelled') slots.push({ clientOrderId: '', levelIndex: level.index, side: 'sell', cycle: buy.cycle });
    }
    return slots
      .map((s) => ({ ...s, clientOrderId: gridClientOrderId(bot.botId, s.levelIndex, s.side, s.cycle) }))
      .filter((s) => !saved.has(s.clientOrderId));
  }

  private tickPrincipal(bot: GridBot): Principal {
    const now = this.now();
    return principalFromAlgoGrant({
      userId: bot.userId,
      grant: bot.placeGrant,
      expiresAt: new Date(now.getTime() + TICK_AUTHORITY_MS),
      now,
    });
  }

  async tickAll(): Promise<string[]> {
    const ticked: string[] = [];
    const stale = new Date(this.now().getTime() - INITIALIZING_STALE_MS);
    for (const bot of await this.ports.store.listStaleInitializing(stale)) {
      if (this.driving.has(bot.botId)) continue;
      await this.ports.store.setStatus(bot.botId, 'running', null, this.now(), ['initializing']);
    }
    for (const bot of await this.ports.store.listLiveBots()) {
      ticked.push(bot.botId);
      try {
        await this.tick(bot);
      } catch (error) {
        const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
        const reason = typeof code === 'string' ? code : 'trade.grid_tick_failed';
        await this.ports.store.setStatus(bot.botId, bot.status, reason, this.now(), [bot.status]);
      }
    }
    for (const bot of await this.ports.store.listWindingDown()) {
      try {
        await this.windDown(this.tickPrincipal(bot), bot);
      } catch {
      }
    }
    return ticked;
  }

  async tick(bot: GridBot): Promise<void> {
    if (this.driving.has(bot.botId)) return;
    this.driving.add(bot.botId);
    const principal = this.tickPrincipal(bot);
    try {
      await this.drive(principal, bot);
    } finally {
      try {
        const after = await this.ports.store.findBot(bot.botId);
        if (after && !isLive(after.status)) await this.windDown(principal, after);
      } finally {
        this.driving.delete(bot.botId);
      }
    }
  }

  private async drive(principal: Principal, bot: GridBot): Promise<void> {
    const market = await this.ports.marketBySymbol(bot.symbol);
    if (!market) throw new GridError(`Market ${bot.symbol} not found`, 'trade.grid_market_not_found');
    if (botOrdersHalted(await this.pauses(), market.symbol, market.id)) return;
    if (await this.priceExitReached(bot, market)) {
      await this.ports.store.setStatus(bot.botId, 'stopped', PRICE_EXIT_REASON, this.now(), LIVE);
      return;
    }

    for (const order of await this.ports.store.listOrders(bot.botId)) {
      if (order.status !== 'open') continue;
      const record = await this.ports.findOrder(order.orderId);
      if (record && ORDER_FINAL[record.status]) await this.settle(principal, bot, market, order, record);
    }
    await this.resizeStaleBuys(principal, bot, market);

    const mark = markOf(await this.ports.depth(market.id));
    if (mark === null) return;
    if (!markInRange(bot.lowerPrice, bot.upperPrice, mark)) {
      if (bot.status !== 'paused_range') {
        await this.ports.store.setStatus(bot.botId, 'paused_range', 'mark_outside_range', this.now(), ['running']);
      }
      return;
    }
    if (bot.status !== 'running' && !(await this.ports.store.setStatus(bot.botId, 'running', null, this.now(), ['paused_range']))) {
      return;
    }
    await this.placeMissingBuys(principal, bot, market, mark, await this.ports.store.listOrders(bot.botId));
  }

  private async priceExitReached(bot: GridBot, market: Market): Promise<boolean> {
    if (bot.exitBelow === null && bot.exitAbove === null) return false;
    const depth = await this.ports.depth(market.id);
    const bid = depth.bids[0]?.[0];
    const ask = depth.asks[0]?.[0];
    if (bot.exitBelow !== null && bid && parseAmount(bid) <= bot.exitBelow) return true;
    return bot.exitAbove !== null && !!ask && parseAmount(ask) >= bot.exitAbove;
  }

  private async resizeStaleBuys(principal: Principal, bot: GridBot, market: Market): Promise<void> {
    for (const order of await this.ports.store.listOrders(bot.botId)) {
      if (order.status !== 'open' || order.side !== 'buy') continue;
      const level = bot.levels[order.levelIndex];
      if (!level || level.qty === order.qty) continue;
      let record = await this.ports.findOrder(order.orderId);
      if (record && !ORDER_FINAL[record.status]) {
        await this.ports.cancelOrder(principal, order.orderId);
        record = await this.ports.findOrder(order.orderId);
      }
      if (record && ORDER_FINAL[record.status]) await this.settle(principal, bot, market, order, record);
    }
  }

  private async settle(principal: Principal, bot: GridBot, market: Market | null, order: GridOrder, record: OrderRecord): Promise<void> {
    if (record.filledQty === 0n) {
      await this.ports.store.closeOrder(order.clientOrderId, 'cancelled', null, this.now());
      return;
    }
    const fills = await this.ports.fillsForOrder(principal, order.orderId);
    if (order.side === 'buy') {
      const above = bot.levels[order.levelIndex + 1];
      if (market && above) {
        const baseFee = fills.filter((f) => f.feeAsset === bot.baseAsset).reduce((a, f) => a + f.feeAmount, 0n);
        const qty = floorTo(record.filledQty - baseFee, market.lotSize);
        if (qty > 0n && qty >= market.minQty) {
          await this.placeAndRecord(principal, bot, market, bot.levels[order.levelIndex]!, 'sell', order.cycle, above.price, qty);
        }
      }
      await this.ports.store.closeOrder(order.clientOrderId, 'filled', null, this.now());
      return;
    }
    if (record.filledQty < record.qty) {
      await this.ports.store.closeOrder(order.clientOrderId, 'partial', null, this.now());
      return;
    }
    const buy = (await this.ports.store.listOrders(bot.botId)).find(
      (o) => o.levelIndex === order.levelIndex && o.side === 'buy' && o.cycle === order.cycle,
    );
    const profit = buy ? await this.pairProfit(principal, bot, buy, fills) : null;
    await this.ports.store.closeOrder(order.clientOrderId, 'filled', profit, this.now());
  }

  private async pairProfit(principal: Principal, bot: GridBot, buy: GridOrder, sellFills: FillRecord[]): Promise<Amount | null> {
    const buyFills = await this.ports.fillsForOrder(principal, buy.orderId);
    const known = (f: FillRecord) => f.feeAmount === 0n || f.feeAsset === bot.baseAsset || f.feeAsset === bot.quoteAsset;
    if (![...buyFills, ...sellFills].every(known)) return null;
    const fee = (fills: FillRecord[], asset: string) => fills.filter((f) => f.feeAsset === asset).reduce((a, f) => a + f.feeAmount, 0n);
    const quote = (fills: FillRecord[]) => fills.reduce((a, f) => a + f.quoteAmount, 0n);
    const base = (fills: FillRecord[]) => fills.reduce((a, f) => a + f.qty, 0n);
    const bought = base(buyFills) - fee(buyFills, bot.baseAsset);
    const sold = base(sellFills) + fee(sellFills, bot.baseAsset);
    if (bought <= 0n || sold > bought) return null;
    const cost = div(mul(quote(buyFills) + fee(buyFills, bot.quoteAsset), sold, 'ceil'), bought, 'ceil');
    return quote(sellFills) - fee(sellFills, bot.quoteAsset) - cost;
  }

  private async withdrawable(bot: GridBot, reserve: GridReserve | null): Promise<Amount> {
    if (!reserve || reserve.releasedAt !== null || reserve.amount <= bot.investment) return 0n;
    const profit = reserve.amount - bot.investment;
    const free = await this.ports.freeBalance(bot.userId, bot.quoteAsset);
    return free <= 0n ? 0n : free < profit ? free : profit;
  }

  private async view(bot: GridBot): Promise<GridBotView> {
    const botId = bot.botId;
    const orders = await this.ports.store.listOrders(botId);
    const reserve = await this.ports.store.getReserve(botId);
    const closed = orders.filter((o) => o.side === 'sell' && o.status === 'filled' && o.pairProfit !== null);
    const gridProfit = closed.reduce((a, o) => a + o.pairProfit!, 0n);
    const openAt = (index: number) => {
      const o = orders.find((x) => x.status === 'open' && (x.side === 'buy' ? x.levelIndex === index : x.levelIndex + 1 === index));
      return o ? { side: o.side, orderId: o.orderId, clientOrderId: o.clientOrderId } : null;
    };
    return {
      botId,
      clientRequestId: bot.clientRequestId,
      symbol: bot.symbol,
      baseAsset: bot.baseAsset,
      quoteAsset: bot.quoteAsset,
      lowerPrice: formatAmount(bot.lowerPrice),
      upperPrice: formatAmount(bot.upperPrice),
      gridCount: bot.gridCount,
      investment: formatAmount(bot.investment),
      reinitCount: bot.reinitCount,
      status: bot.status,
      statusReason: bot.statusReason,
      reserve: reserve
        ? {
            key: reserve.reserveKey,
            asset: reserve.asset,
            amount: formatAmount(reserve.amount),
            releasedAt: reserve.releasedAt?.toISOString() ?? null,
          }
        : null,
      levels: bot.levels.map((l) => ({
        index: l.index,
        price: formatAmount(l.price),
        qty: formatAmount(l.qty),
        hold: formatAmount(l.hold),
        openOrder: openAt(l.index),
      })),
      orders: orders.map((o) => ({
        clientOrderId: o.clientOrderId,
        orderId: o.orderId,
        levelIndex: o.levelIndex,
        side: o.side,
        cycle: o.cycle,
        price: formatAmount(o.price),
        qty: formatAmount(o.qty),
        holdAmount: formatAmount(o.holdAmount),
        status: o.status,
        pairProfit: o.pairProfit === null ? null : formatAmount(o.pairProfit),
      })),
      exits: exitsView(bot),
      gridProfit: formatAmount(gridProfit),
      withdrawableProfit: formatAmount(await this.withdrawable(bot, reserve)),
      closedPairs: closed.length,
      gridApr: gridApr(gridProfit, bot.investment, this.now().getTime() - bot.createdAt.getTime()),
      createdAt: bot.createdAt.toISOString(),
    };
  }
}
