/** Paying a shop in another country: our service reads the code and says the price, and the wallet signs that price and no other. */
import {
  ABROAD_CODES,
  ABROAD_PAY,
  ABROAD_PRICE,
  ABROAD_SHOP,
  SPENDS_LIST,
  type AbroadPrice,
  type Spend,
} from '@intafaced/personal-pay-contract';
import { MOVED_READ, type MovedFor } from '@intafaced/get-paid-contract';
import { hundredths, readAgreed, totalOf, wrongIn } from '@intafaced/rail-kit';
import type { ApiResult } from '../../../../shared/api';
import type { AbroadPaid, AbroadPart, AbroadSaid, PayPart, UnderWay } from '../../../plug/rooms/pay.ts';
import { press } from '../../pay/asked.ts';
import { asksPay, createSpends, type SpendDeps } from '../../pay/spend.ts';
import { ofUnits, units } from '../../pay/may-sign.ts';

const WHY: Readonly<Record<string, string>> = {
  shops_closed: 'Shops abroad can’t be paid right now. Nothing was paid. Pay another way.',
  shop_unknown: 'This shop can’t be paid here. Nothing was paid.',
  amount_wrong: 'This code can’t be paid with that amount. Nothing was paid.',
  rate_closed: 'There is no rate we can rely on right now. Nothing was paid. Pay another way.',
  price_over: 'The price has changed. Look at the new one. Nothing was paid.',
  bill_paid: 'This bill has already been paid. Nothing was sent.',
  spends_unset: 'Shops abroad can’t be paid right now. Nothing was paid. Pay another way.',
};
/** A sure no, in words for whoever pays. */
export class AbroadNo extends Error {
  override name = 'AbroadNo';
}
const sure = <T>(r: ApiResult<T>): T => {
  if (r.ok) return r.data;
  const why = WHY[/^personal_pay\.(.+)$/.exec(r.code ?? '')?.[1] ?? ''];
  throw new AbroadNo(why ?? 'This can’t be reached right now. Nothing was paid. Try again in a moment.');
};
/** Whether the text that is signed is the price they read: for this code, with their tip, at the rate that is in it, and with every figure worked out again. */
const agrees =
  ({ code, tip }: AbroadSaid, price: AbroadPrice) =>
  (text: string): boolean => {
    const is = readAgreed(text);
    return (
      is !== null &&
      is.code === code &&
      totalOf(is.parts) === hundredths(price.total) &&
      is.parts.tip === (hundredths(tip ?? '') ?? 0n) &&
      is.price.amount === units(price.amount) &&
      is.price.ours === units(price.ours) &&
      is.rate.at === price.rateAt &&
      wrongIn(is, Date.now()) === null
    );
  };
/** Said only while it is neither paid nor back: then the payment itself says everything. */
const straightOf = ({ straight, state }: Spend): Pick<AbroadPaid, 'straight'> =>
  straight && state === 'held'
    ? { straight: { dollars: straight.dollars, backBy: straight.backBy === null ? null : Date.parse(straight.backBy) } }
    : {};
const paidOf = (one: Spend): AbroadPaid => {
  const { way, state, final, amount, agreed, refunded, payee, title, createdAt, fromSavings, sharedBy } = one;
  const said = readAgreed(agreed);
  return {
    ...{ way, state, final, amount, refunded, shop: payee, total: title, at: Date.parse(createdAt) },
    ...straightOf(one),
    ours: said && ofUnits(said.price.ours),
    ...(fromSavings !== undefined && { savings: fromSavings }),
    ...(sharedBy !== undefined && { sharedBy }),
  };
};
/** The shops and the invoices a wallet or a card paid last, in Indonesia and at our own till too. What was never signed or never left isn't one of them. */
export const shopsIn = (spends: readonly Spend[]): readonly (AbroadPaid & { readonly id: string })[] =>
  spends
    .filter(
      ({ way, state }) =>
        (way === 'card' || way === 'bill' || way === 'shop' || way === 'pass' || way.startsWith('shop-')) &&
        state !== 'to_sign' &&
        state !== 'missed',
    )
    .map((one) => ({ id: one.id, ...paidOf(one) }));
