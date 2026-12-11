export function agentSignerOf(raw: unknown, bad: (message: string) => never): { role: 'agent'; address: string } | null {
  if (raw === undefined || raw === null) return null;
  const role: unknown = typeof raw === 'object' && 'role' in raw ? raw.role : undefined;
  const address: unknown = typeof raw === 'object' && 'address' in raw ? raw.address : undefined;
  if ((role !== 'owner' && role !== 'agent') || typeof address !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(address))
    bad("signer must be the owner's wallet or an agent key, with its address");
  return role === 'agent' ? { role, address: address.toLowerCase() } : null;
}

export function orderSigner(agent: { role: 'agent'; address: string } | null, owner: string): { role: 'owner' | 'agent'; address: string } {
  return agent ?? { role: 'owner', address: owner };
}
