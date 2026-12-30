/**
 * What the wallet is asked to do for an order, held against what the person was shown. A transaction goes only to the coin itself or to a contract the
 * service named before, moves no ETH, and on a coin it can do nothing but set a permission. What is signed is the order that was reviewed, field by field.
 */
import type { DeskView, Step, TypedData, WalletView } from '@intafaced/onchain-desk-contract';
import { dec, str } from '../../../data/decimal';
import type { Dec } from '../../plug';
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
const APPROVE = '0x095ea7b3';
/** Whole coins in the smallest units of that coin. Null: it has more digits than the coin does. */
export function unitsOf(amount: Dec, decimals: number): bigint | null {
  const x = dec(amount),
    one = 10n ** BigInt(18 - decimals);
  return x === null || x % one !== 0n ? null : x / one;
}
export const ofUnits = (units: bigint, decimals: number): Dec => str(units * 10n ** BigInt(18 - decimals));

const named = (desk: DeskView): string[] => Object.values(desk.contracts).filter((x): x is string => x !== null);
interface Approval {
  readonly token: string;
  readonly spender: string;
  readonly units: bigint;
}
export function approvalIn({ to, data }: Pick<Step, 'to' | 'data'>): Approval | null {
  const m = /^0x095ea7b30{24}([0-9a-f]{40})([0-9a-f]{64})$/i.exec(data);
  return m ? { token: to, spender: `0x${m[1]!}`, units: BigInt(`0x${m[2]!}`) } : null;
}
/**
 * Null: these steps are what was shown. `sells`: what this order takes of a coin, in its smallest units, on top of what the running ones need. Left out
 * where nothing new is ordered, and then no permission may grow beyond what is there or needed.
 */
export function wrongSteps(
  steps: readonly Step[],
  desk: DeskView,
  view: WalletView | null,
  sells: { token: string; units: bigint } | null,
): string | null {
  const contracts = named(desk);
  for (const s of steps) {
    const token = desk.tokens.find((t) => same(t.address, s.to));
    if (!token) {
      if (!contracts.some((c) => same(c, s.to)) && !(view && same(view.account, s.to)))
        return 'Your wallet would be asked to call something that nobody named here. Nothing was sent.';
      if (s.data.toLowerCase().startsWith(APPROVE)) return 'This would give a permission that wasn’t shown. Nothing was sent.';
      continue;
    }
    const a = approvalIn(s);
    if (!a || !contracts.some((c) => same(c, a.spender)))
      return 'This would do more with your coins than you were shown. Nothing was sent.';
    const b = view?.balances.find((x) => same(x.token, a.token)),
      orders = same(a.spender, desk.contracts.vaultRelayer),
      held = [b?.[orders ? 'neededForOrders' : 'neededForPlans'], b?.[orders ? 'allowedForOrders' : 'allowedForPlans']].map(
        (x) => (x && unitsOf(x, token.decimals)) || 0n,
      ),
      most = (held[0]! > held[1]! ? held[0]! : held[1]!) + (sells && same(sells.token, a.token) ? sells.units : 0n);
    if (a.units > most) return 'This would allow more than this order takes. Nothing was sent.';
  }
  return null;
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
