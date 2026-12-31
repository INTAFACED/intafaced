// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { BankPart, BankPlan } from '../../../plug/rooms/bank.ts';
import type { PayPart } from '../../../plug/rooms/pay.ts';
import { HouseIs, type House } from '../../columns/kit.tsx';
import { Invoice } from './invoice.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('../../glass/hold.tsx', () => ({
  Hold: ({ go, off, children }: { go(): void; off: boolean; children: ReactNode }) => (
    <button type="button" disabled={off} onClick={go}>
      {children}
    </button>
  ),
}));

it.each(['now', 'later'])('keeps the review after a refused invoice for %s without promising a transfer', async (when) => {
  const original = 'From: Test Apartment\nAccount: 0000000001\nTotal: USD 160.00\nDue: 2099-01-15\nReference: WATER-9';
  const words = when === 'now' ? 'You have $151.00 free. Nothing was sent.' : 'This is over the limit. Nothing was sent.';
  const schedule = vi.fn(async (_plan: BankPlan) => {
    throw Object.assign(new Error(words), { name: 'BankRefusal' });
  });
  const bank: Partial<BankPart> = {
    home: async () => ({
      directory: [{ name: 'Test Apartment', account: '0000000001', country: 'US', bank: '000000000', currency: 'USD' }],
      payees: [],
      invoices: [],
      orders: [],
      receiving: null,
    }),
    save: async () => ({ match: 'exact', id: 'apartment' }),
    quote: async (payee, minor) => ({
      payee,
      minor,
      fee: '0',
      debit: minor,
      currency: 'USD',
      preview: { atMs: String(Date.now()), perDollar: '100', nowLeft: '200', dayLeft: '1000' },
    }),
    schedule,
  };
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const press = async (label: string) => {
    const button = [...host.querySelectorAll('button')].find((node) => node.textContent === label);
    if (!button || button.disabled) throw new Error(label);
    await act(async () => button.click());
  };
  try {
    await act(async () =>
      root.render(
        <HouseIs.Provider value={{ plug: {} } as House}>
          <Invoice id="new" engine={{ bank } as PayPart} back={() => undefined} />
        </HouseIs.Provider>,
      ),
    );
    const box = host.querySelector('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, original);
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await press('Check account with bank');
    if (when === 'later') await press('Set aside until due day');
    const button = when === 'now' ? 'Hold to pay' : 'Hold to set aside';
    const before = Date.now();
    await press(button);
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(words);
    expect(host.textContent).toContain('Check the transfer');
    expect(host.querySelector('textarea')?.value).toBe(original);
    expect(host.textContent).not.toContain('Leaves ');
    expect(host.textContent).not.toContain('$1 =');
    await press('Check account with bank');
    expect(host.textContent).toContain(button);
    expect(schedule).toHaveBeenCalledTimes(1);
    const [plan] = schedule.mock.calls[0]!;
    expect(plan.invoiceDueDay).toBe('2099-01-15');
    if (when === 'later') expect(plan.firstMs).toBe(String(new Date('2099-01-15T00:00:00').getTime()));
    else {
      expect(Number(plan.firstMs)).toBeGreaterThanOrEqual(before);
      expect(Number(plan.firstMs)).toBeLessThanOrEqual(Date.now());
    }
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});
