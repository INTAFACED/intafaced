import { messageOf } from '@intafaced/feature-kit';
import type { Address, Hex } from 'viem';
import type { App } from '../app.js';

interface Place {
  readonly number: bigint;
  readonly hash: Hex;
}
/**
 * An answer that was given for exactly this block, or null. A node can be a few blocks behind or on another branch, take no notice of which
 * block it was asked about, and still answer. So the answer says itself where it comes from, and that has to be a block with this number and
 * this one's parent. (That leaves one that stands beside it. What had not happened there had not happened in any block before either, and a
 * payment needs its own entry on our line as well.)
 */
async function atBlock<T extends { number: bigint; parent: Hex }>(
  app: App,
  { block, what, ask }: { block: Place; what: string; ask: Promise<T> },
): Promise<T | null> {
  try {
    const [parent, answer] = await Promise.all([app.lines.parentOf(block), ask]);
    if (parent !== null && answer.number === block.number && answer.parent === parent) return answer;
    app.log.warn(
      { what, asked: block.number.toString(), answered: answer.number.toString() },
      'a node answered for another block; not used',
    );
  } catch (err) {
    app.log.warn({ what, err: messageOf(err).slice(0, 300) }, 'a question about a block had no answer; it is asked again');
  }
  return null;
}

export interface OnContract {
  readonly firm: Address;
  readonly chainPayoutId: Hex;
}
/** Whether the contract itself has paid this payout by this block. Null when nobody could say it for this very block. */
export async function contractSays(app: App, p: OnContract, block: Place): Promise<boolean | null> {
  return (await atBlock(app, { block, what: p.chainPayoutId, ask: app.chain.paidAt(p.firm, p.chainPayoutId, block.hash) }))?.paid ?? null;
}
/** How many transactions this account had sent by this block. Null when nobody could say it for this very block. */
export async function accountSent(app: App, address: Address, block: Place): Promise<bigint | null> {
  return (await atBlock(app, { block, what: address, ask: app.chain.sentAt(address, block.hash) }))?.count ?? null;
}
