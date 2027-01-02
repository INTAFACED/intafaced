// @vitest-environment happy-dom
/** The marks on the time axis: where they stand, and what a press on one says. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { Known, Live, Market, Plug } from '../../plug.ts';
import type { BigDate, BigDates } from '../../plug/big-dates.ts';
import { Dates, spotsOf, type Axis } from './dates.tsx';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const NOW = Date.parse('2027-01-13T11:25:00Z'),
  HOUR = 3_600_000;
const cpi: BigDate = { kind: 'cpi', at: NOW + 125 * 60_000, source: 'omb', was: null, gone: false },
  fed: BigDate = { kind: 'fed', at: NOW - 5 * HOUR, source: 'fed', was: NOW - 29 * HOUR, gone: false },
  oil: BigDate = { kind: 'oil', at: NOW - 2 * HOUR, source: 'eia', was: null, gone: false };
const all: BigDates = {
  dates: [fed, oil, cpi],
  sources: [
    { id: 'fed', name: 'Federal Reserve', url: 'https://fed.example', state: 'read', readAt: NOW, yearly: false, until: NOW },
    { id: 'omb', name: 'US budget office', url: 'https://omb.example', state: 'read', readAt: NOW, yearly: true, until: NOW },
  ],
};
/** Ten pixels an hour, and now stands at 500 of 510. */
const axis: Axis = { view: { read: () => 0, watch: () => () => {} }, xAt: (t) => 500 + ((t - NOW) / HOUR) * 10, plotWidth: 510 };
const live = <T,>(value: T): Live<T> => {
  const now: Known<T> = { is: 'known', value, at: NOW };
  return { read: () => now, watch: () => () => {} };
};
const BTC = { id: 'BTC-PERP', base: 'BTC', group: 'crypto' } as Market;
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});
const draw = async (plug: Partial<Plug>): Promise<HTMLElement> => {
  vi.useFakeTimers({ now: NOW });
  const host = document.body.appendChild(document.createElement('div'));
  await act(async () => createRoot(host).render(<Dates plug={plug as Plug} m={BTC} stage={axis} names />));
  return host;
};
const press = (el: Element | null | undefined) => act(async () => (el as HTMLElement).click());

it('two that would lie on each other are one mark, and none stands outside the chart', () => {
  const near = { ...cpi, at: fed.at + 60_000 };
  expect(spotsOf([fed, near], axis, 18).map(({ of }) => of.length)).toEqual([2]);
  expect(spotsOf([{ ...fed, at: NOW - 60 * HOUR }, cpi], axis, 18)).toEqual([]);
});
it('a press says what it was, that it was moved, and who publishes it', async () => {
  const host = await draw({ dates: live(all) });
  const marks = [...host.querySelectorAll('.mark')];
  // The oil stocks of America are no date of bitcoin.
  expect(marks.map((one) => one.getAttribute('aria-label'))).toEqual([expect.stringMatching(/^Fed rate decision, Wed 13 Jan, \d\d:25$/)]);
  await press(marks[0]);
  expect(host.querySelector('.card')?.textContent).toMatch(
    /^Fed rate decisionWed 13 Jan, \d\d:25 · 5 h agoMoved from Tue 12 Jan, \d\d:25Federal Reserve$/,
  );
  await act(async () => marks[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(host.querySelector('.card')).toBeNull();
});
it('one that comes within a day and lies beyond the candles stands in the corner, with what is left', async () => {
  const host = await draw({ dates: live(all) });
  const next = host.querySelector('.next');
  expect(next?.textContent).toBe('CPI 2 h 5 min');
  await press(next);
  expect(host.querySelector('.card')?.textContent).toContain('A later move doesn’t show here');
  expect(host.querySelector<HTMLAnchorElement>('.card a')?.href).toBe('https://www.bls.gov/schedule/news_release/cpi.htm');
});
it('nothing stands there while a trade is played back, or where nobody publishes dates', async () => {
  expect((await draw({ dates: live(all), replayAt: NOW })).querySelector('.bigDates')).toBeNull();
  expect((await draw({ dates: live<BigDates | null>(null) })).querySelector('.bigDates')).toBeNull();
});
