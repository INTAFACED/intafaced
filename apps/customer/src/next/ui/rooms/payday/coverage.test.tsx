// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { Plug, Trade } from '../../../plug.ts';
import type { Drawn } from '../../../plug/money.ts';
import { still } from '../../../base/still.ts';
import { HouseIs, type House } from '../../columns/kit.tsx';
import History from './history.tsx';
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(fields: Partial<T>): T => fields as T;
const day = 86400000,
  today = Date.parse('2026-12-31T00:00:00Z');
const live = <T,>(value: T) => still({ is: 'known', value, at: today });
const trade = (days: number, result: string) =>
  partial<Trade>({ market: 'BTC', openedAt: today - days * day - 5000, closedAt: today - days * day, result });
async function read(missing: number[], opts: { old?: boolean; unread?: boolean; uncounted?: string } = {}) {
  vi.setSystemTime(today + 12 * 3600000);
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  const book = partial<Drawn>({
    trades: [trade(50, '20000'), trade(20, '400'), trade(10, '600')],
    gaps: [],
    untold: missing.map((at) => ({ market: 'ETH', at })),
    ...(opts.uncounted ? { uncounted: opts.uncounted } : {}),
  });
  const plug = partial<Plug>({
    markets: live([]),
    positions: opts.old ? still({ is: 'old', value: [], at: today }) : live([]),
    fills: opts.unread ? still<never>({ is: 'unknown', why: 'unread' }) : live([]),
    seen: partial<NonNullable<Plug['seen']>>({ activity: live(book) }),
  });
  try {
    await act(async () =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <History inline close={() => {}} />
        </HouseIs.Provider>,
      ),
    );
    return { text: el.textContent, answer: el.querySelector('.pd-verdict')?.textContent };
  } finally {
    act(() => root.unmount());
    el.remove();
    vi.useRealTimers();
  }
}
it('starts again on the first complete UTC day after the last gap, counting neither earlier wins nor a speculative payday', async () => {
  const { text, answer } = await read([today - 110 * day, today - 27 * day + 1, today - 44 * day, today + 100]);
  expect(text).toContain('5 December');
  expect(answer).toContain('26 days');
  expect(answer).toContain('$1,000');
  expect(answer).not.toContain('$21,000');
  expect(answer).toContain('no payday');
  expect(text).toContain('unknown opening time');
});
it('does not let an older gap shorten the 90-day replay', async () => {
  const { answer } = await read([today - 91 * day]);
  expect(answer).toContain('90 days');
  expect(answer).toContain('$21,000');
});
it('does not invent a full period, a result or a date when nothing reliable remains', async () => {
  expect((await read([today - day])).text).toContain('No complete day');
  expect((await read([Number.NaN])).answer).toBeUndefined();
  expect((await read([], { uncounted: 'A trade has no result.' })).text).toContain('A trade has no result.');
});
it('explains an old position and a failed fill read separately from loading trades', async () => {
  const old = await read([], { old: true });
  expect(old.text).toContain('Refreshing open positions');
  expect(old.answer).toBeUndefined();
  const unread = await read([], { unread: true });
  expect(unread.text).toContain('Couldn’t read fills');
  expect(unread.answer).toBeUndefined();
});
