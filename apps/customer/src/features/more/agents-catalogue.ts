import { z } from 'zod';
import { formatAmount, parseAmount } from '../../shared/money';

export type AgentKind = 'session' | 'room' | 'staff' | 'unwired';
export type CatalogueAgent = { id: string; kind: AgentKind; href?: string; tab?: 'Coach' };

export const AGENT_CATALOGUE: readonly CatalogueAgent[] = [
  { id: 'navigator', kind: 'session' },
  { id: 'support', kind: 'session' },
  { id: 'scanner', kind: 'session' },
  { id: 'merchant', kind: 'session' },
  { id: 'copy-intel', kind: 'session' },
  { id: 'coach', kind: 'room', tab: 'Coach' },
  { id: 'launch', kind: 'room', href: '/launch' },
  { id: 'growth', kind: 'room', href: '/campaigns' },
  { id: 'portfolio', kind: 'unwired' },
  { id: 'risk-compliance', kind: 'staff' },
];
export const SESSION_AGENT_IDS = AGENT_CATALOGUE.filter((agent) => agent.kind === 'session').map((agent) => agent.id);

const guardrailSchema = z
  .object({
    agentId: z.string(),
    version: z.number().int().positive(),
    enabled: z.boolean(),
    tools: z.array(
      z.object({
        name: z.string(),
        module: z.string(),
        mode: z.enum(['read', 'write']),
        requiresApproval: z.boolean(),
        maxCallsPerSession: z.number().int().nullable(),
        refusals: z.array(z.string()),
        shape: z.object({ input: z.record(z.string(), z.string()), output: z.record(z.string(), z.string()) }).nullable(),
      }),
    ),
    capacityMode: z.string().nullable(),
    limits: z.object({
      maxActionsPerSession: z.number().int(),
      maxOutputTokensPerCall: z.number().int(),
      maxSpendPerSession: z.string().nullable(),
      allowedModules: z.array(z.string()),
      allowedTasks: z.array(z.string()),
    }),
    eligibility: z
      .discriminatedUnion('rule', [
        z.object({ rule: z.literal('none'), eligible: z.literal(true), yourPlan: z.string() }),
        z.object({
          rule: z.literal('plan'),
          published: z.boolean(),
          plans: z.array(z.string()),
          yourPlan: z.string(),
          eligible: z.boolean(),
          code: z.string().nullable(),
        }),
      ])
      .optional(),
  })
  .nullable();

export type Guardrail = NonNullable<z.infer<typeof guardrailSchema>>;
export type Eligibility = NonNullable<Guardrail['eligibility']>;

const storedCatalogueSchema = z.array(
  z.object({
    agentId: z.string(),
    name: z.string().nullable(),
    purpose: z.string().nullable(),
    enabled: z.boolean(),
    version: z.number().int(),
  }),
);
export type StoredAgent = z.infer<typeof storedCatalogueSchema>[number];

export function catalogueFromStored(stored: readonly StoredAgent[]): CatalogueAgent[] {
  const ids = new Set(stored.map((row) => row.agentId));
  const known = AGENT_CATALOGUE.filter((agent) => ids.has(agent.id));
  const other = stored
    .filter((row) => !AGENT_CATALOGUE.some((agent) => agent.id === row.agentId))
    .map((row): CatalogueAgent => ({ id: row.agentId, kind: 'session' }));
  return [...known, ...other];
}

export function agentEnabled(agent: CatalogueAgent, stored: readonly StoredAgent[]): boolean {
  if (agent.kind === 'staff' || agent.kind === 'unwired') return false;
  return stored.some((row) => row.agentId === agent.id && row.enabled);
}

export type CatalogueSort = 'catalogue' | 'name';
export function sortCatalogue(agents: readonly CatalogueAgent[], sort: CatalogueSort, label: (id: string) => string): CatalogueAgent[] {
  return sort === 'name' ? [...agents].sort((a, b) => label(a.id).localeCompare(label(b.id))) : [...agents];
}

export function runCosts(rows: readonly ActionRow[], agentId: string, task: string): bigint[] {
  return rows
    .filter((row) => row.agentId === agentId && row.task === task && row.kind === 'completion' && row.status === 'executed')
    .map((row) => parseAmount(row.cost));
}
export function costRange(costs: readonly bigint[]): { low: string; high: string } | null {
  if (!costs.length) return null;
  let low = costs[0]!,
    high = costs[0]!;
  for (const cost of costs) {
    if (cost < low) low = cost;
    if (cost > high) high = cost;
  }
  return { low: formatAmount(low), high: formatAmount(high) };
}

export function filterCatalogue(
  agents: readonly CatalogueAgent[],
  filter: { query: string; kind: AgentKind | 'all' },
  label: (id: string) => string,
): CatalogueAgent[] {
  const query = filter.query.trim().toLowerCase();
  return agents.filter(
    (agent) =>
      (filter.kind === 'all' || agent.kind === filter.kind) &&
      (!query || agent.id.includes(query) || label(agent.id).toLowerCase().includes(query)),
  );
}

export type ActionRow = {
  id: string;
  sessionId: string;
  agentId: string;
  sequence: number;
  kind: string;
  status: 'executed' | 'refused' | 'failed';
  tool: string | null;
  task: string | null;
  inputTokens: string;
  outputTokens: string;
  cost: string;
  refusalCode: string | null;
  occurredAt: string;
};
export type AgentUse = {
  agentId: string;
  sessions: number;
  actions: number;
  executed: number;
  refused: number;
  failed: number;
  spend: string;
  lastUsed: string;
};

export function agentUse(rows: readonly ActionRow[]): AgentUse[] {
  const byAgent = new Map<string, { sessions: Set<string>; use: AgentUse; spend: bigint }>();
  for (const row of rows) {
    let entry = byAgent.get(row.agentId);
    if (!entry) {
      entry = {
        sessions: new Set(),
        spend: 0n,
        use: { agentId: row.agentId, sessions: 0, actions: 0, executed: 0, refused: 0, failed: 0, spend: '0', lastUsed: row.occurredAt },
      };
      byAgent.set(row.agentId, entry);
    }
    entry.sessions.add(row.sessionId);
    entry.use.actions += 1;
    entry.use[row.status] += 1;
    entry.spend += parseAmount(row.cost);
    if (Date.parse(row.occurredAt) > Date.parse(entry.use.lastUsed)) entry.use.lastUsed = row.occurredAt;
  }
  return [...byAgent.values()]
    .map(({ sessions, use, spend }) => ({ ...use, sessions: sessions.size, spend: formatAmount(spend) }))
    .sort((a, b) => Date.parse(b.lastUsed) - Date.parse(a.lastUsed));
}

export const ACTION_LOG_HEADER = [
  'occurred_at',
  'agent',
  'session',
  'sequence',
  'kind',
  'status',
  'tool_or_task',
  'input_tokens',
  'output_tokens',
  'cost',
  'refusal_code',
] as const;
export function actionLogRows(rows: readonly ActionRow[]): string[][] {
  return rows.map((row) => [
    row.occurredAt,
    row.agentId,
    row.sessionId,
    String(row.sequence),
    row.kind,
    row.status,
    row.tool ?? row.task ?? '',
    row.inputTokens,
    row.outputTokens,
    row.cost,
    row.refusalCode ?? '',
  ]);
}
