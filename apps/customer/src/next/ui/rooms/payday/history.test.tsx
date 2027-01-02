// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { it, expect, vi } from 'vitest';
import type { Plug, Trade } from '../../../plug.ts';
import type { Drawn } from '../../../plug/money.ts';
import { still } from '../../../base/still.ts';
import { HouseIs, type House } from '../../columns/kit.tsx';
import History from './history.tsx';
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T) => still({ is: 'known', value, at: Date.now() });
async function seeWeeks(el: HTMLElement) {
  const details = el.querySelector<HTMLDetailsElement>('details.pd-evidence')!;
  await act(async () => {
    details.querySelector('summary')!.click();
    expect(details.open).toBe(true);
    details.dispatchEvent(new Event('toggle'));
  });
}
it('shows both bill outcomes, clears them for a public reading and returns to my own trades', async () => {
  const el = document.createElement('div');
  document.body.append(el);
  const root = createRoot(el);
  vi.setSystemTime(new Date('2026-04-05T12:00:00Z'));
  const closedAt = Date.parse('2026-01-10T12:00:00Z');
  const plug = partial<Plug>({
    readPayHistory: vi.fn(),
    positions: live([]),
    fills: live([]),
    seen: partial<NonNullable<Plug['seen']>>({
      activity: live(
        partial<Drawn>({
          trades: [partial<Trade>({ openedAt: closedAt - 1, closedAt, result: '8000', market: 'BTC' })],
          gaps: [],
          untold: [],
        }),
      ),
    }),
  });
  const house = partial<House>({ plug });
  const close = vi.fn();
  try {
    await act(async () =>
      root.render(
        <HouseIs.Provider value={house}>
          <History close={close} />
        </HouseIs.Provider>,
      ),
    );
    expect(el.querySelector('.pd-verdict')?.textContent).toContain('Rent would have been $400 short on 1 April.');
    expect(el.querySelectorAll('select')).toHaveLength(0);
    expect([...el.querySelectorAll('input')].filter((input) => !input.closest('details'))).toHaveLength(1);
    expect(el.querySelector('details.pd-evidence')?.hasAttribute('open')).toBe(false);
    const bill = el.querySelector('.pd-cost input')!;
    await act(async () => el.querySelector<HTMLDetailsElement>('details.pd-options')!.querySelector('summary')!.click());
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(bill, '500');
      bill.dispatchEvent(new Event('input', { bubbles: true }));
      const cash = el.querySelectorAll('input')[3]!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(cash, '0');
      cash.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(el.textContent).not.toContain('Rent · first shortfall');
    await seeWeeks(el);
    expect(el.querySelector('.pd-verdict')?.textContent).toContain(
      'Rent would have been covered all 3 times. The closest was $500, on 1 April.',
    );
    expect(el.textContent).toContain('Rent · first shortfall');
    expect(el.textContent).toContain('With paydayNone');
    expect(el.textContent).toContain('$2,000.00');
    await act(async () => el.querySelectorAll('nav button')[1]!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(el.textContent).not.toContain('first shortfall');
    expect(plug.readPayHistory).not.toHaveBeenCalled();
    await act(async () => el.querySelectorAll('nav button')[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(el.textContent).toContain('What does your month cost?');
    expect(el.querySelector('.pd-verdict')?.textContent).toContain('Rent would have been $400 short on 1 April.');
    await act(async () => el.querySelector('header button')!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(close).toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
    el.remove();
  }
});
it('offers an example without trades and answers a short public history before the assumptions', async () => {
  vi.setSystemTime(new Date('2026-12-31T12:00:00Z'));
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  const closedAt = Date.parse('2026-12-10T12:00:00Z');
  const plug = partial<Plug>({
    readPayHistory: vi.fn(async () => ({
      from: Date.parse('2026-12-04T00:00:00Z'),
      trades: [
        { market: 'xyz:NVDA-PERP', openedAt: closedAt - 1, closedAt, result: '-16265.268191' },
        { market: 'BTC', openedAt: closedAt + 86400000, closedAt: closedAt + 86400001, result: '-15287.731809' },
      ],
      fills: [],
      open: [],
      withdrawals: [],
    })),
    positions: live([]),
    fills: live([]),
    markets: live([partial<import('../../../plug.ts').Market>({ id: 'xyz:NVDA-PERP', name: 'Nvidia', base: 'NVDA' })]),
    seen: partial<NonNullable<Plug['seen']>>({ activity: live(partial<Drawn>({ trades: [], gaps: [], untold: [] })) }),
  });
  try {
    await act(async () =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <History inline close={() => {}} />
        </HouseIs.Provider>,
      ),
    );
    expect(el.textContent).toContain('You haven’t closed a trade yet');
    await act(async () => [...el.querySelectorAll('button')].find((b) => b.textContent === 'Try an example')!.click());
    expect(el.textContent).toContain('made-up trades');
    expect(el.textContent).toContain('By 1 December, paydays would have added $600. Another $375 came later.');
    expect(el.querySelector('.pd-verdict')).not.toBeNull();
    await act(async () => el.querySelectorAll<HTMLButtonElement>('nav button')[1]!.click());
    const address = el.querySelector('form input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(address, '0x' + 'a'.repeat(40));
      address.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => el.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    const verdict = el.querySelector('.pd-verdict')?.textContent;
    expect(verdict).toContain('Rent wouldn’t have been covered.');
    expect(verdict).toContain('27 days');
    expect(verdict).toContain('they lost $31,553, so there was no payday.');
    await seeWeeks(el);
    expect(el.textContent).toContain('16,265.27');
    expect(verdict).toContain('at least $3,200');
    expect(el.textContent).toContain('Bill tested as due now');
    expect(el.textContent).toContain('Nvidia');
    expect(el.textContent).not.toMatch(/NVDA-PERP|16,265\.268191|No bill fell due/);
    expect(el.querySelector('select')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
    el.remove();
  }
});

it('keeps an example open while the owner’s trades arrive, then shows the latest answer on close', async () => {
  vi.setSystemTime(new Date('2026-12-31T12:00:00Z'));
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  const draw = async (ready: boolean) => {
    const plug = partial<Plug>({
      positions: live([]),
      fills: live([]),
      ...(ready
        ? { seen: partial<NonNullable<Plug['seen']>>({ activity: live(partial<Drawn>({ trades: [], gaps: [], untold: [] })) }) }
        : {}),
    });
    await act(async () =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <History inline close={() => {}} />
        </HouseIs.Provider>,
      ),
    );
  };
  try {
    await draw(false);
    expect(el.textContent).toContain('Waiting for your trades');
    await act(async () => el.querySelector('button')!.click());
    const cost = el.querySelector('.pd-cost input');
    expect(cost).not.toBeNull();
    await draw(true);
    expect(el.querySelector('.pd-cost input')).toBe(cost);
    expect(el.textContent).toContain('made-up trades');
    await act(async () => el.querySelector<HTMLButtonElement>('.pd-example button')!.click());
    expect(el.textContent).toContain('You haven’t closed a trade yet');
    expect(el.textContent).not.toContain('made-up trades');
  } finally {
    act(() => root.unmount());
    el.remove();
    vi.useRealTimers();
  }
});

it('keeps an edited bill and weekly details through a refresh, hiding the old estimate until the new trades arrive', async () => {
  vi.setSystemTime(new Date('2026-04-05T12:00:00Z'));
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  const closedAt = Date.parse('2026-01-10T12:00:00Z');
  const draw = async (result?: string) => {
    const trades = result ? [partial<Trade>({ openedAt: closedAt - 1, closedAt, result, market: 'BTC' })] : [];
    const plug = partial<Plug>({
      positions: live([]),
      fills: live([]),
      ...(result ? { seen: partial<NonNullable<Plug['seen']>>({ activity: live(partial<Drawn>({ trades, gaps: [], untold: [] })) }) } : {}),
    });
    await act(async () =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <History inline close={() => {}} />
        </HouseIs.Provider>,
      ),
    );
  };
  try {
    await draw('8000');
    const cost = el.querySelector<HTMLInputElement>('.pd-cost input')!;
    cost.focus();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(cost, '2500');
      cost.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await seeWeeks(el);
    const answer = el.querySelector('.pd-verdict')!.textContent;
    expect(el.textContent).toContain('Weekly results and paydays');
    await draw();
    expect(el.textContent).toContain('Waiting for your trades');
    expect(el.querySelector('.pd-verdict')).toBeNull();
    expect(el.textContent).not.toContain('Weekly results and paydays');
    expect(el.querySelector('.pd-cost input')).toBe(cost);
    await draw('16000');
    expect(el.querySelector<HTMLInputElement>('.pd-cost input')!.value).toBe('2500');
    expect(el.querySelector<HTMLDetailsElement>('.pd-evidence')!.open).toBe(true);
    expect(el.textContent).toContain('Weekly results and paydays');
    expect(el.querySelector('.pd-verdict')!.textContent).not.toBe(answer);
  } finally {
    act(() => root.unmount());
    el.remove();
    vi.useRealTimers();
  }
});

it('names the tightest covered bill even when the last bill and closing cash look better', async () => {
  vi.setSystemTime(new Date('2026-12-31T12:00:00Z'));
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  const trades = ['2026-11-03', '2026-12-09'].map((day) => {
    const closedAt = Date.parse(day + 'T12:00:00Z');
    return partial<Trade>({ market: 'BTC', openedAt: closedAt - 1, closedAt, result: '3840' });
  });
  const plug = partial<Plug>({
    positions: live([]),
    fills: live([]),
    seen: partial<NonNullable<Plug['seen']>>({ activity: live(partial<Drawn>({ trades, gaps: [], untold: [] })) }),
  });
  try {
    await act(async () =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <History inline close={() => {}} />
        </HouseIs.Provider>,
      ),
    );
    const cash = el.querySelectorAll<HTMLInputElement>('.pd-options input')[2]!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(cash, '837.60');
      cash.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await seeWeeks(el);
    expect(el.textContent).toContain('$197.60');
    expect(el.querySelector('.pd-verdict h3')?.textContent).toBe(
      'Rent would have been covered both times. The closest was $37.60, on 1 November.',
    );
  } finally {
    act(() => root.unmount());
    el.remove();
    vi.useRealTimers();
  }
});
