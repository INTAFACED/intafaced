import type { z } from 'zod';
import type { OwnAgent } from '@intafaced/contracts/agents-own';
import { AGENTS_OWN_LIST, AGENTS_OWN_STATUS } from '@intafaced/contracts/agents-own-procedures';
import { AGENTS_ANALYTICS_SUMMARY } from '@intafaced/contracts/agents-analytics-procedures';
import { allowancesSchema, type allowanceSchema } from '@intafaced/contracts/customer-more-agentallowance';
import type { ApiClient, ApiResult } from '../../../shared/api';
import { formatAmount, parseAmount } from '../../../shared/money';

export type Allowance = z.infer<typeof allowanceSchema>;
export type FleetAgent = OwnAgent & {
  status: 'active' | 'paused' | 'quarantined' | 'disabled_by_kind' | null;
  allowance: Allowance | 'none' | 'unread';
};
export type Fleet = { agents: FleetAgent[]; today: { actions: number; refused: number } | null; readAt: string };

export async function readFleet(api: ApiClient, signal: AbortSignal): Promise<ApiResult<Fleet>> {
  const readAt = new Date().toISOString();
  const day = readAt.slice(0, 10);
  const list = await api.call(AGENTS_OWN_LIST, { limit: 50 }, { signal });
  if (!list.ok) return list;
  const [today, ...agents] = await Promise.all([
    list.data.length > 0 ? api.call(AGENTS_ANALYTICS_SUMMARY, { from: day, to: day }, { signal }) : null,
    ...list.data.map(async (agent): Promise<FleetAgent> => {
      const [status, allowances] = await Promise.all([
        api.call(AGENTS_OWN_STATUS, { id: agent.id }, { signal }),
        api.rest(`/venue/own-agents/${encodeURIComponent(agent.id)}/allowances`, allowancesSchema, { signal }),
      ]);
      return {
        ...agent,
        status: status.ok ? status.data.status : null,
        allowance: allowances.ok ? (allowances.data.allowances.find((row) => row.status === 'active') ?? 'none') : 'unread',
      };
    }),
  ]);
  return {
    ok: true,
    data: {
      agents,
      today: today?.ok ? { actions: today.data.totals.actions, refused: today.data.totals.refused } : null,
      readAt,
    },
  };
}

export function allowanceLeft(agents: readonly FleetAgent[]): { totals: { asset: string; amount: string }[]; test: boolean } | null {
  if (agents.some((agent) => agent.allowance === 'unread')) return null;
  const totals = new Map<string, bigint>();
  let test = false;
  for (const { allowance } of agents) {
    if (allowance === 'none' || allowance === 'unread') continue;
    totals.set(allowance.asset, (totals.get(allowance.asset) ?? 0n) + parseAmount(allowance.left));
    test ||= allowance.test;
  }
  return { totals: [...totals].map(([asset, amount]) => ({ asset, amount: formatAmount(amount) })), test };
}
