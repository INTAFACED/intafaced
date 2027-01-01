/** Which passes there are for a price, out of what a shop says it sells. */
import { passesFor, type Sells } from '@intafaced/rail-kit';
import { fromMinor } from '../../../base/bank-amount.ts';
import { cmp } from '../../../base/dec.ts';
import type { Dec } from '../../../plug.ts';
import type { PassShop } from '../../../plug/rooms/passes.ts';
import { brief, toMinor } from '../family.tsx';

export interface Choice {
  readonly face: Dec;
  /** Still to pay at the till. Null: nothing. */
  readonly toPay: Dec | null;
  /** Stays on the pass. Null: nothing. */
  readonly stays: Dec | null;
}
const cents = (of: Dec): bigint => BigInt(toMinor(of));
const dollars = (of: bigint): Dec => fromMinor(String(of));
const sellsOf = ({ min, max, step, amounts }: PassShop): Sells => ({
  ...{ min: cents(min), max: cents(max) },
  ...(amounts ? { amounts: amounts.map(cents) } : { step: cents(step ?? '0.01') }),
});
/** The nearest first: that one is chosen until they choose the other. Alike near, the one that pays the whole price. */
export function choicesFor(shop: PassShop, price: Dec): readonly Choice[] {
  const sells = sellsOf(shop);
  return passesFor(sells, cents(price))
    .toSorted((a, b) => {
      const by = a.toPay + a.stays - (b.toPay + b.stays);
      return by === 0n ? Number(a.toPay - b.toPay) : by < 0n ? -1 : 1;
    })
    .map(({ face, toPay, stays }) => ({
      face: dollars(face),
      toPay: toPay > 0n ? dollars(toPay) : null,
      stays: stays > 0n ? dollars(stays) : null,
    }));
}
/** "$10, $25, $50 or $100", or "Any amount from $5 to $200". */
export function sellsSays({ min, max, step, amounts }: PassShop): string {
  const all = (amounts ?? []).map(brief);
  if (all.length) return all.length === 1 ? all[0]! : `${all.slice(0, -1).join(', ')} or ${all.at(-1)!}`;
  const any = step === null || cmp(step, '0.01') <= 0;
  return any ? `Any amount from ${brief(min)} to ${brief(max)}` : `${brief(min)} to ${brief(max)}, in steps of ${brief(step)}`;
}
