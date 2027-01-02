import { logLine } from '@intafaced/feature-kit';
import { createHash } from 'node:crypto';
import { add, compare, div, formatAmount, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { Principal } from '@intafaced/auth';
import type { OwnAgentPlanView, OwnAgentRules } from '@intafaced/contracts/trade-own-agents-procedures';
import { VenueRefusalError, type UserVenue, type UserVenuePosition } from '@intafaced/venue-contracts';
import { botOrdersHalted, NO_PAUSES, type PauseSnapshot } from '../controls/platform-pauses.js';
import { floorTo } from './floor-to.js';
import { AgentAccountError, assertPerson } from './agent-account.js';
import { AgentVenueRefusal } from './agent-orders.js';
import type { AgentEventStore, PendingOrder, PlanPatch, PlanRecord, PlanState, PlanStore } from './own-agent-plan-store.js';
import type { OwnAgentRebalance } from './own-agent-rebalance.js';
import { OwnAgentTradingError, type OwnAgentTrading } from './own-agent-trading.js';
import { admitEngineOrder, ProtectionError, type EngineGates, type VenueProtections } from './protections.js';
import type { Decision, Switch } from './by-itself.js';
import { UserVenueDoorError, type UserVenueDoor } from './user-venue-door.js';

const EVERY_MS = { hourly: 3_600_000, daily: 86_400_000, weekly: 7 * 86_400_000 } as const;
const AGAIN_MS = 60_000;
const REFUSED_MS = 5 * 60_000;
const HUNDRED = parseAmount('100');
const DECIMAL_RE = /^[0-9]+(\.[0-9]+)?$/;
const ASSET_RE = /^[A-Z0-9]{2,16}$/;
const ADDRESS_RE = /^0x[0-9a-f]{40}$/;
const FRESH: PlanState = { n: 0, pending: null };

type Rules<K extends OwnAgentRules['kind']> = Extract<OwnAgentRules, { kind: K }>;
type Room = Awaited<ReturnType<OwnAgentTrading['rebalanceRoom']>>;

export interface OwnAgentPlansDeps {
  readonly store: PlanStore;
  readonly events: AgentEventStore;
  readonly trading: OwnAgentTrading;
  readonly door: Pick<UserVenueDoor, 'byItself'>;
  readonly rebalance: OwnAgentRebalance;
  readonly protections: Pick<VenueProtections, 'agent' | 'create'> | null;
  readonly venue: () => Promise<UserVenue>;
  readonly gates: EngineGates;
  readonly platformPauses?: () => Promise<PauseSnapshot>;
  readonly now: () => Date;
}

function fail(code: string, message: string, status: number): never {
  throw new OwnAgentTradingError(code, message, status);
}

function badField(field: string, message: string): never {
  throw new OwnAgentTradingError('agents.plan_field_invalid', message, 400, { field });
}

function amountOf(text: string, field: string): Amount {
  const v = text.trim();
  if (!DECIMAL_RE.test(v)) badField(field, `${field} must be a decimal number`);
  const amount = parseAmount(v);
  if (compare(amount, ZERO) <= 0) badField(field, `${field} must be above zero`);
  return amount;
}

function assetOf(text: string, field: string): string {
  const v = text.trim().toUpperCase();
  return ASSET_RE.test(v) ? v : badField(field, `${field} must be a coin's symbol`);
}

function checkedRules(rules: OwnAgentRules): OwnAgentRules {
  switch (rules.kind) {
    case 'grid': {
      const [lower, upper, perGrid] = [amountOf(rules.lower, 'lower'), amountOf(rules.upper, 'upper'), amountOf(rules.perGrid, 'perGrid')];
      if (compare(lower, upper) >= 0) badField('upper', 'the upper price must be above the lower one');
      return {
        ...rules,
        base: assetOf(rules.base, 'base'),
        lower: formatAmount(lower),
        upper: formatAmount(upper),
        perGrid: formatAmount(perGrid),
      };
    }
    case 'dca':
      return { ...rules, base: assetOf(rules.base, 'base'), amount: formatAmount(amountOf(rules.amount, 'amount')) };
    case 'rebalance': {
      const targets = rules.targets.map((t) => ({ asset: assetOf(t.asset, 'targets'), percent: amountOf(t.percent, 'targets') }));
      if (new Set(targets.map((t) => t.asset)).size !== targets.length) badField('targets', 'a coin is named twice');
      if (
        compare(
          targets.reduce((s, t) => add(s, t.percent), ZERO),
          HUNDRED,
        ) > 0
      )
        badField('targets', 'the shares add up to more than 100');
      return { ...rules, targets: targets.map((t) => ({ asset: t.asset, percent: formatAmount(t.percent) })) };
    }
    case 'stop': {
      const owner = rules.owner.trim().toLowerCase();
      if (!ADDRESS_RE.test(owner)) badField('owner', 'connect the wallet whose positions it guards');
      const pct = amountOf(rules.distancePct, 'distancePct');
      if (compare(pct, HUNDRED) >= 0) badField('distancePct', 'the distance must be below 100 percent');
      return { ...rules, owner, distancePct: formatAmount(pct) };
    }
  }
}

const iso = (d: Date | null) => d?.toISOString() ?? null;

export const planView = (p: PlanRecord): OwnAgentPlanView => ({
  agentId: p.agentId,
  planId: p.planId,
  rules: p.rules,
  status: p.status,
  lastCode: p.lastCode,
  nextAt: iso(p.nextAt),
  startedAt: iso(p.startedAt),
  stoppedAt: iso(p.stoppedAt),
});

export function planOrderId(plan: Pick<PlanRecord, 'userId' | 'agentId' | 'planId' | 'createdAt'>, part: string): string {
  const h = createHash('sha256')
    .update(`own-agent-plan:${plan.userId}:${plan.agentId}:${plan.planId}:${plan.createdAt.getTime()}:${part}`)
    .digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${((parseInt(h.slice(16, 17), 16) & 0x3) | 0x8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function gridSteps(rules: Rules<'grid'>, tick: Amount): { buyAt: Amount; sellAt: Amount }[] {
  const [lower, upper] = [parseAmount(rules.lower), parseAmount(rules.upper)];
  const line = (i: number) => floorTo(lower + ((upper - lower) * BigInt(i)) / BigInt(rules.grids), tick);
  const steps = Array.from({ length: rules.grids }, (_, i) => ({ buyAt: line(i), sellAt: line(i + 1) }));
  if (steps.some((step) => compare(step.buyAt, ZERO) <= 0 || compare(step.sellAt, step.buyAt) <= 0))
    badField('grids', 'the grid lines are closer together than the market can price');
  return steps;
}

function refusalCode(error: unknown): string | null {
  if (error instanceof AgentVenueRefusal || error instanceof VenueRefusalError) return `trade.venue.${error.refusal.code}`;
  if (error instanceof AgentAccountError || error instanceof UserVenueDoorError || error instanceof ProtectionError) return error.code;
  return null;
}

const cameBackEmpty = (error: unknown) =>
  (error instanceof AgentAccountError && error.status >= 500) ||
  (error instanceof VenueRefusalError && error.refusal.code === 'venue_down') ||
  (error instanceof UserVenueDoorError && error.status >= 500);

interface Pass {
  readonly plan: PlanRecord;
  readonly actor: Principal;
}

interface OrderPass extends Pass {
  readonly pending: PendingOrder;
}

interface Refused {
  readonly code: string;
  readonly part: string;
  readonly error: unknown;
  readonly detail?: Readonly<Record<string, string>>;
}

const EMPTY_CELL = { held: null, armed: false };

const switchOf = ({ agentId }: Pick<PlanRecord, 'agentId'>): Switch => ({ sender: 'agent_plan', id: agentId });

export class OwnAgentPlans {
  constructor(private readonly deps: OwnAgentPlansDeps) {}

  async save(
    principal: Principal,
    input: { agentId: string; planId: string; rules: OwnAgentRules },
    region: string,
  ): Promise<OwnAgentPlanView> {
    assertPerson(principal);
    const rules = checkedRules(input.rules);
    const last = await this.deps.store.find(principal.userId, input.agentId);
    if (last?.planId === input.planId && JSON.stringify(last.rules) === JSON.stringify(rules)) return planView(last);
    const stored = await this.deps.store.put({
      userId: principal.userId,
      agentId: input.agentId,
      planId: input.planId,
      rules,
      region,
      status: 'ready',
      state: FRESH,
      rev: 0,
      nextAt: null,
      lastCode: null,
      createdAt: this.deps.now(),
      startedAt: null,
      stoppedAt: null,
    });
    return planView(stored ?? fail('agents.plan_running', 'stop this agent before you change its rules', 409));
  }

  private async own(principal: Principal, agentId: string): Promise<PlanRecord> {
    assertPerson(principal);
    return (await this.deps.store.find(principal.userId, agentId)) ?? fail('agents.plan_unset', 'this agent has no trading rules yet', 404);
  }

  async start(principal: Principal, agentId: string, region: string): Promise<OwnAgentPlanView> {
    const plan = await this.own(principal, agentId);
    if (plan.status === 'running') return planView(plan);
    const admitted = await admitEngineOrder(this.deps.gates, { userId: principal.userId, region });
    if ('refusal' in admitted) fail('agents.plan_not_permitted', admitted.refusal, 403);
    const state = await this.readied(principal, plan);
    const at = this.deps.now();
    const started = await this.deps.store.swap(plan, {
      status: 'running',
      state,
      region,
      nextAt: at,
      lastCode: null,
      startedAt: at,
      stoppedAt: null,
    });
    if (!started) return planView(await this.own(principal, agentId));
    await this.note(started, 'started', String(started.rev));
    return planView(started);
  }

  async stop(principal: Principal, agentId: string): Promise<OwnAgentPlanView> {
    for (let tries = 0; tries < 5; tries += 1) {
      const plan = await this.own(principal, agentId);
      if (plan.status !== 'running') {
        // An earlier press may have ended before this was written.
        await this.deps.door.byItself.off(plan.userId, switchOf(plan));
        return planView(plan);
      }
      const stopped = await this.deps.store.swap(plan, { status: 'stopped', nextAt: null, stoppedAt: this.deps.now() });
      if (!stopped) continue;
      await this.deps.door.byItself.off(plan.userId, switchOf(plan));
      await this.note(stopped, 'stopped', String(stopped.rev));
      return planView(stopped);
    }
    throw new Error(`the plan of agent ${agentId} kept moving, so it was not stopped`);
  }

  /** What of theirs may still open something. A plan that only guards a position is a way out and no part of it. */
  async acting(userId: string): Promise<readonly { readonly id: string; readonly isOnItsWay: boolean }[]> {
    const plans = (await this.deps.store.allFor(userId)).filter(({ rules }) => rules.kind !== 'stop');
    const all = await Promise.all(
      plans.map(async (plan) => {
        if (plan.status === 'running') return { id: plan.agentId, isOnItsWay: false };
        return (await this.isOnItsWay(plan)) ? { id: plan.agentId, isOnItsWay: true } : null;
      }),
    );
    return all.filter((one) => one !== null);
  }

  private async isOnItsWay(plan: PlanRecord): Promise<boolean> {
    if (plan.status !== 'stopped') return false;
    const orders =
      plan.rules.kind === 'rebalance'
        ? await this.deps.rebalance.approvedOrders(plan.userId, planOrderId(plan, `proposal:${plan.state.n}`))
        : plan.state.pending
          ? [planOrderId(plan, String(plan.state.n))]
          : [];
    const may = await Promise.all(orders.map((orderId) => this.deps.trading.mayStillLand(plan.userId, plan.agentId, orderId)));
    return may.includes(true);
  }

  /** One more order of this plan. Null: it runs no more, and nothing of it is sent. */
  private decide(plan: PlanRecord): Promise<Decision | null> {
    const { userId, agentId, planId, createdAt } = plan;
    return this.deps.door.byItself.decide(userId, switchOf(plan), async () => {
      const now = await this.deps.store.find(userId, agentId);
      return now?.status === 'running' && now.planId === planId && now.createdAt.getTime() === createdAt.getTime();
    });
  }

  private async note(plan: PlanRecord, kind: 'started' | 'stopped', part: string) {
    await this.deps.events.add({
      userId: plan.userId,
      agentId: plan.agentId,
      key: `${kind}:${plan.planId}:${part}`,
      kind,
      detail: {},
      at: this.deps.now(),
    });
  }

  private async readied(principal: Principal, plan: PlanRecord): Promise<PlanState> {
    const { rules } = plan;
    if (rules.kind === 'stop') {
      await this.deps.trading.assertPolicy(principal.userId, plan.agentId, null);
      if (!(await this.deps.protections?.agent(principal, rules.owner))?.approved)
        fail('trade.protection_agent_unapproved', 'a stop runs under your agent permission: approve it in your wallet first', 409);
      const covered =
        plan.state.covered ?? Object.fromEntries((await this.positions(rules.owner)).map((p) => [heldKey(p), formatAmount(p.size)]));
      return { ...plan.state, covered };
    }
    const room = await this.deps.trading.rebalanceRoom(principal, plan.agentId);
    if (rules.kind === 'rebalance') {
      for (const t of rules.targets)
        await this.deps.trading.quote(room.venue, room.allowance, { side: 'buy', base: t.asset, size: parseAmount('1') });
      return plan.state;
    }
    if (rules.kind === 'dca') {
      await this.sized(room, rules.base, parseAmount(rules.amount));
      return plan.state;
    }
    const market = await this.deps.trading.quote(room.venue, room.allowance, { side: 'buy', base: rules.base, size: parseAmount('1') });
    const steps = gridSteps(rules, market.tickSize);
    const top = floorTo(parseAmount(rules.upper), market.tickSize);
    if (compare(floorTo(div(parseAmount(rules.perGrid), top, 'floor'), market.lotSize), ZERO) <= 0)
      fail('agents.plan_order_too_small', `${rules.perGrid} ${room.allowance.asset} a grid is below the smallest ${rules.base} order`, 400);
    return plan.state.cells ? plan.state : { ...plan.state, cells: steps.map(() => EMPTY_CELL) };
  }

  private async sized(room: Room, base: string, amount: Amount): Promise<Amount> {
    const q = await this.deps.trading.quote(room.venue, room.allowance, { side: 'buy', base, size: parseAmount('1') });
    const size = floorTo(div(amount, q.price, 'floor'), q.lotSize);
    if (compare(size, ZERO) <= 0)
      fail('agents.plan_order_too_small', `${formatAmount(amount)} ${room.allowance.asset} is below the smallest ${base} order`, 400);
    return size;
  }

  private async positions(owner: string): Promise<readonly UserVenuePosition[]> {
    const venue = await this.deps.venue();
    const read = await venue.positions({ venueId: venue.venue.id, owner, subAccount: null });
    return read.value.filter((p) => compare(p.size, ZERO) > 0);
  }

  async tick(): Promise<void> {
    for (let plan of await this.deps.store.due(this.deps.now())) {
      try {
        const order = await this.step(plan);
        if (order) {
          plan = order.plan;
          await this.settle(order);
        }
      } catch (error) {
        const code = refusalCode(error);
        if (code === null)
          process.stderr.write(
            logLine({
              level: 'warn',
              msg: 'trade.own_agent_plan.step_failed',
              plan: plan.planId,
              message: error instanceof Error ? error.message : String(error),
            }),
          );
        // Only retry the revision we worked on. Another worker may already have set the next date.
        await this.wait(
          plan,
          { lastCode: code ?? plan.lastCode },
          cameBackEmpty(error) || code === null || code.startsWith('agents.agent.') ? AGAIN_MS : REFUSED_MS,
        );
      }
    }
  }

  private wait(plan: PlanRecord, patch: PlanPatch, ms: number) {
    return this.deps.store.swap(plan, { ...patch, nextAt: new Date(this.deps.now().getTime() + ms) });
  }

  private async step(plan: PlanRecord): Promise<OrderPass | void> {
    const admitted = await admitEngineOrder(this.deps.gates, plan);
    if ('refusal' in admitted) {
      await this.wait(plan, { lastCode: 'agents.plan_not_permitted' }, REFUSED_MS);
      return;
    }
    const pauses = (await this.deps.platformPauses?.()) ?? NO_PAUSES;
    const { actor } = admitted;
    const { rules } = plan;
    if (rules.kind === 'stop') return this.guard({ plan, actor }, rules, pauses);
    const room = await this.deps.trading.rebalanceRoom(actor, plan.agentId);
    const bases = rules.kind === 'rebalance' ? rules.targets.map((t) => t.asset) : [rules.base];
    if (bases.some((b) => botOrdersHalted(pauses, `${b}-${room.allowance.asset}`))) {
      await this.wait(plan, { lastCode: 'trade.bots_paused_by_platform' }, AGAIN_MS);
      return;
    }
    if (rules.kind === 'rebalance') return this.rebalance(plan, rules, actor);
    const { pending } = plan.state;
    if (pending) return { plan, actor, pending };
    if (rules.kind === 'dca') {
      const size = await this.sized(room, rules.base, parseAmount(rules.amount));
      return this.claim({ plan, actor }, plan.state, { side: 'buy', base: rules.base, size: formatAmount(size), cell: null });
    }
    return this.grid({ plan, actor }, rules, room);
  }

  private async claim({ plan, actor }: Pass, state: PlanState, pending: PendingOrder): Promise<OrderPass | void> {
    const named = await this.deps.store.swap(plan, { state: { ...state, pending } });
    if (named) return { plan: named, actor, pending };
  }

  private async settle({ plan, actor, pending }: OrderPass): Promise<void> {
    const orderId = planOrderId(plan, String(plan.state.n));
    let filled = ZERO;
    let code: string | null = null;
    const decision = await this.decide(plan);
    if (!decision) return;
    try {
      const { side, base, size } = pending;
      const sent = await this.deps.trading.place(actor, plan.agentId, { orderId, side, base, size, type: 'market' }, decision);
      if (sent.state !== 'accepted' || !sent.order || sent.order.status === 'open' || sent.order.status === 'pending') {
        await this.wait(plan, {}, AGAIN_MS);
        return;
      }
      filled = sent.order.filled;
    } catch (error) {
      code = refusalCode(error);
      if (code === null || cameBackEmpty(error)) throw error;
      if (!(await this.deps.trading.drew(plan.userId, orderId))) {
        await this.after(plan, { ...plan.state, pending: null }, code);
        return;
      }
      if ((await this.deps.trading.release(actor, plan.agentId, orderId)) === 'kept') throw error;
    }
    await this.after(plan, settled(plan.state, pending, filled), code);
  }

  private async after(plan: PlanRecord, state: PlanState, lastCode: string | null): Promise<void> {
    const now = this.deps.now();
    let next = new Date(now.getTime() + (lastCode === null ? 0 : REFUSED_MS));
    if (plan.rules.kind === 'dca' || plan.rules.kind === 'rebalance') {
      const every = EVERY_MS[plan.rules.every];
      const first = (plan.startedAt ?? now).getTime();
      next = new Date(first + (Math.floor((now.getTime() - first) / every) + 1) * every);
    }
    await this.deps.store.swap(plan, { state, lastCode, nextAt: next });
  }

  private async grid(pass: Pass, rules: Rules<'grid'>, room: Room): Promise<OrderPass | void> {
    const { plan } = pass;
    const market = await this.deps.trading.quote(room.venue, room.allowance, { side: 'buy', base: rules.base, size: parseAmount('1') });
    const book = (await room.venue.book(market.symbol, 1)).value;
    const [bid, ask] = [book.bids[0]?.price, book.asks[0]?.price];
    if (bid === undefined || ask === undefined) {
      await this.wait(plan, { lastCode: 'agents.order_price_unknown' }, AGAIN_MS);
      return;
    }
    const was = plan.state.cells ?? [];
    const steps = gridSteps(rules, market.tickSize).map((at, i) => {
      const cell = was[i] ?? EMPTY_CELL;
      return { ...at, i, held: cell.held, armed: cell.armed || compare(ask, at.buyAt) > 0 };
    });
    const stateOf = (): PlanState => ({ ...plan.state, cells: steps.map(({ held, armed }) => ({ held, armed })) });
    const sell = steps.find((step) => step.held !== null && compare(bid, step.sellAt) >= 0);
    if (sell) {
      const free = (await room.venue.balances(room.account)).value.find((b) => b.asset === rules.base)?.free ?? ZERO;
      const held = parseAmount(sell.held ?? '0');
      const size = floorTo(compare(held, free) > 0 ? free : held, market.lotSize);
      if (compare(size, ZERO) > 0)
        return this.claim(pass, stateOf(), { side: 'sell', base: rules.base, size: formatAmount(size), cell: sell.i });
      Object.assign(sell, EMPTY_CELL);
    }
    const buy = steps.find((step) => step.held === null && step.armed && compare(ask, step.buyAt) <= 0);
    if (buy) {
      const size = floorTo(div(parseAmount(rules.perGrid), buy.buyAt, 'floor'), market.lotSize);
      return this.claim(pass, stateOf(), { side: 'buy', base: rules.base, size: formatAmount(size), cell: buy.i });
    }
    const state = stateOf();
    const moved = steps.some((step) => step.armed !== was[step.i]?.armed || step.held !== was[step.i]?.held);
    if (moved || plan.lastCode !== null) await this.deps.store.swap(plan, { state, lastCode: null });
  }

  private async rebalance(plan: PlanRecord, rules: Rules<'rebalance'>, actor: Principal): Promise<void> {
    const proposalId = planOrderId(plan, `proposal:${plan.state.n}`);
    let code: string | null = null;
    try {
      await this.deps.rebalance.propose(actor, plan.agentId, { proposalId, targets: rules.targets });
      if (!(await this.decide(plan))) return;
      const { orders } = await this.deps.rebalance.approve(actor, plan.agentId, { proposalId, decide: () => this.decide(plan) });
      if (orders.some((o) => o.state === 'unknown')) {
        await this.wait(plan, {}, AGAIN_MS);
        return;
      }
    } catch (error) {
      code = refusalCode(error);
      if (code === null || cameBackEmpty(error)) throw error;
      if (code === 'agents.rebalance_nothing_to_do') code = null;
      else if (code.startsWith('agents.rebalance_')) await this.refused(plan, { code, part: proposalId, error });
    }
    await this.after(plan, { ...plan.state, n: plan.state.n + 1 }, code);
  }

  private async refused(plan: PlanRecord, { code, part, error, detail }: Refused) {
    const said = error instanceof AgentAccountError ? error.detail : {};
    await this.deps.events.add({
      userId: plan.userId,
      agentId: plan.agentId,
      key: `refused:${part}:${code}`,
      kind: 'refused',
      detail: {
        code,
        ...detail,
        ...(typeof said.needed === 'string' ? { asked: said.needed } : {}),
        ...(typeof said.left === 'string' ? { left: said.left } : {}),
      },
      at: this.deps.now(),
    });
  }

  private async guard({ plan, actor }: Pass, rules: Rules<'stop'>, pauses: PauseSnapshot): Promise<void> {
    await this.deps.trading.assertPolicy(plan.userId, plan.agentId, null);
    if (!this.deps.protections) fail('trade.protection_agent_unapproved', 'no venue is connected, so no stop can be set', 409);
    const open = await this.positions(rules.owner);
    const markets = (await (await this.deps.venue()).markets(null)).value;
    const covered: Record<string, string> = {};
    let code: string | null = null;
    for (const p of open) {
      const key = heldKey(p);
      const had = parseAmount(plan.state.covered?.[key] ?? '0');
      covered[key] = formatAmount(compare(had, p.size) > 0 ? p.size : had);
      const quantity = sub(p.size, had);
      if (compare(quantity, ZERO) <= 0) continue;
      if (botOrdersHalted(pauses, p.symbol)) {
        code = 'trade.bots_paused_by_platform';
        continue;
      }
      const long = p.side === 'long';
      const away = div(mul(p.entryPrice, parseAmount(rules.distancePct), 'half-up'), HUNDRED, 'half-up');
      const tick = markets.find((m) => m.symbol === p.symbol)?.tickSize ?? ZERO;
      const trigger = floorTo(long ? sub(p.entryPrice, away) : add(p.entryPrice, away), tick);
      const part = planOrderId(plan, `stop:${plan.state.n}:${key}:${formatAmount(had)}:${formatAmount(p.size)}`);
      const detail = { symbol: p.symbol, side: long ? 'sell' : 'buy', size: formatAmount(quantity), price: formatAmount(trigger) };
      try {
        await this.deps.trading.assertPolicy(plan.userId, plan.agentId, null);
        await this.deps.protections.create(
          actor,
          {
            owner: rules.owner,
            symbol: p.symbol,
            kind: 'stop_market',
            side: detail.side,
            quantity: detail.size,
            triggerPrice: detail.price,
            triggerSource: 'index',
            clientOrderId: part,
          },
          plan.region,
        );
      } catch (error) {
        const why = refusalCode(error);
        if (why === null || cameBackEmpty(error)) throw error;
        code = why;
        await this.refused(plan, { code: why, part, error, detail });
        continue;
      }
      await this.deps.events.add({
        userId: plan.userId,
        agentId: plan.agentId,
        key: `stop:${part}`,
        kind: 'stop_set',
        detail,
        at: this.deps.now(),
      });
      covered[key] = formatAmount(p.size);
    }
    const before = plan.state.covered ?? {};
    const closed = Object.keys(before).some((key) => covered[key] === undefined);
    const moved = closed || Object.keys(covered).some((key) => covered[key] !== before[key]);
    if (moved || code !== plan.lastCode)
      await this.deps.store.swap(plan, {
        state: { n: plan.state.n + (closed ? 1 : 0), covered },
        lastCode: code,
        ...(code === null ? {} : { nextAt: new Date(this.deps.now().getTime() + AGAIN_MS) }),
      });
  }
}

const heldKey = (p: UserVenuePosition) => `${p.symbol}:${p.side}`;

function settled(state: PlanState, pending: PendingOrder, filled: Amount): PlanState {
  const cells = state.cells?.map((c, i) => {
    if (i !== pending.cell || compare(filled, ZERO) <= 0) return c;
    if (pending.side === 'buy') return { held: formatAmount(filled), armed: false };
    const left = sub(parseAmount(c.held ?? '0'), filled);
    return { held: compare(left, ZERO) > 0 ? formatAmount(left) : null, armed: true };
  });
  return { ...state, n: state.n + 1, pending: null, ...(cells ? { cells } : {}) };
}
