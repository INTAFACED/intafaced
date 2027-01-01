/**
 * Offering more for a payment of the wallet we made that the network leaves waiting. It is the same payment under the same number, so only one of the two can
 * go through, and nothing is signed for more than the person read on the button.
 */
import { mostFeeOn } from '@intafaced/contracts/made-wallet-networks';
import { dec, str, ZERO, type Scaled } from '../../../../data/decimal';
import { estimateCallFee, gasToken } from '../../../../features/protocol/embedded-wallet/venue-deposit';
import type { Fate } from '../../../../features/protocol/embedded-wallet/what-became';
import { toTokenUnits } from '../../../../features/protocol/plain';
import type { Dec } from '../../../plug';
import { shown, type Refusal } from '../../orders/words';
import type { Book, Entry } from './book';
import type { Next, Node, Paid, Pay } from './send';

/** A network that isn't crowded takes a payment long before this. */
const WAITED_MS = 2 * 60_000;

/** Three digits that count, rounded up. */
export function roughUp(amount: Scaled): Dec {
  const step = 10n ** BigInt(Math.max(0, amount.toString().length - 3));
  return str(((amount + step - 1n) / step) * step);
}
const smaller = (a: Scaled, b: Scaled): Scaled => (a < b ? a : b);
const larger = (a: Scaled, b: Scaled): Scaled => (a > b ? a : b);
/** So much the fee of one transaction may cost on that network whatever anybody says. A network counts its own coin to 18 digits, as we do. */
const never = (chainId: number): Scaled => mostFeeOn(chainId) * 10n ** BigInt(18 - gasToken(chainId).decimals);
/**
 * The most that a payment of the wallet we made takes of its network, where it is expected to take `fee`: it is signed with room for half as much gas and for
 * twice the price. The wallet holds it, and signs nothing above it.
 */
export const ceilingOf = (fee: Dec, chainId: number): Dec => str(smaller(dec(roughUp(3n * (dec(fee) ?? ZERO)))!, never(chainId)));
/** As the wallet takes it. */
export const inWei = (ceiling: Dec, chainId: number): string =>
  `0x${(toTokenUnits(ceiling, gasToken(chainId).decimals) ?? 0n).toString(16)}`;

const no = (refused: string, words: string): Refusal => ({ refused, words });
const AS_BEFORE = 'The payment still waits with the fee it had.';
const WHY: Readonly<Record<string, string>> = {
  fee: `Your wallet has too little to pay the network more. ${AS_BEFORE}`,
  fee_rose: `The network wants more than that by now. ${AS_BEFORE} Look again in a moment.`,
  passkey: `Your passkey didn’t confirm it. ${AS_BEFORE}`,
};

export function raising(deps: {
  readonly node: (owner: string, chainId: number) => Node | null;
  readonly next: Next;
  readonly pay: Pay;
  readonly ours: (owner: string) => boolean;
  readonly now: () => number;
}) {
  const { now } = deps;
  /** Writes down what more would cost for one that waits, or that nothing can be offered any more. True: that changed. */
  async function looks(kept: Book, one: Entry, fate: Fate): Promise<boolean> {
    const { call, count, gas } = one;
    if (!call || count === null || !gas?.most || !deps.ours(one.owner)) return false;
    const writes = (raise: Entry['raise']): boolean => {
      if (raise?.most === one.raise?.most) return false;
      kept.change(one.id, { raise }, one.is);
      return true;
    };
    if (fate.is !== 'waits') return writes(null);
    if (now() - (one.raisedAt ?? one.sentAt ?? one.at) < WAITED_MS) return false;
    const { chainId, ...asked } = call;
    const read = deps.node(one.owner, chainId);
    if (!read) return false;
    const [first, fee] = await Promise.all([
      deps.next(one.owner, chainId, { urgent: true }).catch(() => null),
      estimateCallFee(read, chainId, { from: one.owner, ...asked }),
    ]);
    if (first === null || !fee.known) return false;
    // Behind another one that waits, more money moves nothing.
    if (first !== count) return writes(null);
    const was = dec(gas.most) ?? ZERO;
    const wants = dec(ceilingOf(fee.amount, chainId))!;
    // A network lets another one under the same number in only for a tenth more.
    const most = smaller(larger(wants, dec(roughUp((was * 5n) / 4n))!), never(chainId));
    if (most * 8n < was * 9n) return writes(null);
    // The figure on the button stays as long as it is enough.
    return one.raise && (dec(one.raise.most) ?? ZERO) * 3n >= wants * 2n ? false : writes({ most: str(most) });
  }

  /** `most`: what the person read on the button. */
  async function raises(kept: Book, one: Entry, most: Dec): Promise<Refusal | null> {
    const { call, count, gas, raise, raisedAt } = one;
    if (!raise || !call || count === null || !gas || one.endedAt !== null || (one.is !== 'left' && one.is !== 'asking'))
      return no('next.not_here', 'The network has taken it, or nothing more can be offered for it now.');
    if (raise.most !== most) return no('next.changed', `It would be at most ${shown(raise.most)} ${gas.coin} now. Look again.`);
    // Written first: once the wallet was asked, the dearer one may be out.
    kept.change(one.id, { gas: { ...gas, most }, raise: null, raisedAt: now() });
    const how = { ceiling: inWei(most, call.chainId), raise: true } as const;
    const sent = await deps.pay(call, one.owner, count, how).catch((): Paid => ({ is: 'lost' }));
    if (sent.is === 'sent' && sent.hash.toLowerCase() !== one.tx) {
      kept.change(one.id, { is: 'left', tx: sent.hash.toLowerCase(), why: null }, kept.of(one.id)?.is === 'left' ? 'left' : 'asking');
      return null;
    }
    if (sent.is === 'lost' && sent.unraised) {
      kept.change(one.id, { gas, raisedAt });
      return no('next.not_raised', WHY[sent.unraised] ?? `The fee wasn’t raised. ${AS_BEFORE}`);
    }
    // The one before it is in a block, or nobody answered. What became of them is looked up, and nothing is sent for it.
    return sent.is === 'sent' ? null : no('next.raise_asking', 'No answer to the higher fee yet. Only one of the two can go through.');
  }
  return { looks, raises };
}
