const fresh = new Set<string>();

export function openOnBuilder(agentId: string): void {
  fresh.add(agentId);
}

export function opensOnBuilder(agentId: string): boolean {
  return fresh.has(agentId);
}

export function openedOnBuilder(agentId: string): void {
  fresh.delete(agentId);
}
