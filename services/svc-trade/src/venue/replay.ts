import type { z } from 'zod';
import { router, TRPCError } from '@intafaced/contracts/trpc';
import { mountRecord, type RefusalOf } from '@intafaced/contracts/procedure-mount';
import {
  REPLAY_FROM_ADDRESS,
  REPLAY_LOOKUP,
  REPLAY_OWN,
  REPLAY_RUN,
  REPLAY_SCENARIO,
  REPLAY_SCENARIOS,
  type replayDecisionSchema,
} from '@intafaced/contracts/trade-replay-procedures';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client/money';
import {
  VenueRefusalError,
  type ReplayAddressResult,
  type ReplayCandle,
  type ReplayDecision,
  type ReplayEvent,
  type ReplayFrame,
  type ReplayFutureOutcome,
  type ReplayLookupState,
  type ReplayMarketCandles,
  type ReplayPosition,
  type ReplayRunResult,
  type ReplayScenarioPublic,
  type ReplayScenarioSummary,
} from '@intafaced/venue-contracts';
import { LENT_LOOKS, Lookers } from './account-copy.js';
import { UserVenueDoorError, type ConnectedUserVenue, type UserVenueDoor } from './user-venue-door.js';
import { venueChecks } from './venue-trade-clear.js';

export type ReplayDoor = Pick<UserVenueDoor, 'venue' | 'account' | 'perpetualFees'>;

type ReplayErrorCode = 'trade.replay_unavailable' | 'trade.replay_request_invalid' | 'trade.replay_not_found';

class ReplayError extends Error {
  constructor(
    message: string,
    readonly code: ReplayErrorCode,
  ) {
    super(message);
    this.name = 'ReplayError';
  }
}

const refusalOf: RefusalOf = (err) => {
  const e =
    err instanceof ReplayError
      ? err
      : err instanceof VenueRefusalError
        ? new ReplayError(err.refusal.detail, 'trade.replay_unavailable')
        : err instanceof UserVenueDoorError && err.status < 500
          ? new ReplayError(err.message, 'trade.replay_request_invalid')
          : undefined;
  if (!e) return undefined;
  const code =
    e.code === 'trade.replay_unavailable' ? 'SERVICE_UNAVAILABLE' : e.code === 'trade.replay_not_found' ? 'NOT_FOUND' : 'BAD_REQUEST';
  return { code: e.code, error: new TRPCError({ code, message: e.message, cause: e }) };
};

const some = (amount: Amount | null): string | null => (amount === null ? null : formatAmount(amount));
const parseMaybe = (raw: string | null | undefined): Amount | null => (raw === null || raw === undefined ? null : parseAmount(raw));

const candleOf = (c: ReplayCandle) => ({
  openMs: c.openMs,
  openPrice: formatAmount(c.openPrice),
  highPrice: formatAmount(c.highPrice),
  lowPrice: formatAmount(c.lowPrice),
  closePrice: formatAmount(c.closePrice),
  baseVolume: formatAmount(c.baseVolume),
});

const seriesOf = (s: ReplayMarketCandles) => ({ symbol: s.symbol, candles: s.candles.map(candleOf) });

const positionOf = (p: ReplayPosition) => ({
  symbol: p.symbol,
  side: p.side,
  size: formatAmount(p.size),
  entryPrice: formatAmount(p.entryPrice),
  markPrice: formatAmount(p.markPrice),
  margin: formatAmount(p.margin),
  leverage: p.leverage,
  marginMode: p.marginMode,
  unrealisedPnl: formatAmount(p.unrealisedPnl),
  liquidationPrice: some(p.liquidationPrice),
  ...(p.noLiquidation ? { noLiquidation: true as const } : {}),
});

const eventOf = (e: ReplayEvent) => ({
  atMs: e.atMs,
  symbol: e.symbol,
  what: e.what,
  side: e.side,
  size: some(e.size),
  price: some(e.price),
  fee: some(e.fee),
  realisedPnl: some(e.realisedPnl),
  words: e.words,
});

const frameOf = (f: ReplayFrame) => ({
  atMs: f.atMs,
  equity: formatAmount(f.equity),
  openProfit: formatAmount(f.openProfit),
  cash: formatAmount(f.cash),
  positions: f.positions.map(positionOf),
  events: f.events.map(eventOf),
});

const summaryOf = (s: ReplayScenarioSummary) => ({
  id: s.id,
  title: s.title,
  subtitle: s.subtitle,
  source: s.source,
  startMs: s.startMs,
  endMs: s.endMs,
  markets: [...s.markets],
  startEquity: formatAmount(s.startEquity),
});

