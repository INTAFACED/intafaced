export type ServerAgentKeyKind = 'recurring-buys' | 'grid-bots' | 'protections' | 'spot-orders';

const APPROVAL_KEY_PREFIX: Readonly<Record<ServerAgentKeyKind, string>> = {
  'recurring-buys': 'recurring-agent',
  'grid-bots': 'grid-agent',
  protections: 'protection-agent',
  'spot-orders': 'spot-agent',
};

export function serverAgentApprovalKey(kind: ServerAgentKeyKind, owner: string, agentAddress: string): string {
  return `${APPROVAL_KEY_PREFIX[kind]}:${owner.toLowerCase()}:${agentAddress.toLowerCase()}`;
}

/** Which of our own service's keys an approval was asked for. Null: for none, as with a browser's. */
export const serverAgentKindOf = (actionKey: string): string | null =>
  Object.entries(APPROVAL_KEY_PREFIX).find(([, prefix]) => actionKey.startsWith(`${prefix}:`))?.[0] ?? null;
