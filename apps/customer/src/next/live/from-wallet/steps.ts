/**
 * What the wallet is asked to do for an order, held against what the person was shown. Every transaction is opened down to its last call
 * (packages/onchain-desk-contract/src/signed/check.ts), and one that does anything else doesn't reach the wallet. What is signed is the order that was
 * reviewed, and it is written here (`agrees`).
 */
import type { DeskView, Step, TypedData, WalletView } from '@intafaced/onchain-desk-contract';
import { wrongIn, type Act } from '@intafaced/onchain-desk-contract/signed';
import { dec, str } from '../../../data/decimal';
import type { Dec, Refused } from '../../plug';
import type { Permit } from '../../plug/from-wallet';
import { coinOf, same } from './items';

/** Whole coins in the smallest units of that coin. Null: it has more digits than the coin does. */
export function unitsOf(amount: Dec, decimals: number): bigint | null {
  const x = dec(amount),
    one = 10n ** BigInt(18 - decimals);
  return x === null || x % one !== 0n ? null : x / one;
}
export const ofUnits = (units: bigint, decimals: number): Dec => str(units * 10n ** BigInt(18 - decimals));

type Token = DeskView['tokens'][number];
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
/** What was asked for isn't in it, or not all of it. Then nothing goes out, and nobody reads that it was done. */
const LACKS = 'What came back would leave out a part of it. Nothing was sent. Look here again in a moment.';
const NOT_STOPPED =
  'Nothing was stopped. What came back for it wouldn’t have ended this order, so nothing was sent. Look here again in a moment, and stop it then.';
/** Null: these transactions do what was agreed to, all of it and nothing else. */
export function refusedSteps(steps: readonly Step[], act: Act, who: { wallet: string; view: WalletView }): Refused | null {
  const wrong = wrongIn(steps, act, { wallet: who.wallet as `0x${string}`, view: who.view });
  if (wrong === 'missing')
    return act.does === 'end' ? { refused: 'next.not_stopped', words: NOT_STOPPED } : { refused: 'next.order_lacks', words: LACKS };
  return wrong && { refused: wrong === 'other' ? 'next.order_differs' : 'next.order_old', words: NO[wrong] };
}
/** Of these the ones that lower what may be fetched for what repeats and for stops, of these coins. The permission for signed orders is another one. */
export const lowering = (steps: readonly Step[], coins: readonly string[], desk: DeskView): Step[] =>
  steps.filter((s) => {
    const a = approvalIn(s);
    return (
      a !== null &&
      same(a.spender, desk.contracts.poller) &&
      coins.some((c) => same(c, a.token)) &&
      /^0x[0-9a-f]{64}$/i.test(s.onlyIf?.result ?? '') &&
      a.units < BigInt(s.onlyIf!.result)
    );
  });
/** What is allowed already, where a part of it may be for another app: then not all of it is for orders that they confirmed here. */
function beforeOf(view: WalletView, token: Token, of: Permit['for']): Pick<Permit, 'before'> {
  const b = view.balances.find((x) => same(x.token, token.address)),
    [how, before] = of === 'orders' ? [b?.orderApproval, b?.allowedForOrders] : [b?.planApproval, b?.allowedForPlans];
  return how === 'shared' && before !== undefined ? { before } : {};
}
/** The permissions these steps give. One that is set to nothing isn't one. */
export const permitsIn = (steps: readonly Step[], desk: DeskView, view: WalletView): Permit[] =>
  steps.flatMap((s) => {
    const a = approvalIn(s),
      token = a && desk.tokens.find((t) => same(t.address, a.token));
    if (!a || !token || a.units <= 0n) return [];
    const of = same(a.spender, desk.contracts.vaultRelayer) ? 'orders' : 'plans';
    return [{ asset: coinOf(token.symbol), most: ofUnits(a.units, token.decimals), needed: null, for: of, ...beforeOf(view, token, of) }];
  });

/** Letters may be large or small, and the parts in any order. Everything else has to be the same. */
const plain = (x: unknown): string =>
  JSON.stringify(x, (_, v: unknown) =>
    v !== null && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  ).toLowerCase();
/** What a wallet signs is written here, from what the person read. Nothing is signed when the service asks for anything else. */
export const agrees = (asked: TypedData, ours: TypedData): boolean => plain(asked) === plain(ours);
