import { BANK_CARDS_BILL, BANK_CARDS_PAY_BILL } from '@intafaced/contracts/bank-cards-2-procedures';
import type { CheckoutDeps } from './checkout-deps.ts';
import type { Terms, TillBill } from '../../plug/rooms/pay.ts';

type Deps = Pick<CheckoutDeps, 'userId' | 'moved'> & { api: () => Pick<ReturnType<CheckoutDeps['api']>, 'call'> };
/** Confirm once. If the bank accepted the bill but the answer got lost,
 * only read the same receipt. Never repeat a payment while waiting. */
export async function payAndFollow(
  { api, userId, moved }: Deps,
  terms: Terms,
  cardId: string,
  medium?: 'metal' | 'pass' | 'passReturn',
): Promise<TillBill> {
  const user = userId.read();
  const problem = () => new Error('Check your card activity. The test till hasn’t confirmed the result.');
  if (!user) throw problem();
  const { id, shop, minor, category } = terms;
  let last: TillBill | undefined;
  for (let n = 0; n <= 12; n++) {
    if (n) await new Promise<void>((resolve) => setTimeout(resolve, n < 3 ? 400 : 1000));
    if (userId.read() !== user) throw problem();
    const result = await (
      n
        ? api().call(BANK_CARDS_BILL, { id })
        : api().call(BANK_CARDS_PAY_BILL, { id, shop, category, minor, cardId, ...(medium ? { medium } : {}) })
    ).catch(() => null);
    if (userId.read() !== user) throw problem();
    if (!result?.ok) {
      if (!result || result.reason === 'uncertain' || result.reason === 'unreachable' || result.reason === 'invalid_response') continue;
      throw problem();
    }
    const bill = result.data;
    if (!bill.mine || bill.id !== id || bill.shop !== shop || bill.category !== category || bill.minor !== minor || bill.cardId !== cardId)
      throw problem();
    if (!last || last.state !== bill.state) moved();
    last = bill;
    if (bill.state !== 'checking') return bill;
  }
  if (!last) throw problem();
  return last;
}
