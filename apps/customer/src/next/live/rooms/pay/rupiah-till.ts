import { BANK_PAY_TILL, BANK_PAY_TILL_SALES } from '@intafaced/contracts/bank-pay-procedures';
import type { RupiahTill } from '../../../plug/rooms/till.ts';
import type { CheckoutDeps } from '../checkout-deps.ts';

/** Selling for rupiah. What comes in is the bank's to say, and nothing here knows what a customer paid with. */
export function rupiahTill({ api, userId }: Pick<CheckoutDeps, 'api' | 'userId'>): RupiahTill {
  /** An answer that comes after somebody else has signed in is thrown away. */
  async function asMe<T>(ask: () => Promise<T>): Promise<T> {
    const user = userId.read(),
      said = await ask();
    if (!user || userId.read() !== user) throw new Error('Open the till again for this account.');
    return said;
  }
  return {
    async sell(sale) {
      const made = await asMe(() => api().call(BANK_PAY_TILL, sale));
      if (made.ok) return;
      throw new Error(
        made.code === 'bank.account_frozen_self' || made.code === 'bank.security_locked'
          ? 'Your account is frozen, so no new code opens.'
          : 'No code yet. Press again: it stays one sale.',
      );
    },
    async day() {
      const read = await asMe(() => api().call(BANK_PAY_TILL_SALES, undefined));
      if (read.ok) return read.data;
      if (read.code === 'NOT_IMPLEMENTED') return null;
      throw new Error('The till can’t be read right now.');
    },
  };
}
