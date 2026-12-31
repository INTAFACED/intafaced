// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../base/still.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { ReviewRun } from './assistant-review.tsx';

it('shows both results and waits for a second press before the owner accepts a loss', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  const start = vi.fn(async () => ({ is: 'trades' }));
  const checked = [
    { testId: 'first', kind: 'try', net: '40', trades: 12, verdict: 'nothing_against_it', fallPercent: '2' },
    { testId: 'last', kind: 'final', net: '-85', trades: 9, verdict: 'failed_held_back', fallPercent: '12' },
  ];
  const decide = vi.fn(async ({ action }: { action: string }) => ({
    ok: true,
    job: { id: 'job', checked, ...(action === 'review_run' ? { reviewedTest: 'first' } : {}) },
  }));
  const live = still({
    is: 'known' as const,
    at: Date.now(),
    value: { id: 'first', coin: 'BTC', step: '1h', asRun: { open: [] }, state: { is: 'done' }, says: [], name: 'Test' },
  });
  const props = {
    job: { id: 'job', state: 'open', proposals: [] },
    testId: 'first',
    inbox: { decide },
    lab: { test: () => live },
    idea: { market: 'BTC', interval: '1h', money: '200', order: '50', stopPercent: '2' },
    limits: {
      until: new Date(Date.now() + 60000).toISOString(),
      totalLoss: '10',
      dailyLoss: '5',
      maxLeverage: '1',
      maxOpen: '200',
      ordersPerMinute: 2,
    },
  } as unknown as ComponentProps<typeof ReviewRun>;
  const press = () => act(async () => el.querySelector('button')!.click());
  try {
    act(() =>
      root.render(
        <HouseIs.Provider value={{ plug: { alone: { start } } } as unknown as House}>
          <ReviewRun {...props} />
        </HouseIs.Provider>,
      ),
    );
    await press();
    expect(decide.mock.calls.map(([v]) => v.action)).toEqual(['check_run']);
    expect(start).not.toHaveBeenCalled();
    expect(el.textContent).toContain('40 dollars after costs');
    expect(el.querySelector('[role=alert]')?.textContent).toContain('-85 dollars after costs');
    await press();
    expect(decide).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'review_run', acknowledged: ['last'] }));
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ accepts: 'failed_held_back' }), expect.any(Function));
  } finally {
    act(() => root.unmount());
    el.remove();
    vi.unstubAllGlobals();
  }
});
