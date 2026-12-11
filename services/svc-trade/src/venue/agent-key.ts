import { keccak256, toHex } from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';

const PUBLIC_TEST_AGENT_KEY_SEED = 'intafaced LOCAL TEST agent key seed - public, holds nothing real';

export function isPublicTestAgentKeySeed(seed: string | null | undefined): boolean {
  return (seed ?? '').trim() === PUBLIC_TEST_AGENT_KEY_SEED;
}

const OWNER_AGENT_PREFIXES: ReadonlyArray<readonly [kind: string, prefix: string]> = [
  ['protections', 'intafaced protection key'],
  ['spot-orders', 'intafaced spot order key'],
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

/**
 * The venue agent key INTAFACED holds for one agent account (J-agents-21: "our copy of the venue agent key").
 *
 * Derived, never stored: keccak256 of the owner's seed (`TRADE_AGENT_KEY_SEED`, a secret the owner sets; blank refuses
 * `agents.agent_key_unset`), the person's user id and the agent account's id. So no private key sits in a table, the
 * same account always derives the same key (a retried approval names the same address), and a new agent account is a
 * new key: an address once approved is never approved again (user-venue.ts `ApproveAgentIntent`; the table's unique
 * index on `agent_address`). Only the address leaves this file; the signer that uses the key goes through
 * `CappedAgentSigner` (venue-contracts agent-cap.ts) and nowhere else.
 *
 * The public TEST phrase in `tooling/profiles/test-owner-values/trade.json` is allowed only against the in-memory TEST
 * venue simulator (`proofLevel === 'simulator'`); hosted stacks (including Hyperliquid testnet) mint a per-host secret.
 */
export function agentKeyFor(seed: string, userId: string, accountId: string): PrivateKeyAccount {
  if (seed.trim() === '') throw new Error('agent key seed is blank');
  return privateKeyToAccount(keccak256(toHex(`intafaced agent key\u0000${seed}\u0000${userId}\u0000${accountId}`)));
}

export function agentAddressFor(seed: string, userId: string, accountId: string): string {
  return agentKeyFor(seed, userId, accountId).address.toLowerCase();
}
