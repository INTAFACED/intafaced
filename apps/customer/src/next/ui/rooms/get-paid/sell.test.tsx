// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../../base/known.ts';
import type { GetPaidPart, Morning, Offer } from '../../../plug/rooms/get-paid.ts';
import { HouseIs } from '../../columns/kit.tsx';
import { Room } from './room.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(fields: Partial<T>): T => fields as T;

function draw() {
  const host = document.createElement('div'),
    root = createRoot(host),
    make = vi.fn<GetPaidPart['make']>(async () => ({ done: partial<Offer>({ id: 'o1' }) })),
    engine = partial<GetPaidPart>({
      user: { read: () => 'sam', watch: () => () => undefined },
      morning: still({
        is: 'known' as const,
        value: partial<Morning>({ buys: [], offers: [], came: [], needs: [], short: [], more: 0 }),
        at: 1,
      }),
      make,
    });
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<ComponentProps<typeof HouseIs.Provider>['value']>({ plug: partial({}) })}>
        <Room
          engine={engine}
          at=""
          to={vi.fn()}
          door={vi.fn()}
          Box={({ children }) => <section>{children}</section>}
          Hold={({ children }) => <button type="button">{children}</button>}
          trade={vi.fn()}
          money={vi.fn()}
          spends
          has={() => false}
          go={vi.fn()}
        />
      </HouseIs.Provider>,
    ),
  );
  const line = host.querySelector('input')!,
    button = (words: string) => [...host.querySelectorAll('button')].find((b) => b.textContent!.includes(words));
  return {
    host,
    make,
    button,
    type: (text: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(line, text);
        line.dispatchEvent(new Event('input', { bubbles: true }));
      }),
    press: (words: string) => act(async () => button(words)!.click()),
    send: () => act(async () => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))),
    close: () => act(() => root.unmount()),
  };
}

// Catches: a link for $2 a week where somebody sells two hours a week for $50.
it('a line with two prices in it makes no link before one of them is pressed', async () => {
  const { host, make, button, type, press, send, close } = draw();
  type('2 a week coaching 50');
  expect(host.textContent).toContain('Which is the price?');
  expect(button('Create link')).toBeUndefined();
  await send();
  expect(make).not.toHaveBeenCalled();
  await press('$50 a week');
  const said = host.querySelector('.gr-said')!.textContent;
  expect(said).toContain('2 a week coaching');
  expect(said).toContain('$50 a week per member, until canceled');
  await send();
  expect(make).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ title: '2 a week coaching', amount: '50', kind: 'member', every: 'week' }),
  );
  close();
});
it('another letter, and what was pressed no longer holds', async () => {
  const { host, button, type, press, close } = draw();
  type('2 a week coaching 50');
  await press('$50 one-time');
  expect(button('Create link')!.disabled).toBe(false);
  type('2 a week coaching 500');
  expect(button('Create link')).toBeUndefined();
  expect(host.textContent).toContain('Which is the price?');
  close();
});

// Catches: a promise of free days that stands in the name only, and a link that charges everybody at once.
it('free days that are written into the line are really given, and said before the link is made', async () => {
  const { host, make, type, send, close } = draw();
  type('Trading group 50 a month, 7 days free');
  expect(host.querySelector('.gr-said b')!.textContent).toBe('Trading group');
  expect(host.querySelector('.gr-said small')!.textContent).toBe('7 days free, then $50 a month per member, until canceled');
  await send();
  expect(make).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ title: 'Trading group', amount: '50', kind: 'member', every: 'month', freeDays: 7 }),
  );
  close();
});
