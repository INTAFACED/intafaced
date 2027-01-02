import { payAndFollow } from '../follow-bill.ts';
import { abroadPay } from './abroad.ts';
import { bankPay } from './bank.ts';
import { leftOpen } from './left-open.ts';
import { BANK_CARDS_OPEN_BILL, BANK_CARDS_BILL } from '@intafaced/contracts/bank-cards-2-procedures';
import { counter, identify } from './identify.ts';
import type { CheckoutDeps } from '../checkout-deps.ts';
import type { SpendDeps } from '../../pay/spend.ts';
import type { PayPart, TillBill } from '../../../plug/rooms/pay.ts';
import { createCard } from '../card/index.ts';
export function createPay(deps: CheckoutDeps & SpendDeps): PayPart {
  const { api, userId } = deps;
  async function ask(run: () => Promise<{ ok: false } | { ok: true; data: TillBill }>) {
    const user = userId.read();
    if (!user) throw new Error('Sign in first.');
    const answer = await run();
    if (!answer.ok || userId.read() !== user) throw new Error('No answer from the till.');
    return answer.data;
  }
  const card = createCard(deps),
    abroad = abroadPay(deps);
  return {
    card,
    bank: bankPay(deps),
    abroad,
    leftOpen: leftOpen(userId),
    underWay: abroad.underWay,
    identify: (text) => identify(text, location.origin),
    tillReady: card.tillReady,
    scan: counter.inspect,
    ways: (bill) => counter.bill(bill, Date.now()),
    open: (terms) => ask(() => api().call(BANK_CARDS_OPEN_BILL, terms)),
    look: (id) => ask(() => api().call(BANK_CARDS_BILL, { id })),
    confirm: (terms, cardId) => payAndFollow(deps, terms, cardId),
  };
}
