// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { it, expect, vi } from 'vitest';
import { still } from '../../../base/still.ts';
import type { Plug } from '../../../plug.ts';
import type { PaydayPlan } from '../../../plug/payday.ts';
import { HouseIs, type House } from '../../columns/kit.tsx';
import { PracticePlan, billWords } from './plan.tsx';
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const rent = { name: 'Rent', amount: '50', id: 'r', dueAt: '2027-01-12T00:00:00Z', stage: 'reserved' as const, receipt: null };
it('never says a bill was paid without the bank receipt', () => {
  expect(billWords({ ...rent, stage: 'paid' })).not.toMatch(/Paid/);
  expect(billWords({ ...rent, stage: 'paid', receipt: 'r17' })).toContain('r17');
  expect(billWords({ ...rent, stage: 'checking' })).not.toMatch(/Reserved/);
});
it('requires a separate yes and keeps the same request after an unknown reply', async () => {
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  const editPayday = vi.fn(async () => false);
  const draw = async (weekly: boolean, mode: 'practice' | 'test') => {
    const plan: PaydayPlan = { weekly, rule: null, bills: [rent], moves: [] };
    const plug: Partial<Plug> = { mode, payPlan: still({ is: 'known', value: plan, at: Date.now() }), editPayday };
    await act(async () =>
      root.render(
        <HouseIs.Provider value={{ plug } as House}>
          <PracticePlan />
        </HouseIs.Provider>,
      ),
    );
  };
  const click = async (words: string) => act(async () => [...el.querySelectorAll('button')].find((b) => b.textContent === words)!.click());
  try {
    await draw(false, 'practice');
    expect(el.textContent).toBe('');
    await draw(true, 'test');
    expect(el.textContent).toBe('');
    await draw(true, 'practice');
    expect(el.textContent).toContain('Reserved in Spending');
    expect(el.textContent).not.toContain('Set my Friday');
    await click('Cancel bill');
    expect(editPayday).not.toHaveBeenCalled();
    await click('Confirm');
    await click('Confirm');
    expect(editPayday).toHaveBeenCalledTimes(2);
    expect(editPayday.mock.calls[0]).toEqual(editPayday.mock.calls[1]);
    expect(editPayday).toHaveBeenCalledWith({ kind: 'bill', action: 'cancel', id: 'r', name: 'Rent', amount: '50', dueAt: rent.dueAt });
  } finally {
    act(() => root.unmount());
    el.remove();
  }
});
