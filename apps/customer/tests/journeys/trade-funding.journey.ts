import { describe, expect, it } from 'vitest';
import { QUOTE, SYMBOL, balance, draft, orderOf, reviewAndPlace } from './desk';
import { fund, ledgerAvailable, newCustomer } from './stack';

describe('pro trader: funding', () => {
  it('shows a deposit on the desk exactly as the ledger holds it, and a replayed deposit adds nothing', async () => {
    const person = await newCustomer();
    expect((await balance(person.trade, QUOTE)).total).toBe('0');

    await fund(person.userId, QUOTE, '500');
    expect(await ledgerAvailable(person.userId, QUOTE)).toBe('500');
    expect(await balance(person.trade, QUOTE)).toMatchObject({ free: '500', used: '0', total: '500' });

    await fund(person.userId, QUOTE, '500');
    expect(await ledgerAvailable(person.userId, QUOTE)).toBe('500');

    const { placed } = await reviewAndPlace(person.trade, draft({ price: '80', amount: '0.1' }));
    orderOf(placed);
    expect((await balance(person.trade, QUOTE)).total).toBe('500');
    expect(Number((await balance(person.trade, QUOTE)).used)).toBeGreaterThan(0);
    const cancelled = await person.trade.cancelAll(SYMBOL);
    expect(cancelled.ok).toBe(true);
  });
});
