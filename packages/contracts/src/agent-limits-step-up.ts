/** Every limit a person can change on an agent account: its funding cap, and the three caps on its orders. */
export const AGENT_LIMITS = ['cap', 'maxOrderNotional', 'maxLeverage', 'maxDailyLoss'] as const;
export type AgentLimit = (typeof AGENT_LIMITS)[number];

/** A limit left out or null has no value here: not set yet, or not part of the change. */
export type AgentLimitValues = Readonly<Partial<Record<AgentLimit, string | null>>>;

export const AGENT_LIMIT_FIELDS: readonly string[] = AGENT_LIMITS.flatMap((limit) => [`${limit}From`, `${limit}To`]);

/**
 * What one confirmation of a change is bound to: the account, and for every limit the change names, the value that
 * stands and the new one. An empty `From` beside a `To` is a limit not set yet; a limit the change leaves alone is empty
 * in both.
 */
export function agentLimitsStepUpFields(accountId: string, stands: AgentLimitValues, to: AgentLimitValues): Record<string, string> {
  const fields: Record<string, string> = { accountId };
  for (const limit of AGENT_LIMITS) {
    const next = to[limit] ?? null;
    fields[`${limit}From`] = next === null ? '' : (stands[limit] ?? '');
    fields[`${limit}To`] = next ?? '';
  }
  return fields;
}
