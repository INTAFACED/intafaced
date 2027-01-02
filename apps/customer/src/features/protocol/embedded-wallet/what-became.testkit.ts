/** For tests of whoever sends or tells: the one place itself, over the test's own network. A stand-in for its answers would only repeat what a test believes. */
import type { SendResult } from './provider-client';
import { canStillLand, fateByHash, fateOf, nextOf, staysIn, type Asked, type Asks, type Called } from './what-became';

type Node = (method: string, params: unknown[]) => Promise<unknown>;
/** `ours`: what our service says of a wallet that we made. Left out, it is one that they brought. */
export function asksOver(node: () => Node | null, ours?: () => ((call: Called & { nonce: number }) => Promise<SendResult>) | null) {
  const ask: Asks = async (method, params) => (await node()?.(method, params).catch(() => undefined)) as unknown;
  return {
    next: (address: string, _chainId: number) => nextOf(ask, address),
    waits: (address: string, _chainId: number, taking: number | null) => canStillLand({ ask, address, handedIn: null }, taking),
    became: (call: Called, address: string, asked: Asked) => fateOf({ ask, address, ours: ours?.() ?? null }, call, asked),
    landed: (_address: string, _chainId: number, hash: string) => fateByHash(ask, hash),
    stays: (_address: string, _chainId: number, hash: string) => staysIn(ask, hash),
  };
}

const wordOf = (n: bigint): string => `0x${n.toString(16).padStart(64, '0')}`;
/** A block that names the one under it. `branch`: another one that stood in its place. */
export const blockLike = (height: number, branch = 0, transactions: readonly unknown[] = []) => {
  const hash = (at: number) => wordOf(BigInt(at) + BigInt(branch) * 2n ** 64n);
  return { number: `0x${height.toString(16)}`, hash: hash(height), parentHash: hash(height - 1), transactions };
};