const scenarioOf = (s: ReplayScenarioPublic) => ({
  id: s.id,
  title: s.title,
  subtitle: s.subtitle,
  source: s.source,
  address: s.address,
  ...(s.tradeScoped ? { tradeScoped: true } : {}),
  ...(s.partialSearch ? { partialSearch: true } : {}),
  startMs: s.startMs,
  endMs: s.endMs,
  primaryMarket: s.primaryMarket,
  markets: s.markets.map((m) => ({
    symbol: m.symbol,
    coin: m.coin,
    szDecimals: m.szDecimals,
    maxLeverage: m.maxLeverage,
    onlyIsolated: m.onlyIsolated,
    tickSize: formatAmount(m.tickSize),
    lotSize: formatAmount(m.lotSize),
    markPrice: formatAmount(m.markPrice),
    bid: formatAmount(m.bid),
    ask: formatAmount(m.ask),
    ...(m.makerFeeBps === undefined ? {} : { makerFeeBps: formatAmount(m.makerFeeBps) }),
    ...(m.takerFeeBps === undefined ? {} : { takerFeeBps: formatAmount(m.takerFeeBps) }),
    ...(m.platformFeeBps === undefined ? {} : { platformFeeBps: formatAmount(m.platformFeeBps) }),
  })),
  leadCandles: s.leadCandles.map(seriesOf),
  startEquity: formatAmount(s.startEquity),
  startCash: formatAmount(s.startCash),
  free: formatAmount(s.free),
  marginUsed: formatAmount(s.marginUsed),
  openProfit: formatAmount(s.openProfit),
  makerFeeBps: formatAmount(s.makerFeeBps),
  takerFeeBps: formatAmount(s.takerFeeBps),
  positions: s.positions.map(positionOf),
  orders: s.orders.map((o) => ({
    id: o.id,
    symbol: o.symbol,
    side: o.side,
    kind: o.kind,
    price: formatAmount(o.price),
    triggerPrice: some(o.triggerPrice),
    size: formatAmount(o.size),
    reduceOnly: o.reduceOnly,
    ...(o.platformFeeBps === undefined ? {} : { platformFeeBps: formatAmount(o.platformFeeBps) }),
  })),
  ...(s.ordersWhole === undefined ? {} : { ordersWhole: s.ordersWhole }),
  gaps: [...s.gaps],
});

const outcomeOf = (o: ReplayFutureOutcome) => ({
  label: o.label,
  refused: o.refused,
  startEquity: formatAmount(o.startEquity),
  endEquity: formatAmount(o.endEquity),
  change: formatAmount(o.change),
  breakdown: {
    pricePnl: formatAmount(o.breakdown.pricePnl),
    liquidationPnl: formatAmount(o.breakdown.liquidationPnl),
    feesTotal: formatAmount(o.breakdown.feesTotal),
    fundingTotal: formatAmount(o.breakdown.fundingTotal),
  },
  endPositions: o.endPositions.map(positionOf),
  events: o.events.map(eventOf),
  frames: o.frames.map(frameOf),
});

const runResultOf = (r: ReplayRunResult) => ({
  scenarioId: r.scenarioId,
  startMs: r.startMs,
  endMs: r.endMs,
  startEquity: formatAmount(r.startEquity),
  revealedCandles: r.revealedCandles.map(seriesOf),
  stepMarks: r.stepMarks.map((s) => ({
    atMs: s.atMs,
    marks: s.marks.map((m) => ({ symbol: m.symbol, markPrice: formatAmount(m.markPrice) })),
  })),
  baseline: outcomeOf(r.baseline),
  changed: outcomeOf(r.changed),
  difference: formatAmount(r.difference),
  differenceCents: formatAmount(r.differenceCents),
  priceByMarket: r.priceByMarket?.map(({ symbol, pricePnlA, pricePnlB }) => ({
    symbol,
    pricePnlA: formatAmount(pricePnlA),
    pricePnlB: formatAmount(pricePnlB),
  })),
  ...(r.traderChangeBeforeFunding === undefined ? {} : { traderChangeBeforeFunding: formatAmount(r.traderChangeBeforeFunding) }),
  receipt: r.receipt.map((l) => ({
    key: l.key,
    label: l.label,
    detail: l.detail,
    amount: formatAmount(l.amount),
    cents: formatAmount(l.cents),
  })),
  identical: r.identical,
  actualEvents: r.actualEvents.map(eventOf),
  gaps: [...r.gaps],
});

const addressResultOf = (r: ReplayAddressResult) =>
  r.ok ? { ok: true as const, scenario: scenarioOf(r.scenario) } : { ok: false as const, failure: r.failure, words: r.words };

