/** Every limit a person can change on an agent account: its funding cap, and the three caps on its orders. */
export const AGENT_LIMITS = ['cap', 'maxOrderNotional', 'maxLeverage', 'maxDailyLoss'] as const;
export type AgentLimit = (typeof AGENT_LIMITS)[number];

/** Every spending limit a person can change on an agent they made. */
export const OWN_AGENT_LIMITS = ['perSessionCap', 'perCall', 'perSession', 'perPeriod', 'hardLimit'] as const;
export type OwnAgentLimit = (typeof OWN_AGENT_LIMITS)[number];

/** The new value of a limit that the change takes away. */
export const NO_LIMIT = 'none';

/** A limit left out or null has no value here: not set yet, or not part of the change. */
type LimitValues<L extends string> = Readonly<Partial<Record<L, string | null>>>;
export type AgentLimitValues = LimitValues<AgentLimit>;
export type OwnAgentLimitValues = LimitValues<OwnAgentLimit>;

const fieldNames = (limits: readonly string[]): readonly string[] => limits.flatMap((limit) => [`${limit}From`, `${limit}To`]);
export const AGENT_LIMIT_FIELDS = fieldNames(AGENT_LIMITS);
export const OWN_AGENT_LIMIT_FIELDS = fieldNames(OWN_AGENT_LIMITS);

/**
 * What one confirmation of a change is bound to, beside the account or agent: for every limit the change names, the value
 * that stands and the new one. An empty `From` beside a `To` is a limit not set yet, as an agent's first ones are; a limit
 * the change leaves alone is empty in both.
 */
function changeFields<L extends string>(limits: readonly L[], stands: LimitValues<L>, to: LimitValues<L>): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const limit of limits) {
    const next = to[limit] ?? null;
    fields[`${limit}From`] = next === null ? '' : (stands[limit] ?? '');
    fields[`${limit}To`] = next ?? '';
  }
  return fields;
}

export function agentLimitsStepUpFields(accountId: string, stands: AgentLimitValues, to: AgentLimitValues): Record<string, string> {
  return { accountId, ...changeFields(AGENT_LIMITS, stands, to) };
}

/** svc-agents works out the same fields in `crates/svc-agents/src/own/confirm.rs`. */
export function ownAgentLimitsStepUpFields(agentId: string, stands: OwnAgentLimitValues, to: OwnAgentLimitValues): Record<string, string> {
  return { agentId, ...changeFields(OWN_AGENT_LIMITS, stands, to) };
}