/** A sale at our own till that was paid from their own wallet. What goes back of one with somebody else's card is the owner's to know. */
const canComeBack = ({ way, state, sharedBy }: Pick<AbroadPaid, 'way' | 'state' | 'sharedBy'>): boolean =>
  (way === 'card' || way === 'till') && state === 'paid' && sharedBy === undefined;
/** With what came back of it, out of the record that names the refund in Activity. The sale there has the number of the payment here. */
export const withBacks = <T extends AbroadPaid>(one: T, id: string, moved: readonly MovedFor[] | null): T =>
  canComeBack(one)
    ? {
        ...one,
        backs:
          moved &&
          moved
            .flatMap(({ back }) => (back?.of === id ? [{ amount: back.amount, at: Date.parse(back.at) }] : []))
            .sort((a, b) => a.at - b.at),
      }
    : one;
/** What they bought at our own till straight from their wallet: no card knows of it, so it stands only in the record behind Activity. */
export const soldTo = (moved: readonly MovedFor[]): readonly (AbroadPaid & { readonly id: string })[] =>
  moved.flatMap(({ paid, who, for: what }) => {
    if (!paid) return [];
    const { id, amount, final } = paid,
      one = { way: 'till', state: 'paid', ours: null, refunded: '0', shop: who ?? what, total: what, at: Date.parse(paid.at) } as const;
    return [withBacks({ ...one, id, amount, final }, id, moved)];
  });
/** What somebody signed and that can still leave, be paid or come back. */
export const underWayIn = (spends: readonly Spend[]): readonly UnderWay[] =>
  spends.flatMap((one) => {
    const { id, payee, amount, state, until } = one;
    return state === 'sending' || state === 'held' || state === 'unclear'
      ? [{ id, payee, amount, state, until: until === null ? null : Date.parse(until), ...straightOf(one) }]
      : [];
  });
export function abroadPay(deps: SpendDeps): AbroadPart & Pick<PayPart, 'underWay'> {
  const ask = asksPay(deps.api),
    spends = createSpends(deps, ask),
    all = async (): Promise<readonly Spend[]> => {
      const r = await ask(SPENDS_LIST);
      // Where nobody can pay from a wallet, nobody did.
      return !r.ok && r.code === 'personal_pay.spends_unset' ? [] : sure(r).spends;
    },
    /** Null: nobody can say right now. That is never taken for "nothing came back". */
    moved = async (): Promise<readonly MovedFor[] | null> => {
      const { path, output, method } = MOVED_READ,
        r = await deps.api().scopedRest('get-paid', path, output, { method });
      // Where there is no till, nobody paid at one.
      return r.ok ? r.data.moved : r.code === 'edge.upstream_unwired' ? [] : null;
    };
  return {
    shop: async (code) => sure(await ask(ABROAD_SHOP, {}, { code })).shop,
    price: async ({ code, amount, tip }) => sure(await ask(ABROAD_PRICE, {}, { code, amount, tip })),
    pay: (id, { shop, savings, ...said }, price) =>
      press(deps, async (one) => {
        const { code, amount, tip } = said;
        sure(await ask(ABROAD_PAY, {}, { id, code, amount, tip, dollars: price.amount, rateAt: price.rateAt }));
        const done = await spends.sign(
          id,
          { amount: price.amount, ours: price.ours, payee: shop, savings, fits: agrees(said, price) },
          one,
        );
        if ('refused' in done) throw new AbroadNo(done.words);
      }),
    async look(id) {
      const is = await spends.read(id);
      if (!is.ok && (is.code === 'personal_pay.not_found' || is.code === 'personal_pay.spends_unset')) {
        const known = await moved();
        // Nobody may hear "nothing was paid" because one of the two lists is silent.
        if (known === null) throw new Error('No answer from the till.');
        return soldTo(known).find((one) => one.id === id) ?? null;
      }
      if (!is.ok) throw new Error('No answer from the payments.');
      const one = paidOf(is.data);
      return canComeBack(one) ? withBacks(one, id, await moved()) : one;
    },
    async lately() {
      const [spent, known] = await Promise.all([all(), moved()]);
      return { paid: [...shopsIn(spent).map((one) => withBacks(one, one.id, known)), ...soldTo(known ?? [])], lost: known === null };
    },
    underWay: async () => underWayIn(await all()),
    // None is an answer too: then nothing of this is shown.
    codes: async () => sure(await ask(ABROAD_CODES)).codes,
  };
}
