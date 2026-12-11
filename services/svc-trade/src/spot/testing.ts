import type { RankPerks } from '@intafaced/contracts';
import { BASE_PERKS } from '@intafaced/contracts/identity';
import { parseAmount } from '@intafaced/ledger-client';
import type { Principal } from '@intafaced/auth';
import type {
  EngineAmendRequest,
  EngineAmendResult,
  EngineCancelResult,
  EngineCancellation,
  EngineDepth,
  EngineFill,
  EngineMassCancelRequest,
  EngineMassCancelResult,
  EngineSubmitRequest,
  EngineSubmitResult,
  MatchingClient,
} from './matching-client.js';
import { massCancelSessionRefuse, readSessionId } from './matching-client.js';
import type { RankPerksSource } from './rank-perks.js';
import type { EmailProofSource } from './email-proof.js';
import { TradeError } from './types.js';
import { decideMarketAction, type MarketLifecyclePort } from '../market-lifecycle.js';
import type { Market } from './types.js';
import type { MarketStateSnapshot } from '@intafaced/exchange-contract';
import { parseFeeScheduleJson, type OwnerFeeSchedule } from './fee-schedule.js';

export const PUBLISHED_TEST_FEE_SCHEDULE: OwnerFeeSchedule = parseFeeScheduleJson(
  JSON.stringify({ published: true, version: 'test', makerBps: '10', takerBps: '20' }),
);

export const READY_MARKET_LIFECYCLE: MarketLifecyclePort = {
  snapshot(market): MarketStateSnapshot {
    const observedAt = '2026-08-24T16:00:00.000Z';
    return {
      marketId: market.id,
      ruleVersion: 'test.rules.v1',
      instrumentId: market.id,
      instrumentVersion: 'test.instrument.v1',
      state: 'OPEN',
      reasonCategory: 'NORMAL',
      reasonCode: 'trade.lifecycle.ready',
      effectiveAt: observedAt,
      observedAt,
      lastGoodState: 'OPEN',
      allowedActions: ['PLACE', 'PLACE_POST_ONLY', 'AMEND', 'CANCEL', 'REDUCE', 'CLOSE', 'TRIGGER', 'QUOTE', 'RFQ'],
      transitionId: `test.transition:${market.id}`,
      evidenceRefs: [`test.evidence:${market.id}`],
    };
  },
  admit(snapshot, action) {
    return decideMarketAction(snapshot, action);
  },
};

export const READY_MARKET_NOW = (): Date => new Date('2026-08-24T16:00:00.000Z');

export function readyMarket(marketId: string, overrides: Partial<Market> = {}): Market {
  return {
    id: marketId,
    symbol: overrides.symbol ?? 'BTC/USDT',
    baseAsset: overrides.baseAsset ?? 'BTC',
    quoteAsset: overrides.quoteAsset ?? 'USDT',
    kind: overrides.kind ?? 'spot',
    tickSize: overrides.tickSize ?? parseAmount('0.01'),
    lotSize: overrides.lotSize ?? parseAmount('0.0001'),
    minQty: overrides.minQty ?? parseAmount('0.0001'),
    maxQty: overrides.maxQty ?? parseAmount('1000'),
    minNotional: overrides.minNotional ?? parseAmount('1'),
    status: overrides.status ?? 'active',
    makerBps: overrides.makerBps ?? 10,
    takerBps: overrides.takerBps ?? 20,
    listedAt: overrides.listedAt ?? null,
    assetClass: overrides.assetClass ?? 'crypto',
    schedule: overrides.schedule ?? 'crypto-24x7',
    paper: overrides.paper ?? false,
  };
}

export function restsInFull(request: EngineSubmitRequest, sequence: number): EngineSubmitResult {
  return {
    accepted: true,
    sequence,
    fills: [],
    resting: {
      kind: 'book',
      orderId: request.orderId,
      accountId: request.accountId,
      side: request.side,
      price: request.price ?? '0',
      remaining: request.qty,
      sequence,
      version: 1,
    },
    rejected: null,
    cancellations: [],
    triggered: [],
  };
}

export interface ScriptedFill {
  makerOrderId: string;
  makerAccountId: string;
  price: string;
  qty: string;
}

