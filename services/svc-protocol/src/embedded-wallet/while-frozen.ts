import type { FreezeReader, Held } from '@intafaced/feature-kit';
import type { Address, Hex } from 'viem';
import { bornOut, exitOf, type ChainAsk } from './exits.js';

/** What a made wallet is about to send. */
export interface Sending {
  readonly chainId: number;
  readonly from: Address;
  readonly nonce: number;
  readonly to: Address;
  readonly value: bigint;
  readonly data: Hex;
}
export interface FrozenSendDeps {
  readonly freeze: FreezeReader;
  readonly keeperOn: (chainId: number) => Address | null;
  /** What goes to the contract of protected accounts has rules of its own: a stop always goes. */
  readonly keptBack: (userId: string, call: { chainId: number; from: Address; data: Hex }) => Promise<Held | null>;
  readonly isOwnKey: (userId: string, chainId: number, key: Address) => Promise<boolean>;
}

/**
 * While somebody has frozen their account nothing leaves the wallet that we made for them. Asked right before each one goes to the network, and the answer is
 * never kept. What only takes a permission or an order away goes all the same, and so does the small coin for the fee of their own main key, which stops
 * protected money. Null: it may go.
 */
export const frozenSend =
  ({ freeze, keeperOn, keptBack, isOwnKey }: FrozenSendDeps) =>
  async (userId: string, { chainId, from, ...call }: Sending, ask: ChainAsk): Promise<Held | null> => {
    const keeper = keeperOn(chainId);
    if (keeper && call.value === 0n && call.to.toLowerCase() === keeper.toLowerCase())
      return keptBack(userId, { chainId, from, data: call.data });
    const held = await freeze.frozen(userId).then(
      (is) => (is ? ('frozen' as const) : null),
      () => 'unanswered' as const,
    );
    const exit = held && exitOf(call, { chainId, wallet: from, keeper });
    if (!exit) return held;
    const isExit = await bornOut(exit, { wallet: from, nonce: call.nonce, ask, isOwnKey: (key) => isOwnKey(userId, chainId, key) }).catch(
      () => false,
    );
    return isExit ? null : held;
  };
export type FrozenSend = ReturnType<typeof frozenSend>;
