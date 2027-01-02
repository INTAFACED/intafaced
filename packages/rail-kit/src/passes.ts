/** What a shop sells as a pass, which of them fits a price at its till, and the text that somebody's wallet signs for one. In whole cents of a dollar. */

/** `step`: every multiple of it from `min` to `max`. `amounts`: only these. */
export type Sells =
  | { readonly min: bigint; readonly max: bigint; readonly step: bigint }
  | { readonly min: bigint; readonly max: bigint; readonly amounts: readonly bigint[] };

/** One pass for a price. At most one of `toPay` and `stays` is more than nothing. */
export interface PassChoice {
  /** What it is worth, and exactly what leaves the wallet. */
  readonly face: bigint;
  /** Still to pay at the till, in another way. */
  readonly toPay: bigint;
  /** Stays on the pass. It can only be spent in this shop. */
  readonly stays: bigint;
}

export const isSold = (sells: Sells, cents: bigint): boolean =>
  cents > 0n &&
  cents >= sells.min &&
  cents <= sells.max &&
  ('step' in sells ? sells.step > 0n && cents % sells.step === 0n : sells.amounts.includes(cents));

const choice = (price: bigint, face: bigint): PassChoice => ({
  face,
  toPay: price > face ? price - face : 0n,
  stays: face > price ? face - price : 0n,
});
/** The dearest pass that isn't above the price, and the cheapest that isn't below it. */
function around(sells: Sells, price: bigint): readonly (bigint | null)[] {
  if ('step' in sells) {
    if (sells.step <= 0n) return [];
    const up = (of: bigint) => ((of + sells.step - 1n) / sells.step) * sells.step;
    const down = (of: bigint) => (of / sells.step) * sells.step;
    return [down(price < sells.max ? price : sells.max), up(price > sells.min ? price : sells.min)];
  }
  const sold = sells.amounts.filter((one) => isSold(sells, one));
  const nearest = (of: readonly bigint[], better: (one: bigint, than: bigint) => boolean) =>
    of.reduce<bigint | null>((best, one) => (best === null || better(one, best) ? one : best), null);
  return [
    nearest(
      sold.filter((one) => one <= price),
      (one, than) => one > than,
    ),
    nearest(
      sold.filter((one) => one >= price),
      (one, than) => one < than,
    ),
  ];
}
/** Every pass there is for this price: one that is worth exactly it, or the next less and the next more. Nothing is rounded, and none is preferred. */
export function passesFor(sells: Sells, price: bigint): readonly PassChoice[] {
  if (price <= 0n) return [];
  if (isSold(sells, price)) return [choice(price, price)];
  return around(sells, price).flatMap((face) => (face !== null && isSold(sells, face) ? [choice(price, face)] : []));
}

/** Everything somebody said yes to when they bought a pass. Its hash is in what their wallet signs. */
export interface AgreedPass {
  /** As its supplier knows the shop, and what it is called there. */
  readonly shop: string;
  readonly name: string;
  /** What has to be paid at the till. */
  readonly price: bigint;
  /** What the pass is worth, and what it costs. */
  readonly face: bigint;
}
/** One text for one agreement: the same facts always make the same one. */
export const agreedPassText = ({ shop, name, price, face }: AgreedPass): string =>
  JSON.stringify({ what: 'shop pass 1', shop, name, price: String(price), face: String(face) });
/** Null: it isn't exactly such a text. */
export function readAgreedPass(text: string): AgreedPass | null {
  let all: unknown;
  try {
    all = JSON.parse(text);
  } catch {
    return null;
  }
  const is: Readonly<Record<string, unknown>> = all !== null && typeof all === 'object' ? { ...all } : {};
  const word = (value: unknown): string => (typeof value === 'string' ? value : '');
  const cents = (value: unknown): bigint => (/^\d{1,12}$/.test(word(value)) ? BigInt(word(value)) : 0n);
  const agreed: AgreedPass = { shop: word(is.shop), name: word(is.name), price: cents(is.price), face: cents(is.face) };
  return agreed.price > 0n && agreed.face > 0n && agreedPassText(agreed) === text ? agreed : null;
}
