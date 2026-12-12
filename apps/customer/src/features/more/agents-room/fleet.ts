import type { z } from 'zod';
import type { IconName } from '@intafaced/ui/app';
import type { OwnAgent } from '@intafaced/contracts/agents-own';
import { AGENTS_OWN_LIST, AGENTS_OWN_PAUSE, AGENTS_OWN_STATUS } from '@intafaced/contracts/agents-own-procedures';
import { AGENTS_ANALYTICS_SUMMARY } from '@intafaced/contracts/agents-analytics-procedures';
import { OWN_AGENTS_RESULTS, type OwnAgentResult, type OwnAgentRules } from '@intafaced/contracts/trade-own-agents-procedures';
import { allowancesSchema, type allowanceSchema } from '@intafaced/contracts/customer-more-agentallowance';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import type { ApiClient, ApiResult } from '../../../shared/api';
import { formatAmount, parseAmount } from '../../../shared/money';

export type Allowance = z.infer<typeof allowanceSchema>;
type Switch = ProcedureOutput<typeof AGENTS_OWN_STATUS>;
export type FleetAgent = OwnAgent & {
  status: Switch['status'] | null;
  pausedAt: string | null;
  allowance: Allowance | 'none' | 'unread';
  result: OwnAgentResult | 'none' | 'unread';
  allowances: readonly Allowance[];
};
export type Fleet = { agents: FleetAgent[]; refusedCalls: number | null; test: boolean; readAt: string };
export type AgentState = 'running' | 'paused' | 'ready' | 'stopped' | 'disabled' | 'unread';

export const TRADING_TEMPLATES: Readonly<Record<string, { kind: OwnAgentRules['kind']; icon: IconName }>> = {
  'grid-trader': { kind: 'grid', icon: 'grid' },
  'dca-buyer': { kind: 'dca', icon: 'dca' },
  rebalancer: { kind: 'rebalance', icon: 'scale' },
  'stop-guard': { kind: 'stop', icon: 'guard' },
};
export const templateIcon = (template: string): IconName => TRADING_TEMPLATES[template]?.icon ?? 'agent';

export async function readFleet(api: ApiClient, signal: AbortSignal): Promise<ApiResult<Fleet>> {
  const readAt = new Date().toISOString();
  const day = readAt.slice(0, 10);
  const list = await api.call(AGENTS_OWN_LIST, { limit: 50 }, { signal });
  if (!list.ok) return list;
  if (list.data.length === 0) return { ok: true, data: { agents: [], refusedCalls: null, test: false, readAt } };
  const [today, results, ...switches] = await Promise.all([
    api.call(AGENTS_ANALYTICS_SUMMARY, { from: day, to: day }, { signal }),
    api.call(OWN_AGENTS_RESULTS, { agentIds: list.data.map((agent) => agent.id) }, { signal }),
    ...list.data.map(async (agent) => {
      const [status, allowances] = await Promise.all([
        api.call(AGENTS_OWN_STATUS, { id: agent.id }, { signal }),
        api.rest(`/venue/own-agents/${encodeURIComponent(agent.id)}/allowances`, allowancesSchema, { signal }),
      ]);
      return {
        status: status.ok ? status.data.status : null,
        pausedAt: (status.ok && status.data.pausedAt) || null,
        allowance: allowances.ok
          ? (allowances.data.allowances.find((row) => row.status === 'active') ?? ('none' as const))
          : ('unread' as const),
        allowances: allowances.ok ? allowances.data.allowances : [],
      };
    }),
  ]);
  const none = !results.ok && results.code === 'trade.user_venue_off';
  const agents = list.data.map((agent, i): FleetAgent => ({
    ...agent,
    ...switches[i]!,
    result: results.ok ? (results.data.agents.find((row) => row.agentId === agent.id) ?? 'unread') : none ? 'none' : 'unread',
  }));
  const test = (results.ok && results.data.test) || agents.some(({ allowance }) => typeof allowance !== 'string' && allowance.test);
  return { ok: true, data: { agents, refusedCalls: today.ok ? today.data.totals.refused : null, test, readAt } };
}

export function stateOf({ status, result }: Pick<FleetAgent, 'status' | 'result'>): AgentState {
  if (status === null) return 'unread';
  if (status === 'paused') return 'paused';
  if (status !== 'active') return 'disabled';
  if (result === 'unread') return 'unread';
  if (result === 'none' || result.plan === null) return 'ready';
  return result.plan.status;
}

export function allowanceLeft(agents: readonly FleetAgent[]): { asset: string; amount: string }[] | null {
  if (agents.some((agent) => agent.allowance === 'unread')) return null;
  const totals = new Map<string, bigint>();
  for (const { allowance } of agents)
    if (typeof allowance !== 'string') totals.set(allowance.asset, (totals.get(allowance.asset) ?? 0n) + parseAmount(allowance.left));
  return [...totals].map(([asset, amount]) => ({ asset, amount: formatAmount(amount) }));
}

export function fleetFigures(agents: readonly FleetAgent[]): {
  week: string | null;
  today: string | null;
  orders: number | null;
  refused: number | null;
} {
  const read = agents.map((agent) => agent.result);
  if (read.includes('unread')) return { week: null, today: null, orders: null, refused: null };
  const results = read.filter((result) => typeof result !== 'string');
  const made = (span: 'today' | 'week') => {
    let total = 0n;
    for (const result of results) {
      if (result[span].made === null) return null;
      total += parseAmount(result[span].made);
    }
    return formatAmount(total);
  };
  const count = (field: 'orders' | 'refused') => results.reduce((sum, result) => sum + result.today[field], 0);
  return { week: made('week'), today: made('today'), orders: count('orders'), refused: count('refused') };
}

export async function pauseAgents(api: ApiClient, agents: readonly Pick<OwnAgent, 'id'>[], paused: boolean) {
  const answers = await Promise.all(agents.map(({ id }) => api.call(AGENTS_OWN_PAUSE, { id, paused })));
  return answers.find((answer) => !answer.ok) ?? null;
}