export class StubMatching implements MatchingClient {
  readonly submitted: Array<{ marketId: string; request: EngineSubmitRequest }> = [];
  readonly cancelledOrders: string[] = [];
  readonly massCancels: Array<{ marketId: string; accountId: string }> = [];
  readonly amended: Array<{ marketId: string; orderId: string; request: EngineAmendRequest }> = [];
  readonly listedMarkets: string[] = [];
  readonly liveRemaining = new Map<string, string>();
  readonly liveVersion = new Map<string, number>();
  readonly liveAccount = new Map<string, string>();

  asks: Array<readonly [string, string]> = [];
  bids: Array<readonly [string, string]> = [];

  onSubmit: ((request: EngineSubmitRequest) => Promise<void> | void) | null = null;

  private sequence = 0;
  private readonly script: Array<(request: EngineSubmitRequest, next: () => number) => EngineSubmitResult> = [];
  private readonly cancelScript = new Map<string, EngineCancelResult>();
  private readonly liveById = new Map<string, string>();

  script1(fn: (request: EngineSubmitRequest, next: () => number) => EngineSubmitResult): this {
    this.script.push(fn);
    return this;
  }

  scriptFills(fills: readonly ScriptedFill[], options: { restRemainder?: string; cancelRemainder?: string } = {}): this {
    return this.script1((request, next) => {
      const sequence = next();
      const engineFills: EngineFill[] = fills.map((f) => ({
        sequence: next(),
        makerOrderId: f.makerOrderId,
        makerAccountId: f.makerAccountId,
        takerOrderId: request.orderId,
        takerAccountId: request.accountId,
        takerSide: request.side,
        price: f.price,
        qty: f.qty,
      }));

      return {
        accepted: true,
        sequence,
        fills: engineFills,
        resting: options.restRemainder
          ? {
              kind: 'book',
              orderId: request.orderId,
              accountId: request.accountId,
              side: request.side,
              price: request.price ?? '0',
              remaining: options.restRemainder,
              sequence,
            }
          : null,
        rejected: null,
        cancellations: options.cancelRemainder
          ? [
              {
                orderId: request.orderId,
                accountId: request.accountId,
                remainingQty: options.cancelRemainder,
                sequence: next(),
                reason: 'ioc_remainder',
              },
            ]
          : [],
        triggered: [],
      };
    });
  }

  scriptRejection(code: string, message = code): this {
    return this.script1(() => ({
      accepted: false,
      sequence: null,
      fills: [],
      resting: null,
      rejected: { code, message },
      cancellations: [],
      triggered: [],
    }));
  }

  scriptSelfTradePrevention(pulledOrderId: string, accountId: string, remainingQty: string): this {
    return this.script1((request, next) => {
      const sequence = next();
      return {
        accepted: true,
        sequence,
        fills: [],
        resting: {
          kind: 'book',
          orderId: request.orderId,
          accountId: request.accountId,
          side: request.side,
          price: request.price ?? '0',
          remaining: request.qty,
          sequence,
        },
        rejected: null,
        cancellations: [{ orderId: pulledOrderId, accountId, remainingQty, sequence: next(), reason: 'self_trade_prevention' }],
        triggered: [],
      };
    });
  }

  scriptCancelMiss(orderId: string): this {
    this.cancelScript.set(orderId, { cancelled: false, orderId, sequence: null, cancellation: null });
    this.liveById.delete(orderId);
    this.liveRemaining.delete(orderId);
    this.liveVersion.delete(orderId);
    this.liveAccount.delete(orderId);
    return this;
  }

  scriptLive(orderId: string, marketId: string, remaining = '1', version = 1, accountId = ''): this {
    this.liveById.set(orderId, marketId);
    this.liveRemaining.set(orderId, remaining);
    this.liveVersion.set(orderId, version);
    this.liveAccount.set(orderId, accountId);
    return this;
  }

  amendScript: ((marketId: string, orderId: string, request: EngineAmendRequest) => Promise<EngineAmendResult> | EngineAmendResult) | null =
    null;

  async submit(marketId: string, request: EngineSubmitRequest): Promise<EngineSubmitResult> {
    this.submitted.push({ marketId, request });
    this.liveById.set(request.orderId, marketId);
    this.liveRemaining.set(request.orderId, request.qty);
    this.liveVersion.set(request.orderId, 1);
    this.liveAccount.set(request.orderId, request.accountId);
    if (this.onSubmit) await this.onSubmit(request);
    const fn = this.script.shift();
    return fn ? fn(request, () => ++this.sequence) : restsInFull(request, ++this.sequence);
  }

