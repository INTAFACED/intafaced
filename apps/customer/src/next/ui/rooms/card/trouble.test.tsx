// @vitest-environment happy-dom
import { act, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../../base/known.ts';
import type { Plug } from '../../../plug.ts';
import type { Letters } from '../../../plug/letters.ts';
import type { Devices, PersonHere, Standing } from '../../../plug/person.ts';
import { HouseIs, type House } from '../../columns/kit.tsx';
import type { Bought, CardsNow } from './state.ts';
import { Refused } from './parts.tsx';
import { MoneyBack, PhoneToo, letterOf } from './trouble.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(of: Partial<T>): T => of as T,
  known = <T,>(value: T) => still({ is: 'known' as const, value, at: 1 });
const one = partial<Bought>({
  id: 'p-1',
  shop: 'Corner café',
  at: Date.parse('2026-12-31T09:05:00Z'),
  amount: '4.5',
  state: 'collected',
  until: Date.now() + 86_400_000,
});
function draw(person: Partial<PersonHere>) {
  const host = document.body.appendChild(document.createElement('div')),
    root = createRoot(host),
    leave = vi.fn(),
    now = partial<CardsNow>({ card: partial<NonNullable<CardsNow['card']>>({ panTail: '4821' }) }),
    press = (words: string) => act(async () => [...host.querySelectorAll('button')].find((x) => x.textContent === words)!.click()),
    show = (page: JSX.Element) =>
      act(() =>
        root.render(
          <HouseIs.Provider value={partial<House>({ plug: partial<Plug>({ person: partial<PersonHere>(person) }), leave })}>
            {page}
          </HouseIs.Provider>,
        ),
      );
  return { host, leave, now, press, show, close: () => (act(() => root.unmount()), host.remove()) };
}
type Device = Devices['list'][number];
const device = (id: string, name: string, more: Partial<Device> = {}): Device =>
  partial<Device>({ id, name, here: false, signedIn: true, ...more });

it('beside a lost card it signs out the other device and freezes everything, each where that is confirmed', async () => {
  const list = [device('a', 'Chrome on Mac', { here: true }), device('b', 'iPhone'), device('c', 'Old iPad', { signedIn: false })],
    x = draw({ devices: known(partial<Devices>({ list })), standing: known(partial<Standing>({ is: 'open' })) });
  x.show(<PhoneToo />);
  await x.press('Sign out iPhone');
  expect(x.leave).toHaveBeenLastCalledWith({ room: 'account', part: 'others' });
  await x.press('Freeze everything');
  expect(x.leave).toHaveBeenLastCalledWith({ room: 'account', part: 'freeze' });
  x.close();
});
it('asks for the money back with everything about the purchase, says that it arrived only when it did, and stays silent after the last day', async () => {
  const write = vi.fn().mockResolvedValueOnce({ result: 'refused', words: 'Not now.' }).mockResolvedValue({ result: 'done', id: 'l' }),
    x = draw({ letters: partial<Letters>({ write }) });
  x.show(<MoneyBack one={one} now={x.now} />);
  await x.press('Get my money back');
  expect(x.host.textContent).toContain('Ask Corner café first.');
  const box = x.host.querySelector('textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, 'It never came.');
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await x.press('Send it to us');
  expect(x.host.querySelector('[role=alert]')?.textContent).toBe('Not now.');
  expect(x.host.querySelector('textarea')!.value).toBe('It never came.');
  await x.press('Send it to us');
  expect(write).toHaveBeenLastCalledWith('money', letterOf(one, '4821', 'It never came.'));
  expect(letterOf(one, '4821', 'It never came.')).toMatch(/Corner café, \$4\.50, .*\nCard •• 4821\. Purchase p-1\.\nIt never came\.$/);
  expect(x.host.textContent).toContain('We have it.');
  x.show(<MoneyBack one={{ ...one, until: null }} now={x.now} />);
  expect(x.host.textContent).toBe('');
  x.close();
});
// Catches: "Add money" over a refusal whose money has come since, and "enough" from a figure read before the refusal.
it.each([
  ['100', 60_000, 'There is enough in Spending now.', false],
  ['4.49', 60_000, 'There wasn’t enough in Spending.', true],
  [null, 60_000, 'There wasn’t enough in Spending.', true],
  ['100', 1_000, 'There wasn’t enough in Spending.', true],
])('a purchase refused for too little, with %s to spend %s ms later, says: %s', (available, ago, words, adds) => {
  const x = draw({}),
    no = partial<Bought>({ ...one, state: 'refused', says: 'There wasn’t enough in Spending.', repair: 'fund', at: Date.now() - ago }),
    now = partial<CardsNow>({
      card: partial<NonNullable<CardsNow['card']>>({ status: 'active' }),
      report: partial<NonNullable<CardsNow['report']>>({ available }),
      bought: [no],
    });
  x.show(<Refused now={now} />);
  expect(x.host.textContent).toContain(words);
  expect([...x.host.querySelectorAll('button')].some((b) => b.textContent === 'Add money')).toBe(adds);
  x.close();
});
