import { keccak256, toHex } from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';

const PUBLIC_TEST_AGENT_KEY_SEED = 'intafaced LOCAL TEST agent key seed - public, holds nothing real';

export function isPublicTestAgentKeySeed(seed: string | null | undefined): boolean {
  return (seed ?? '').trim() === PUBLIC_TEST_AGENT_KEY_SEED;
}

const OWNER_AGENT_PREFIXES: ReadonlyArray<readonly [kind: string, prefix: string]> = [
  ['protections', 'intafaced protection key'],
  ['spot-orders', 'intafaced spot order key'],
  // No longer given out, but one from before may still be listed at the exchange.
  ['auto-top-up', 'intafaced auto top-up key'],
  ['grid-bots', 'intafaced grid bot key'],
  ['recurring-buys', 'intafaced recurring buy key'],
];

export function publicTestAgentApprovalKind(row: {
  readonly userId: string;
  readonly owner: string;
  readonly businessKey: string;
  readonly agentAddress: string;
}): string | null {
  const addr = row.agentAddress.toLowerCase();
  const owner = row.owner.toLowerCase();
  for (const [kind, prefix] of OWNER_AGENT_PREFIXES) {
    const base = `${prefix}\u0000${PUBLIC_TEST_AGENT_KEY_SEED}\u0000${row.userId}\u0000${owner}`;
    for (let gen = 0; gen <= 10; gen += 1) {
      const material = gen === 0 ? base : `${base}\u0000${gen}`;
      const derived = privateKeyToAccount(keccak256(toHex(material))).address.toLowerCase();
      if (derived === addr) return kind;
    }
  }
  const acct = /^agent:account:([^:]+):approve$/.exec(row.businessKey);
  if (acct?.[1] && agentAddressFor(PUBLIC_TEST_AGENT_KEY_SEED, row.userId, acct[1]) === addr) return 'agent-account';
  const allow = /^agent:allowance:([^:]+):approve$/.exec(row.businessKey);
  if (allow?.[1] && agentAddressFor(PUBLIC_TEST_AGENT_KEY_SEED, row.userId, `allowance:${allow[1]}`) === addr) {
    return 'own-agent-allowance';
  }
  const run = /^algo:deploy:[^:]+:([^:]+):approve$/.exec(row.businessKey);
  if (run?.[1] && agentAddressFor(PUBLIC_TEST_AGENT_KEY_SEED, row.userId, `quant-live:${run[1]}`) === addr) {
    return 'quant-live-run';
  }
  return null;
}

export function agentKeyFor(seed: string, userId: string, accountId: string): PrivateKeyAccount {
  if (seed.trim() === '') throw new Error('agent key seed is blank');
  return privateKeyToAccount(keccak256(toHex(`intafaced agent key\u0000${seed}\u0000${userId}\u0000${accountId}`)));
}

export function agentAddressFor(seed: string, userId: string, accountId: string): string {
  return agentKeyFor(seed, userId, accountId).address.toLowerCase();
}
