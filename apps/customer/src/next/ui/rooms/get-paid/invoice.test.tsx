// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../../base/known.ts';
import { dayIn, endOf, readBill } from '../../../get-paid/bill.ts';
import type { GetPaidPart, Morning, Offer } from '../../../plug/rooms/get-paid.ts';
import { Room } from './room.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(fields: Partial<T>): T => fields as T;
const line = (words: string, count: string, each: string) => ({ words, count, each });
const NOW = new Date(2027, 0, 2, 12).getTime();
const read = (lines: readonly ReturnType<typeof line>[], to = 'Ana', day = '2027-01-16') => readBill({ to, lines, day }, 'en', NOW);

// Catches: a total that is a cent off what the lines say, so that the service refuses it or somebody pays another sum than they read.
it('an invoice comes to exactly what its lines say', () => {
  const { bill, no } = read([
    line('Design', '3', '33.33'),
    line(' Hosting ', '1', '1,000.10'),
    line('', '1', ''),
    line('Stickers', '9999', '0.01'),
  ]);
  expect(no).toBeNull();
  expect(bill).toEqual({
    kind: 'invoice',
    title: 'Design, Hosting, Stickers',
    amount: '1200.08',
    to: 'Ana',
    lines: [
      { words: 'Design', count: 3, each: '33.33' },
      { words: 'Hosting', count: 1, each: '1000.1' },
      { words: 'Stickers', count: 9999, each: '0.01' },
    ],
    dueAt: new Date(2027, 0, 17).getTime() - 1000,
  });
});
// Catches: a line that is left out of the total without a word.
it('no invoice while anything on it is missing or can mean two things', () => {
  for (const [lines, to, day, says] of [
    [[line('', '1', '')], 'Ana', '2027-01-16', 'Add what it’s for and a price.'],
    [[line('Design', '1', '50'), line('', '1', '20')], 'Ana', '2027-01-16', 'Say what each line is for.'],
    [[line('Design', '1.5', '50')], 'Ana', '2027-01-16', 'Use a whole number for the quantity.'],
    [[line('Design', '0', '50')], 'Ana', '2027-01-16', 'Use a whole number for the quantity.'],
    [[line('Design', '1', '1.500')], 'Ana', '2027-01-16', 'Choose which price you mean.'],
    [[line('Design', '1', '50'), line('Hosting', '1', '')], 'Ana', '2027-01-16', 'Add a price to each line.'],
    [[line('Design', '1', '-5')], 'Ana', '2027-01-16', 'Add a price to each line.'],
    [[line('Design', '9999', '999999999999')], 'Ana', '2027-01-16', 'This total is too large.'],
    [[line('Design', '1', '50')], ' ', '2027-01-16', 'Say who it’s for.'],
    [[line('Design', '1', '50')], 'Ana', '2027-01-01', 'Choose a due date from today on.'],
    [[line('Design', '1', '50')], 'Ana', '2027-02-30', 'Choose a due date from today on.'],
    [[line('Design', '1', '50')], 'Ana', '', 'Choose a due date from today on.'],
  ] as const) {
    const now = read(lines, to, day);
    expect([now.no, now.bill]).toEqual([says, null]);
  }
  expect(read([line('Design', '1', '50')], 'Ana', '2027-01-02').no).toBeNull();
  expect(dayIn(14, NOW)).toBe('2027-01-16');
  expect(endOf('2027-13-01')).toBeNull();
});

function draw(at: string, offers: readonly Offer[] = []) {
  const host = document.createElement('div'),
    root = createRoot(host),
    to = vi.fn(),
    made: ((offer: { done: Offer }) => void)[] = [],
    make = vi.fn<GetPaidPart['make']>(() => new Promise((done) => made.push(done))),
    engine = partial<GetPaidPart>({
      user: { read: () => 'sam', watch: () => () => undefined },
      wallet: { read: () => null, watch: () => () => undefined },
      urlOf: () => 'https://pay.example/pay/abc',
      morning: still({
        is: 'known' as const,
        value: partial<Morning>({ buys: [], offers, came: [], needs: [], short: [], more: 0 }),
        at: 1,
      }),
      make,
    });
  act(() =>
    root.render(
      <Room
        engine={engine}
        at={at}
        to={to}
        door={vi.fn()}
        Box={({ children }) => <section>{children}</section>}
        Hold={({ children }) => <button type="button">{children}</button>}
        trade={vi.fn()}
        money={vi.fn()}
        spends
        has={() => false}
        go={vi.fn()}
      />,
    ),
  );
  const button = (words: string) => [...host.querySelectorAll('button')].find((b) => b.textContent!.includes(words)),
    field = (name: string) => host.querySelector<HTMLInputElement>(`[aria-label="${name}"], [placeholder="${name}"]`)!;
  return {
    host,
    to,
    make,
    button,
    answer: (offer: Offer) => act(async () => made.forEach((done) => done({ done: offer }))),
    press: (words: string) => act(async () => button(words)!.click()),
    enter: (name: string) =>
      act(() => void field(name).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))),
    type: (name: string, text: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(name), text);
        field(name).dispatchEvent(new Event('input', { bubbles: true }));
      }),
    send: () => act(async () => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))),
    close: () => act(() => root.unmount()),
  };
}
it('the form makes one invoice, however often it is pressed, and its page opens', async () => {
  const { host, to, make, button, answer, press, enter, type, send, close } = draw('invoice');
  type('Name or company', 'Ana');
  type('What line 1 is for', 'Design');
  enter('What line 1 is for');
  type('Price of line 1', '1.500');
  type('What line 2 is for', 'Hosting');
  type('Quantity of line 2', '2');
  type('Price of line 2', '10.05');
  expect(button('Create invoice')!.disabled).toBe(true);
  await send();
  expect(make).not.toHaveBeenCalled();
  await press('$1,500');
  expect(button('Create invoice for $1,520.10')!.disabled).toBe(false);
  expect(host.textContent).toContain('Invoice for Ana. Due ');
  expect(host.textContent).toContain('2 × $10.05');
  await send();
  await send();
  expect(make).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ kind: 'invoice', to: 'Ana', title: 'Design, Hosting', amount: '1520.1', lines: expect.any(Array) }),
  );
  await answer(partial<Offer>({ id: 'o1' }));
  expect(to).toHaveBeenCalledWith('link-o1');
  close();
});

const offer = (dueAt: string, paid: boolean): Offer =>
  partial<Offer>({
    id: 'o1',
    code: 'abc',
    kind: 'invoice',
    title: 'Design',
    amount: '50',
    every: null,
    freeDays: 0,
    group: null,
    state: 'open',
    members: 0,
    got: '0',
    createdAt: '2027-01-02T00:00:00.000Z',
    invoice: { number: 'INV-0001', to: 'Ana', lines: [{ words: 'Design', count: 1, each: '50' }], dueAt, paid },
  });
// Catches: a seller who sends a link that nobody can pay any more.
it('only an invoice that can still be paid shows its link', () => {
  for (const [dueAt, paid, says, link] of [
    ['2999-01-16T12:00:00.000Z', false, 'Due 16 Jan 2999', true],
    ['2020-01-16T00:00:00.000Z', false, 'Past due', false],
    ['2020-01-16T00:00:00.000Z', true, 'This invoice is paid.', false],
  ] as const) {
    const { host, button, close } = draw('link-o1', [offer(dueAt, paid)]);
    expect(host.textContent).toContain('Invoice INV-0001 for Ana');
    expect(host.textContent).toContain(says);
    expect(button('Copy link') !== undefined).toBe(link);
    close();
  }
});