const lookupOf = (l: ReplayLookupState) => ({
  id: l.id,
  state: l.state,
  ahead: l.ahead,
  phase: l.phase,
  outcome: l.outcome ? addressResultOf(l.outcome) : null,
});

type WireDecision = z.infer<typeof replayDecisionSchema>;

function parseDecision(raw: WireDecision | undefined): ReplayDecision {
  if (!raw) return null;
  switch (raw.kind) {
    case 'protect':
      return {
        kind: 'protect',
        symbol: raw.symbol,
        stopAction: raw.stopAction,
        stopPrice: parseMaybe(raw.stopPrice),
        targetAction: raw.targetAction,
        targetPrice: parseMaybe(raw.targetPrice),
      };
    case 'close':
      return {
        kind: 'close',
        symbol: raw.symbol,
        share: parseAmount(raw.share),
        orderType: raw.orderType,
        price: parseMaybe(raw.price),
        ...(raw.stopAction !== undefined ? { stopAction: raw.stopAction } : {}),
        ...(raw.stopPrice !== undefined ? { stopPrice: parseMaybe(raw.stopPrice) } : {}),
        ...(raw.targetAction !== undefined ? { targetAction: raw.targetAction } : {}),
        ...(raw.targetPrice !== undefined ? { targetPrice: parseMaybe(raw.targetPrice) } : {}),
      };
    case 'open':
      return {
        kind: 'open',
        symbol: raw.symbol,
        side: raw.side,
        size: parseAmount(raw.size),
        orderType: raw.orderType,
        price: parseMaybe(raw.price),
        leverage: raw.leverage,
        stopPrice: parseMaybe(raw.stopPrice),
        targetPrice: parseMaybe(raw.targetPrice),
        reduceOnly: raw.reduceOnly,
      };
    case 'flip':
      return { kind: 'flip', symbol: raw.symbol };
    case 'close_all':
      return { kind: 'close_all' };
    case 'leverage':
      return { kind: 'leverage', symbol: raw.symbol, leverage: raw.leverage, marginMode: raw.marginMode };
    case 'margin':
      return { kind: 'margin', symbol: raw.symbol, direction: raw.direction, amount: parseAmount(raw.amount) };
    case 'cancel':
      return { kind: 'cancel', orderIds: raw.orderIds, symbol: raw.symbol };
  }
}

const unavailable = (venue: ConnectedUserVenue | null): never => {
  const message = venue ? `${venue.venue.displayName} does not offer ten-minute replay` : 'no exchange is connected';
  throw new ReplayError(message, 'trade.replay_unavailable');
};

const connected = async (door: ReplayDoor | null | undefined): Promise<ConnectedUserVenue> => (door ?? unavailable(null)).venue();
const scopeOf = (visitor: string): string => `visitor:${visitor}`;
const ownScopeOf = (userId: string, visitor: string): string => `own:${userId}:${visitor}`;

const TOO_OFTEN_REPLY = {
  ok: false as const,
  failure: 'too_often' as const,
  words: 'Too many lookups from this network. Wait a minute and try again.',
};

/**
 * Isolated ten-minute twin-future replay over the practice exchange's in-memory engine.
 * Every scenario derived from a pasted public address is scoped strictly to the caller's unguessable visitor token and never logged or written to disk.
 */
