import { add, compare, div, formatAmount, mul, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { Principal } from '@intafaced/auth';
import type { OwnAgentResult } from '@intafaced/contracts/trade-own-agents-procedures';
import {
  fillResultOf,
  isTestVenue,
  venueClientOrderId,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueFill,
} from '@intafaced/venue-contracts';
import { startOfUtcDay } from './daily-loss.js';
import type { AllowanceRecord, AllowanceStore, DrawRecord } from './own-agent-allowance-store.js';
import type { AgentEvent, AgentEventStore, PlanStore } from './own-agent-plan-store.js';
import { planView } from './own-agent-plans.js';
import { ownAgentOrderKey } from './own-agent-trading.js';

const WEEK_MS = 7 * 86_400_000;
const RECENT = 12;

export interface FillResult {
  readonly fill: UserVenueFill;
  readonly made: Amount | null;
}

export function fillResults(fills: readonly UserVenueFill[], asset: string): FillResult[] {
  const held = new Map<string, { size: Amount; cost: Amount }>();
  return [...fills]
    .sort((a, b) => a.filledAt.getTime() - b.filledAt.getTime())
    .map((fill) => {
      if (fill.realisedPnl !== null) return { fill, made: fillResultOf(fill, asset) };
      const fee = fillResultOf(fill, asset);
      if (fee === null) return { fill, made: null };
      const book = held.get(fill.symbol) ?? { size: ZERO, cost: ZERO };
      const value = mul(fill.price, fill.amount, 'half-up');
      if (fill.side === 'buy') {
        const inBase = fill.feeAsset === asset ? ZERO : add(fill.venueFee, fill.builderFee);
        held.set(fill.symbol, {
          size: add(book.size, sub(fill.amount, inBase)),
          cost: add(book.cost, sub(value, mul(inBase, fill.price, 'half-up'))),
        });
        return { fill, made: fee };
      }
      if (compare(fill.amount, book.size) > 0) {
        held.set(fill.symbol, { size: ZERO, cost: ZERO });
        return { fill, made: null };
      }
      const cost = compare(fill.amount, book.size) === 0 ? book.cost : div(mul(book.cost, fill.amount, 'half-up'), book.size, 'half-up');
      held.set(fill.symbol, { size: sub(book.size, fill.amount), cost: sub(book.cost, cost) });
      return { fill, made: add(sub(value, cost), fee) };
    });
}

function madeSince(results: readonly FillResult[], from: Date): string | null {
  let total: Amount = ZERO;
  for (const r of results) {
    if (r.fill.filledAt < from) continue;
    if (r.made === null) return null;
    total = add(total, r.made);
  }
  return formatAmount(total);
}

export interface OwnAgentResultsDeps {
  readonly venue: () => Promise<UserVenue>;
  readonly allowances: AllowanceStore;
  readonly plans: PlanStore;
  readonly events: AgentEventStore;
  readonly now: () => Date;
}

export async function ownAgentResults(
  deps: OwnAgentResultsDeps,
  principal: Principal,
  agentIds: readonly string[],
): Promise<{ asOf: string; dayStart: string; test: boolean; agents: OwnAgentResult[] }> {
  const venue = await deps.venue();
  const now = deps.now();
  const agents = await Promise.all(
    [...new Set(agentIds)].map((agentId) => oneAgent(deps, venue, { userId: principal.userId, agentId, now })),
  );
  return { asOf: now.toISOString(), dayStart: startOfUtcDay(now).toISOString(), test: isTestVenue(venue.venue), agents };
}

async function oneAgent(
  deps: OwnAgentResultsDeps,
  venue: UserVenue,
  { userId, agentId, now }: { userId: string; agentId: string; now: Date },
): Promise<OwnAgentResult> {
  const day = startOfUtcDay(now);
  const week = new Date(now.getTime() - WEEK_MS);
  const [allowances, plan, events] = await Promise.all([
    deps.allowances.listForAgent(userId, agentId),
    deps.plans.find(userId, agentId),
    deps.events.since(userId, agentId, week),
  ]);
  const drawn = await Promise.all(allowances.map(async (a) => ({ a, draws: await deps.allowances.draws(userId, a.allowanceId) })));
  const asset = allowances[0]?.asset ?? null;
  const orders = drawn.flatMap(({ a, draws }) =>
    draws
      .filter((d) => d.state === 'admitted')
      .map((d) => ({ a, d, cloid: venueClientOrderId(venue.venue.id, ownAgentOrderKey(agentId, d.orderId)).toLowerCase() })),
  );
  const results = await fillsOf(venue, orders, now);
  const resting = await restingOf(
    venue,
    orders.filter((o) => o.d.type === 'limit' && !results.some((r) => cloidOf(r.fill) === o.cloid)),
  );
  const figures = (from: Date) => ({
    made: asset === null ? '0' : madeSince(results, from),
    orders: orders.filter((o) => o.d.createdAt >= from).length + events.filter((e) => e.kind === 'stop_set' && e.at >= from).length,
    refused: events.filter((e) => e.kind === 'refused' && e.at >= from).length,
  });
  const recent = [
    ...orders
      .filter((o) => o.d.createdAt >= week)
      .map((o) =>
        orderEvent(
          o.d,
          results.filter((r) => cloidOf(r.fill) === o.cloid),
          resting.has(o.cloid),
        ),
      ),
    ...events.map(eventView),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return {
    agentId,
    asset,
    today: figures(day),
    week: figures(week),
    markets: marketsOf(
      plan?.rules ?? null,
      asset,
      orders.map((o) => o.d.symbol),
    ),
    plan: plan ? planView(plan) : null,
    recent: recent.slice(0, RECENT),
  };
}

const cloidOf = (fill: UserVenueFill) => fill.venueClientOrderId?.toLowerCase() ?? null;

type AgentOrder = { readonly a: AllowanceRecord; readonly d: DrawRecord; readonly cloid: string };

interface AgentAccount {
  readonly account: UserVenueAccount;
  readonly asset: string;
  readonly since: Date;
}

function accountsOf(orders: readonly AgentOrder[]): AgentAccount[] {
  const out = new Map<string, AgentAccount>();
  for (const { a, d } of orders) {
    const seen = out.get(a.subAccount);
    if (!seen || d.createdAt < seen.since)
      out.set(a.subAccount, {
        account: { venueId: a.venueId, owner: a.owner, subAccount: a.subAccount },
        asset: seen?.asset ?? a.asset,
        since: d.createdAt,
      });
  }
  return [...out.values()];
}

async function fillsOf(venue: UserVenue, orders: readonly AgentOrder[], now: Date): Promise<FillResult[]> {
  const mine = new Set(orders.map((o) => o.cloid));
  const read = await Promise.all(
    accountsOf(orders).map(async ({ account, asset, since }) => {
      const fills = (await venue.fills(account, since <= now ? since : now)).value;
      return fillResults(
        fills.filter((f) => mine.has(cloidOf(f) ?? '')),
        asset,
      );
    }),
  );
  return read.flat();
}

async function restingOf(venue: UserVenue, orders: readonly AgentOrder[]): Promise<ReadonlySet<string>> {
  const open = await Promise.all(accountsOf(orders).map(async ({ account }) => (await venue.openOrders(account)).value));
  return new Set(open.flat().map((o) => o.venueClientOrderId?.toLowerCase() ?? ''));
}

function marketsOf(rules: OwnAgentResultRules, asset: string | null, traded: readonly string[]): string[] {
  const planned =
    rules === null || rules.kind === 'stop' || asset === null
      ? []
      : rules.kind === 'rebalance'
        ? rules.targets.map((t) => `${t.asset}-${asset}`)
        : [`${rules.base}-${asset}`];
  return [...new Set([...planned, ...(planned.length > 0 ? [] : traded)])];
}
type OwnAgentResultRules = NonNullable<OwnAgentResult['plan']>['rules'] | null;

function orderEvent(d: DrawRecord, results: readonly FillResult[], resting: boolean): OwnAgentResult['recent'][number] {
  const size = results.reduce((s, r) => add(s, r.fill.amount), ZERO);
  const filled = compare(size, ZERO) > 0;
  const value = results.reduce((s, r) => add(s, mul(r.fill.price, r.fill.amount, 'half-up')), ZERO);
  const sold = filled && d.side === 'sell' && results.every((r) => r.made !== null);
  return {
    id: d.orderId,
    at: (results.at(-1)?.fill.filledAt ?? d.createdAt).toISOString(),
    kind: 'order',
    side: d.side,
    symbol: d.symbol,
    size: formatAmount(filled ? size : d.size),
    price: formatAmount(filled ? div(value, size, 'half-up') : d.price),
    state: filled ? 'filled' : resting ? 'resting' : 'unfilled',
    made: sold ? formatAmount(results.reduce((s, r) => add(s, r.made ?? ZERO), ZERO)) : null,
    code: null,
    asked: null,
    left: null,
  };
}

function eventView(e: AgentEvent): OwnAgentResult['recent'][number] {
  const side = e.detail.side;
  return {
    id: e.key,
    at: e.at.toISOString(),
    kind: e.kind,
    side: side === 'buy' || side === 'sell' ? side : null,
    symbol: e.detail.symbol ?? null,
    size: e.detail.size ?? null,
    price: e.detail.price ?? null,
    state: null,
    made: null,
    code: e.detail.code ?? null,
    asked: e.detail.asked ?? null,
    left: e.detail.left ?? null,
  };
}
