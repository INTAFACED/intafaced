import { describe, expect, it } from 'vitest';
import { BANK_CUSTOMER_BALANCES, BANK_CUSTOMER_ENTRIES, BANK_CUSTOMER_ENTRIES_CHECK, DESKS, allReads } from './catalog';

describe('the desks cover what the product order asks for', () => {
  it('bank: the customer balances lookup is a section action, so nothing about a customer is read with the page', () => {
    const section = DESKS.bank.sections.find((s) => s.id === 'customer-balances')!;
    expect(section.sectionAction).toBe('bank.customer.balances');
    expect(section.reads).toEqual([]);
    expect(allReads(DESKS.bank).map((r) => r.procedure)).not.toContain('ops.customerBalances');
    expect(BANK_CUSTOMER_BALANCES.procedure).toBe('ops.customerBalances');
    expect(BANK_CUSTOMER_ENTRIES.procedure).toBe(BANK_CUSTOMER_ENTRIES_CHECK.procedure);
    expect(BANK_CUSTOMER_ENTRIES.input).toBeUndefined();
  });
});
