// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../base/still.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { ReviewRun } from './assistant-review.tsx';

import type { LabPart, LabTest } from '../../plug/lab.ts';
import type { AssistantInbox, AssistantJob } from '../../plug/person.ts';
import type { Plug } from '../../plug.ts';
import type { AlonePart } from '../../plug/alone.ts';
const partial = <T,>(value: Partial<T>): T => value as T;

it('shows both results and waits for a second press before the owner accepts a loss', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  const start = vi.fn(async () => ({ is: 'trades' as const, id: 'job' }));
  const common = { from: '2026-12-01', to: '2026-12-02', realCosts: true };
  const checked: AssistantJob['checked'] = [
    { ...common, testId: 'first', kind: 'try', net: '40', trades: 12, verdict: 'nothing_against_it', fallPercent: '2' },
    { ...common, testId: 'last', kind: 'final', net: '-85', trades: 9, verdict: 'failed_held_back', fallPercent: '12' },
  ];
  const decide = vi.fn(async ({ action }: { action: string }) => ({
    ok: true as const,
    job: partial<AssistantJob>({ id: 'job', checked, ...(action === 'review_run' ? { reviewedTest: 'first' } : {}) }),
  }));
  const live = still({
    is: 'known' as const,
    at: Date.now(),
    value: partial<LabTest>({
      id: 'first',
      coin: 'BTC',
      step: '1h',
      asRun: { open: [], stop: '2', target: null, each: '50' },
      state: { is: 'done', result: partial<import('../../plug/lab.ts').LabResult>({}) },
      says: [],
      name: 'Test',
    }),
  });
  const props: ComponentProps<typeof ReviewRun> = {
    job: partial<AssistantJob>({ id: 'job', state: 'open', proposals: [] }),
    testId: 'first',
    inbox: partial<AssistantInbox>({ decide }),
    lab: partial<LabPart>({ test: () => live }),
    idea: {
      tool: 'test',
      fast: 20,
      slow: 50,
      days: 90,
      rule: 'ema_cross',
      market: 'BTC',
      interval: '1h',
      money: '200',
      order: '50',
      stopPercent: '2',
    },
    limits: {
      tool: 'prepare_run',
      until: new Date(Date.now() + 60000).toISOString(),
      totalLoss: '10',
      dailyLoss: '5',
      maxLeverage: '1',
      maxOpen: '200',
      ordersPerMinute: 2,
    },
  };
  const press = () => act(async () => el.querySelector('button')!.click());
  try {
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug: partial<Plug>({ alone: partial<AlonePart>({ start }) }) })}>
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