  async cancel(_marketId: string, orderId: string): Promise<EngineCancelResult> {
    this.cancelledOrders.push(orderId);
    const scripted = this.cancelScript.get(orderId);
    if (scripted) {
      this.liveById.delete(orderId);
      this.liveRemaining.delete(orderId);
      this.liveVersion.delete(orderId);
      this.liveAccount.delete(orderId);
      return scripted;
    }

    const remainingQty = this.liveRemaining.get(orderId) ?? '0';
    this.liveById.delete(orderId);
    this.liveRemaining.delete(orderId);
    this.liveVersion.delete(orderId);
    this.liveAccount.delete(orderId);
    const sequence = ++this.sequence;
    return {
      cancelled: true,
      orderId,
      sequence,
      cancellation: { orderId, accountId: '', remainingQty, sequence, reason: 'requested' },
    };
  }

  async massCancel(marketId: string, request: EngineMassCancelRequest): Promise<EngineMassCancelResult> {
    this.massCancels.push({ marketId, accountId: request.accountId });
    const sessionRefuse = massCancelSessionRefuse(readSessionId(request as { sessionId?: string | null }));
    if (sessionRefuse) {
      return { accepted: false, accountId: request.accountId, cancellations: [], rejected: sessionRefuse };
    }
    const cancellations: EngineCancellation[] = [];
    for (const [orderId, liveMarket] of [...this.liveById.entries()]) {
      if (liveMarket !== marketId) continue;
      if (this.liveAccount.get(orderId) !== request.accountId) continue;
      const sequence = ++this.sequence;
      const remaining = this.liveRemaining.get(orderId) ?? '0';
      this.liveById.delete(orderId);
      this.liveRemaining.delete(orderId);
      this.liveVersion.delete(orderId);
      this.liveAccount.delete(orderId);
      cancellations.push({
        orderId,
        accountId: request.accountId,
        remainingQty: remaining,
        sequence,
        reason: 'requested',
      });
    }
    return { accepted: true, accountId: request.accountId, cancellations, rejected: null };
  }

  async amend(marketId: string, orderId: string, request: EngineAmendRequest): Promise<EngineAmendResult> {
    this.amended.push({ marketId, orderId, request });
    if (this.amendScript) return this.amendScript(marketId, orderId, request);

    const liveMarket = this.liveById.get(orderId);
    if (!liveMarket) {
      return {
        accepted: false,
        orderId,
        sequence: null,
        version: null,
        priority: null,
        fills: [],
        resting: null,
        rejected: { code: 'order_not_found', message: `order ${orderId} is not live` },
        cancellations: [],
        triggered: [],
      };
    }
    const expected = this.liveVersion.get(orderId) ?? 1;
    if (request.expectedVersion !== expected) {
      return {
        accepted: false,
        orderId,
        sequence: null,
        version: expected,
        priority: null,
        fills: [],
        resting: null,
        rejected: { code: 'version_mismatch', message: `order ${orderId} is at version ${expected}` },
        cancellations: [],
        triggered: [],
      };
    }
    const previous = parseAmount(this.liveRemaining.get(orderId) ?? '0');
    if (request.expectedRemaining !== undefined && parseAmount(request.expectedRemaining) !== previous) {
      return {
        accepted: false,
        orderId,
        sequence: null,
        version: expected,
        priority: null,
        fills: [],
        resting: null,
        rejected: {
          code: 'remaining_mismatch',
          message: `order ${orderId} has remaining ${this.liveRemaining.get(orderId) ?? '0'}`,
        },
        cancellations: [],
        triggered: [],
      };
    }
    const remaining = request.qty ?? this.liveRemaining.get(orderId) ?? '0';
    const next = parseAmount(remaining);
    const version = expected + 1;
    this.liveRemaining.set(orderId, remaining);
    this.liveVersion.set(orderId, version);
    const sequence = this.sequence;
    return {
      accepted: true,
      orderId,
      sequence,
      version,
      priority: next > previous ? 'lost' : 'retained',
      fills: [],
      resting: {
        kind: 'book',
        orderId,
        accountId: '',
        side: 'buy',
        price: '0',
        remaining,
        sequence,
        version,
      },
      rejected: null,
      cancellations: [],
      triggered: [],
    };
  }

  async depth(): Promise<EngineDepth> {
    return { bids: this.bids, asks: this.asks, sequence: this.sequence };
  }

