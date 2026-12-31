import { blockAt, DEEP, isUnder, landed, quantityOf } from '@intafaced/contracts/in-a-block';
import type { Address, Hex } from 'viem';

/**
 * Which numbers are over for whatever does the same. One that went in is no reason to refuse the same thing a second time: that is what they ask for then. A
 * number that something else used up counts only once no block gives it back, and so does one that was turned down. Throws while the network can't be read.
 * `same`: those that do the same, from that number on.
 */
export async function numbersOver(
  ask: (method: string, params: unknown[]) => Promise<unknown>,
  wallet: Address,
  same: (from: number) => Promise<readonly { readonly hash: Hex; readonly nonce: number }[]>,
): Promise<(nonce: number) => boolean> {
  const unread = () => new Error('what of this wallet is through can’t be read');
  const top = await blockAt(ask, 'latest');
  if (!top) throw unread();
  let used = 0n;
  if (top.height > DEEP) {
    const at = await blockAt(ask, top.height - DEEP);
    const count = at && quantityOf(await ask('eth_getTransactionCount', [wallet, `0x${at.height.toString(16)}`]));
    if (!at || count === null || !(await isUnder(ask, at.height, at.hash))) throw unread();
    used = count;
  }
  // It can have been signed twice for one number, and then only one of the two went in.
  const done = new Set<number>();
  for (const { hash, nonce } of await same(Number(used))) {
    const at = await landed(ask, hash);
    if (!at) throw unread();
    if (at.is === 'done' || at.is === 'failed') done.add(nonce);
  }
  return (nonce) => BigInt(nonce) < used || done.has(nonce);
}