export function replayRouter(
  door: ReplayDoor | null | undefined,
  lookers: Lookers = new Lookers(),
  lent: Lookers = new Lookers(Date.now, LENT_LOOKS),
) {
  const guards = { refusalOf };
  const ownGuards = { refusalOf, checks: venueChecks };
  const tradeJobs = new Set<string>();
  const rememberTradeJob = (id: string) => {
    if (!id) return;
    tradeJobs.add(id);
    for (const oldest of tradeJobs) {
      if (tradeJobs.size <= 500) break;
      tradeJobs.delete(oldest);
    }
  };
  return router({
    scenarios: mountRecord(
      REPLAY_SCENARIOS,
      async () => {
        const venue = await connected(door);
        const list = (await venue.replayScenarios?.()) ?? unavailable(venue);
        return { scenarios: list.value.map(summaryOf) };
      },
      guards,
    ),
    scenario: mountRecord(
      REPLAY_SCENARIO,
      async ({ input, ctx }) => {
        const venue = await connected(door);
        if (!venue.replayScenario) return unavailable(venue);
        const own = ctx.principal?.userId
          ? await venue.replayScenario(ownScopeOf(ctx.principal.userId, input.visitor), input.scenarioId)
          : null;
        const found = own?.value ? own : await venue.replayScenario(scopeOf(input.visitor), input.scenarioId);
        if (!found.value) throw new ReplayError('that ten-minute replay is no longer available', 'trade.replay_not_found');
        return { scenario: scenarioOf(found.value) };
      },
      guards,
    ),
    fromAddress: mountRecord(
      REPLAY_FROM_ADDRESS,
      async ({ input, ctx }) => {
        const venue = await connected(door);
        if (!('book' in input ? lent : lookers).may(ctx.callerIp)) return TOO_OFTEN_REPLY;
        const from = 'book' in input ? { book: input.book } : { address: input.address };
        const res = (await venue.replayFromAddress?.(scopeOf(input.visitor), from)) ?? unavailable(venue);
        return addressResultOf(res.value);
      },
      guards,
    ),
    lookup: mountRecord(
      REPLAY_LOOKUP,
      async ({ input, ctx }) => {
        const venue = await connected(door);
        if (input.address !== undefined && input.book !== undefined) {
          throw new ReplayError('pass either address or book, not both', 'trade.replay_request_invalid');
        }
        const scope = scopeOf(input.visitor);
        if (input.cancel === true) {
          const res = (await venue.replayLookup?.(scope, { kind: 'cancel' })) ?? unavailable(venue);
          return { lookup: res.value ? lookupOf(res.value) : null };
        }
        if (input.address !== undefined || input.book !== undefined) {
          if (!(input.book === undefined ? lookers : lent).may(ctx.callerIp)) {
            return { lookup: { id: '', state: 'failed' as const, ahead: 0, phase: '', outcome: TOO_OFTEN_REPLY } };
          }
          const from = input.book !== undefined ? { book: input.book } : { address: input.address ?? '' };
          const res = (await venue.replayLookup?.(scope, { kind: 'start', from })) ?? unavailable(venue);
          return { lookup: res.value ? lookupOf(res.value) : null };
        }
        const res = (await venue.replayLookup?.(scope, { kind: 'poll' })) ?? unavailable(venue);
        return { lookup: res.value ? lookupOf(res.value) : null };
      },
      guards,
    ),
    own: mountRecord(
      REPLAY_OWN,
      async ({ input, ctx }) => {
        const venue = await connected(door);
        if (input.start === true && input.cancel === true) {
          throw new ReplayError('pass either start or cancel, not both', 'trade.replay_request_invalid');
        }
        if (input.trade !== undefined && input.start !== true) {
          throw new ReplayError('trade can only be passed when start is true', 'trade.replay_request_invalid');
        }
        const own = door ?? unavailable(venue);
        const account = await own.account(input.owner);
        const fees = input.start === true && input.cancel !== true ? await own.perpetualFees(ctx.principal, input.owner) : null;
        const scope = ownScopeOf(ctx.principal.userId, input.visitor);
        const req =
          input.cancel === true
            ? ({ kind: 'cancel' } as const)
            : input.start === true
              ? ({ kind: 'start', ...(input.trade ? { trade: input.trade } : {}), ...(fees ? { fees } : {}) } as const)
              : ({ kind: 'poll' } as const);
        const res = (await venue.replayOwnAccount?.(scope, account, req)) ?? unavailable(venue);
        const lookup = res.value;
        const expectingTrade = input.trade !== undefined || (lookup !== null && tradeJobs.has(lookup.id));
        if (lookup !== null) {
          if (input.trade !== undefined && (lookup.state === 'waiting' || lookup.state === 'reading')) {
            rememberTradeJob(lookup.id);
          } else if (lookup.state !== 'waiting' && lookup.state !== 'reading') {
            tradeJobs.delete(lookup.id);
          }
          // Older calculation service silently ignored `trade` and returned another window: refuse rather than mislead.
          if (expectingTrade && lookup.outcome?.ok === true && lookup.outcome.scenario.tradeScoped !== true) {
            throw new ReplayError('Single-trade replay is waiting for an updated calculation service.', 'trade.replay_unavailable');
          }
        }
        return { lookup: lookup ? lookupOf(lookup) : null };
      },
      ownGuards,
    ),
    run: mountRecord(
      REPLAY_RUN,
      async ({ input, ctx }) => {
        const venue = await connected(door);
        if (!venue.replayRun) return unavailable(venue);
        const decisionB = parseDecision(input.decisionB);
        const decisionA = parseDecision(input.decisionA);
        const req = { scenarioId: input.scenarioId, decisionB, decisionA };
        const own = ctx.principal?.userId ? await venue.replayRun(ownScopeOf(ctx.principal.userId, input.visitor), req) : null;
        const res = own?.value ? own : await venue.replayRun(scopeOf(input.visitor), req);
        if (!res.value) throw new ReplayError('that ten-minute replay is no longer available', 'trade.replay_not_found');
        return runResultOf(res.value);
      },
      guards,
    ),
  });
}