  async listOrders(marketId: string, _orderId?: string): Promise<import('./matching-client.js').EngineLiveOrders> {
    this.listedMarkets.push(marketId);
    const orders = [...this.liveById.entries()]
      .filter(([, mid]) => mid === marketId)
      .map(([orderId], i) => ({
        marketId,
        orderId,
        accountId: '',
        kind: 'book' as const,
        side: 'buy' as const,
        price: '0',
        remaining: this.liveRemaining.get(orderId) ?? '0',
        sequence: i + 1,
        version: this.liveVersion.get(orderId) ?? 1,
      }));
    return { marketId, orders };
  }

  engineMarketIds: string[] = [];

  async listMarkets(): Promise<import('./matching-client.js').EngineMarketList> {
    return { markets: [...this.engineMarketIds] };
  }

  async reconcile(): Promise<import('./matching-client.js').ReconcileReport> {
    return { checked: 0, agreed: 0, findings: [], refusals: 0, ok: true };
  }

  readonly marked: Array<{ marketId: string; mark: string }> = [];

  async markTrailingStops(marketId: string, mark: string): Promise<import('./matching-client.js').EngineMarkResult> {
    this.marked.push({ marketId, mark });
    return { accepted: true, applied: false, rejected: null };
  }

  simulateProcessRestart(): this {
    this.submitted.length = 0;
    this.cancelledOrders.length = 0;
    this.massCancels.length = 0;
    this.amended.length = 0;
    this.listedMarkets.length = 0;
    this.script.length = 0;
    this.cancelScript.clear();
    this.liveById.clear();
    this.liveRemaining.clear();
    this.liveVersion.clear();
    this.liveAccount.clear();
    this.amendScript = null;
    this.onSubmit = null;
    this.sequence = Math.max(this.sequence, 1);
    this.asks = [];
    this.bids = [];
    return this;
  }
}

export class SubmitAcceptedThenDieMatching extends StubMatching {
  override async submit(marketId: string, request: EngineSubmitRequest): Promise<EngineSubmitResult> {
    await super.submit(marketId, request);
    throw new Error('trade died after matching 200 before fill/ack');
  }
}

export class DuplicateOrderIdMatching extends StubMatching {
  override async submit(marketId: string, request: EngineSubmitRequest): Promise<EngineSubmitResult> {
    await super.submit(marketId, request);
    return {
      accepted: false,
      sequence: null,
      fills: [],
      resting: null,
      rejected: { code: 'duplicate_order_id', message: `order ${request.orderId} was already accepted` },
      cancellations: [],
      triggered: [],
    };
  }
}

export class SubmitUnknownThenAbsentMatching extends StubMatching {
  override async submit(_marketId: string, request: EngineSubmitRequest): Promise<EngineSubmitResult> {
    this.submitted.push({ marketId: _marketId, request });
    throw new Error('submit response timed out after possible dispatch');
  }

  override async cancel(_marketId: string, orderId: string): Promise<EngineCancelResult> {
    this.cancelledOrders.push(orderId);
    return { cancelled: false, orderId, sequence: null, cancellation: null };
  }
}

export class CancelTimeoutMatching extends StubMatching {
  override async cancel(_marketId: string, _orderId: string): Promise<EngineCancelResult> {
    throw new Error('cancel transport timed out');
  }
}

export class StubPerks implements RankPerksSource {
  readonly discounts = new Map<string, number>();
  unavailable = false;

  async perksOf(userId: string): Promise<RankPerks> {
    if (this.unavailable) throw new Error('svc-identity is unreachable');
    return { ...BASE_PERKS, feeDiscountBps: this.discounts.get(userId) ?? 0 };
  }
}

export function principalFor(userId: string, scopes: readonly string[] = ['trade:write']): Principal {
  return {
    sub: userId,
    userId,
    scopes: [...scopes],
    tier: 'basic',
    mfa: false,
    sid: '99999999-9999-4999-8999-999999999999',
    expiresAt: new Date(Date.now() + 3_600_000),
  };
}

export class StubEmailProof implements EmailProofSource {
  readonly missing = new Set<string>();
  unavailable = false;
  readonly lookedUp: string[] = [];

  async get(userId: string): Promise<'accepted' | 'missing'> {
    this.lookedUp.push(userId);
    if (this.unavailable) throw new TradeError('svc-identity is unreachable', 'trade.identity_unavailable');
    return this.missing.has(userId) ? 'missing' : 'accepted';
  }
}
