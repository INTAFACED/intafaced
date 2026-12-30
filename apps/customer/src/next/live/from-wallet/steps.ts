/**
 * What the wallet is asked to do for an order, held against what the person was shown. Every transaction is opened down to its last call
 * (packages/onchain-desk-contract/src/signed/check.ts), and one that does anything else doesn't reach the wallet. What is signed is the order that was
 * reviewed, field by field.
 */
import type { DeskView, Step, TypedData, WalletView } from '@intafaced/onchain-desk-contract';
import { wrongIn, type Act } from '@intafaced/onchain-desk-contract/signed';
import { dec, str } from '../../../data/decimal';
import type { Dec, Refused } from '../../plug';
import type { Permit } from '../../plug/from-wallet';
import { coinOf, same } from './items';

export type CowOrder = {
  sellToken: string;
  buyToken: string;
  receiver: string;
  sellAmount: string;
  buyAmount: string;
  validTo: number;
  feeAmount: string;
};
/** Whole coins in the smallest units of that coin. Null: it has more digits than the coin does. */
export function unitsOf(amount: Dec, decimals: number): bigint | null {
  const x = dec(amount),
    one = 10n ** BigInt(18 - decimals);
  return x === null || x % one !== 0n ? null : x / one;
}
export const ofUnits = (units: bigint, decimals: number): Dec => str(units * 10n ** BigInt(18 - decimals));

interface Approval {
  readonly token: string;
  readonly spender: string;
  readonly units: bigint;
}
function approvalIn({ to, data }: Pick<Step, 'to' | 'data'>): Approval | null {
  const m = /^0x095ea7b30{24}([0-9a-f]{40})([0-9a-f]{64})$/i.exec(data);
  return m ? { token: to, spender: `0x${m[1]!}`, units: BigInt(`0x${m[2]!}`) } : null;
}
const NO = {
  other: 'This would do something with your wallet that you weren’t shown. Nothing was sent.',
  changed: 'Something in your wallet changed since you looked. Nothing was sent. Look at it again in a moment.',
} as const;
/** Null: these transactions do what was agreed to and nothing else. */
export function refusedSteps(steps: readonly Step[], act: Act, who: { wallet: string; view: WalletView }): Refused | null {
  const wrong = wrongIn(steps, act, { wallet: who.wallet as `0x${string}`, view: who.view });
  return wrong && { refused: wrong === 'other' ? 'next.order_differs' : 'next.order_old', words: NO[wrong] };
}
/** The permissions these steps give. One that is set to nothing isn't one. */
export const permitsIn = (steps: readonly Step[], desk: DeskView): Permit[] =>
  steps.flatMap((s) => {
    const a = approvalIn(s),
      token = a && desk.tokens.find((t) => same(t.address, a.token));
    return a && token && a.units > 0n
      ? [
          {
            asset: coinOf(token.symbol),
            most: ofUnits(a.units, token.decimals),
            needed: null,
            for: same(a.spender, desk.contracts.vaultRelayer) ? ('orders' as const) : ('plans' as const),
          },
        ]
      : [];
  });

/** Null: what is signed is exactly this order, for this wallet, on this network. */
export function wrongOrder(
  typed: TypedData,
  order: CowOrder,
  uid: string,
  is: { desk: DeskView; wallet: string; sell: string; buy: string; sells: bigint; least: bigint; until: number },
): string | null {
  const NOT = 'What has to be signed isn’t the order you were shown. Nothing was signed.',
    { domain, message } = typed;
  if (
    typed.primaryType !== 'Order' ||
    domain.chainId !== is.desk.chainId ||
    !same(domain.verifyingContract ?? '', is.desk.contracts.settlement)
  )
    return NOT;
  const fields = Object.entries(order);
  if (
    Object.keys(message).length !== fields.length ||
    fields.some(([k, v]) => String(message[k]).toLowerCase() !== String(v).toLowerCase())
  )
    return NOT;
  if (!same(order.sellToken, is.sell) || !same(order.buyToken, is.buy) || !same(order.receiver, is.wallet)) return NOT;
  if (BigInt(order.sellAmount) !== is.sells || BigInt(order.buyAmount) < is.least || order.feeAmount !== '0') return NOT;
  if (order.validTo > is.until) return NOT;
  // Its number ends with whose it is and until when.
  return uid.slice(66).toLowerCase() === `${is.wallet.slice(2).toLowerCase()}${order.validTo.toString(16).padStart(8, '0')}` ? null : NOT;
}
/** A signature that proves a wallet, or calls an order back, never orders or pays anything itself. */
export const movesMoney = (typed: TypedData): boolean =>
  /^(?:Order|Permit|Transfer|Receive|Approve|Safe)/i.test(typed.primaryType) && !/Cancel/i.test(typed.primaryType);
