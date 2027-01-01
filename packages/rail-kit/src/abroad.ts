/** What a bill in another country comes to: in the shop's money, in dollars, and what of it is ours. */
import { judgeRate, type Rate } from './rates.js';
import { readCode, type Charge } from './scan.js';

/** Their smallest units are hundredths, in all five. */
export const ABROAD = ['SGD', 'THB', 'MYR', 'BRL', 'INR'] as const;
export type Abroad = (typeof ABROAD)[number];
export const isAbroad = (currency: string): currency is Abroad => (ABROAD as readonly string[]).includes(currency);

/** "45", "45.5" and "45.50" in hundredths. Null: it isn't an amount above nothing that this money has. */
export function hundredths(text: string): bigint | null {
  const [, whole, part = ''] = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(text) ?? [];
  const minor = whole === undefined ? 0n : BigInt(whole) * 100n + BigInt(part.padEnd(2, '0'));
  return minor > 0n ? minor : null;
}
export interface Parts {
  /** What the code or the person says, in hundredths, without what comes on top. */
  readonly bill: bigint;
  /** What the shop adds to it. */
  readonly charge: bigint;
  readonly tip: bigint;
}
/** What the shop gets. Null: this code can't be paid like that. */
export function partsOf(
  code: { readonly amount: string | null; readonly charge: Charge | null; readonly asksTip: boolean },
  said: { readonly amount?: string | null | undefined; readonly tip?: string | null | undefined } = {},
): Parts | null {
  // A code that names its amount is paid exactly that.
  if (code.amount !== null && said.amount) return null;
  const bill = hundredths(code.amount ?? said.amount ?? '');
  const tip = said.tip ? hundredths(said.tip) : 0n;
  if (bill === null || tip === null || (tip > 0n && !code.asksTip)) return null;
  const { charge: adds } = code;
  // So many percent, up to a whole hundredth.
  const charge = !adds ? 0n : 'fixed' in adds ? hundredths(adds.fixed) : (bill * (hundredths(adds.percent) ?? 0n) + 9_999n) / 10_000n;
  return charge === null ? null : { bill, charge, tip };
}

/** The most that somebody pays above the bare rate, everything included, in hundredths of a percent. The owner's number. */
export const MOST_BPS = 200n;
const CENT = 10_000n;
/** In millionths of a dollar. `ours` is in `amount`. */
export interface Price {
  readonly amount: bigint;
  readonly ours: bigint;
}
/** `total` in hundredths of the shop's money, `perDollar` with 18 decimals. Never more than the limit above the rate, and the partner never gets too little. */
export function priceAbroad(total: bigint, perDollar: bigint): Price {
  const up = total * 10n ** 22n;
  // What the shop's money is worth at the bare rate, up to a millionth of a dollar.
  const worth = (up + perDollar - 1n) / perDollar;
  const most = (up * (10_000n + MOST_BPS)) / (perDollar * 10_000n);
  // Whole cents read better. Where the last cent doesn't fit under the limit any more, as for a cup of tea, it is the exact amount.
  const cents = (most / CENT) * CENT;
  const amount = cents >= worth ? cents : most > worth ? most : worth;
  return { amount, ours: amount - worth };
}

/** Everything somebody said yes to when they paid a shop abroad. Its hash is in what their wallet signs, so nobody can change a word of it afterwards. */
export interface Agreed {
  /** The whole code, as it was scanned. */
  readonly code: string;
  /** As the partner knows the shop, and not as the code calls it. */
  readonly shop: string;
  readonly currency: Abroad;
  /** In hundredths. The shop gets all three. */
  readonly parts: Parts;
  readonly rate: Rate;
  readonly price: Price;
}
/** One text for one agreement: the same facts always make the same one. */
export const agreedText = ({ code, shop, currency, parts, rate, price }: Agreed): string =>
  JSON.stringify({
    what: 'shop abroad 1',
    code,
    shop,
    currency,
    places: 2,
    ...{ bill: String(parts.bill), charge: String(parts.charge), tip: String(parts.tip) },
    ...{ dollars: String(price.amount), ours: String(price.ours) },
    rate: {
      ...{ perDollar: String(rate.perDollar), at: rate.at },
      from: rate.from.map((q) => ({ source: q.source, origin: q.origin, perDollar: String(q.perDollar), at: q.at })),
    },
  });
type Said = Readonly<Record<string, unknown>>;
const said = (value: unknown): Said => (value !== null && typeof value === 'object' ? (value as Said) : {});
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');
const whole = (value: unknown): bigint => (/^\d{1,40}$/.test(textOf(value)) ? BigInt(textOf(value)) : -1n);
/** Null: it isn't exactly such a text. */
export function readAgreed(text: string): Agreed | null {
  let all: Said;
  try {
    all = said(JSON.parse(text));
  } catch {
    return null;
  }
  const { rate: r, currency } = { rate: said(all.rate), currency: textOf(all.currency) };
  if (!isAbroad(currency)) return null;
  const agreed: Agreed = {
    code: textOf(all.code),
    shop: textOf(all.shop),
    currency,
    parts: { bill: whole(all.bill), charge: whole(all.charge), tip: whole(all.tip) },
    price: { amount: whole(all.dollars), ours: whole(all.ours) },
    rate: {
      perDollar: whole(r.perDollar),
      at: Number(r.at),
      from: (Array.isArray(r.from) ? r.from : [])
        .map(said)
        .map((q) => ({ source: textOf(q.source), origin: textOf(q.origin), perDollar: whole(q.perDollar), at: Number(q.at) })),
    },
  };
  return agreedText(agreed) === text ? agreed : null;
}
/** Why this agreement can't be kept to, whoever asks. Null: every figure in it follows from the code and the rate. */
export function wrongIn({ code, currency, parts, rate, price }: Agreed, now: number): 'code' | 'amount' | 'rate' | null {
  const read = readCode(code, now);
  if (!read.ok || read.shop.currency !== currency) return 'code';
  const { shop } = read;
  const may = partsOf(shop, { amount: shop.amount === null ? plain(parts.bill) : null, tip: parts.tip > 0n ? plain(parts.tip) : null });
  if (!may || may.bill !== parts.bill || may.charge !== parts.charge || may.tip !== parts.tip) return 'amount';
  // As it was at the moment it was taken.
  const again = judgeRate(rate.from, null, rate.at);
  if ('closed' in again || again.perDollar !== rate.perDollar || again.at !== rate.at) return 'rate';
  const costs = priceAbroad(totalOf(parts), rate.perDollar);
  return costs.amount === price.amount && costs.ours === price.ours ? null : 'amount';
}
export const totalOf = ({ bill, charge, tip }: Parts): bigint => bill + charge + tip;
/** Hundredths as they are written: 4550 is "45.50". */
export const plain = (minor: bigint): string => `${minor / 100n}.${String(minor % 100n).padStart(2, '0')}`;
