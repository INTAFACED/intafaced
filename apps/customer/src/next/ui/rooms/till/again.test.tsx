// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { still } from '../../../base/still.ts';
import type { Known, Plug } from '../../../plug.ts';
import type { Came, Morning } from '../../../plug/rooms/get-paid.ts';
import type { TillPart } from '../../../plug/rooms/till.ts';
import { soldBefore } from './again.tsx';
import { Counter } from './counter.tsx';
import { anyIn, Today, useToday } from './today.tsx';
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(fields: Partial<T>): T => fields as T;
const now = Date.now(),
  sold = (what: string, amount: string, more: Partial<Came> = {}): Came =>
    partial<Came>({
      id: what + amount,
      code: 'ABC123123123',
      kind: 'sale',
      for: what,
      amount,
      at: new Date(now).toISOString(),
      final: true,
      stray: false,
      back: '0',
      backComing: '0',
      left: amount,
      wallet: '0x1',
      ...more,
    });
const yesterday = new Date(now - 86_400_000).toISOString();
afterEach(() => document.body.replaceChildren());

it('names each thing at each price once, and never what was no sale', () => {
  expect(
    soldBefore([
      sold('Flat white', '4.5'),
      sold('flat white ', '4.50'),
      sold('Flat white', '5'),
      sold('Lost', '9', { stray: true }),
      sold('Course', '80', { kind: 'member' }),
      sold('Order 16', '19.9', { web: true }),
      sold('Odd', '1.234567'),
    ]),
  ).toEqual([
    { what: 'Flat white', amount: '4.50' },
    { what: 'Flat white', amount: '5.00' },
  ]);
  expect(soldBefore(Array.from({ length: 9 }, (_, n) => sold('Thing ' + n, '1')))).toHaveLength(6);
});

function engineOf(morning: Known<Morning>, make = vi.fn()): TillPart {
  return partial<TillPart>({
    owner: { read: () => 'alex', watch: () => () => {} },
    sales: partial<TillPart['sales']>({ morning: still(morning), doing: still({ is: 'known', value: null, at: now }), make }),
  });
}
const read = (came: readonly Came[], more = 0) => partial<Morning>({ came: [...came], more, since: yesterday });
async function draw(what: React.JSX.Element) {
  const el = document.body.appendChild(document.createElement('div'));
  await act(async () => createRoot(el).render(what));
  return el;
}
it('fills in the price and the name with one press, and makes the code only with the next', async () => {
  const make = vi.fn(async () => ({ done: { code: 'NEW123123123' } })),
    to = vi.fn(),
    engine = engineOf({ is: 'known', value: read([sold('Flat white', '4.5')]), at: now }, make);
  const el = await draw(<Counter plug={partial<Plug>({})} at="" engine={engine} to={to} door={() => {}} />);
  const press = (words: string) => act(async () => [...el.querySelectorAll('button')].find((b) => b.textContent.includes(words))!.click());
  await press('Flat white $4.50');
  expect([...el.querySelectorAll('input')].map((i) => i.value)).toEqual(['4.50', 'Flat white']);
  expect(make).not.toHaveBeenCalled();
  await press('Show code for $4.50');
  expect(make).toHaveBeenCalledWith(expect.objectContaining({ kind: 'sale', amount: '4.5', title: 'Flat white' }));
  expect(to).toHaveBeenCalledWith('sale/NEW123123123');
});

function Day({ engine }: { engine: TillPart }) {
  const day = useToday(engine);
  return day ? (
    <div data-any={anyIn(day)}>
      <Today day={day} to={() => {}} />
    </div>
  ) : (
    <p>unknown</p>
  );
}
it('says that nothing was sold only when it knows it, and that a day may miss a sale when the last read failed', async () => {
  const says = async (morning: Known<Morning>) => (await draw(<Day engine={engineOf(morning)} />)).textContent;
  expect(await says({ is: 'known', value: read([]), at: now })).toContain('Nothing sold yet.');
  expect(await says({ is: 'known', value: read([], 3), at: now })).toBe('unknown');
  expect(await says({ is: 'old', value: read([]), at: now, why: 'down' } as Known<Morning>)).toBe('unknown');
  expect(await says({ is: 'loading' } as Known<Morning>)).toBe('unknown');
  const old = await says({ is: 'old', value: read([sold('Flat white', '4.5')]), at: now, why: 'down' } as Known<Morning>);
  expect(old).toContain('1 sale');
  expect(old).toContain('Couldn’t check just now.');
  expect(await says({ is: 'known', value: read([sold('Flat white', '4.5')]), at: now })).not.toContain('Couldn’t check');
});
