// @vitest-environment happy-dom
/** The month on the phone beside the laptop's, over the same statement. TEST figures. */
import { Activity, act, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { add } from '../../base/dec.ts';
import { still } from '../../base/still.ts';
import type { Live, Plug } from '../../plug.ts';
import type { Money, Statement } from '../../plug/money.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { PageOf } from '../columns/pages.tsx';
import { Months } from '../glass/money-lately.tsx';
import { createRoomCommand } from '../room-command.ts';
import { Opens } from './opens.ts';
import { MoneyRoom } from './room-money.tsx';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
const partial = <T,>(some: Partial<T>): T => some as T,
  live = <T,>(value: T): Live<T> => still<T>({ is: 'known', value, at: 0 }),
  /** Every line there is, and amounts as long as they get. */
  LONG: Statement = {
    id: '2027-01',
    name: 'January 2027',
    from: Date.UTC(2027, 0, 1),
    to: Date.UTC(2027, 1, 1),
    running: true,
    start: '123456789012.34',
    in: '98765432109.87',
    out: '-45678901234.56',
    trading: '-1234567890.12',
    coins: '0.01',
    savings: '12.3',
    funding: '-0.07',
    fees: '-987654.32',
    apart: '5',
    rounding: '-0.01',
    corrected: '0.17',
    unlisted: '-3.5',
    end: '175307764357.11',
    note: 'TEST note',
  },
  BEFORE = partial<Statement>({
    ...{ id: '2026-12', name: 'December 2026', from: Date.UTC(2026, 11, 1), to: Date.UTC(2027, 0, 1), running: false },
    ...{ start: '0', in: '100', out: '0', trading: '-5', coins: '0', funding: '0', fees: '-0.5', end: '94.5' },
  }),
  plugOf = (
    statements: Live<readonly Statement[]>,
    file = vi.fn<Money['file']>(async () => ({ refused: 'TEST', words: 'No file here' })),
  ) =>
    partial<Plug>({
      ...{ markets: live([]), holdings: live([]), trades: live([]), orders: live([]), positions: live([]), dangers: live([]) },
      ...{ holds: live([]), events: live([]), account: live({}) as never, who: live({ as: 'person', name: null, blocked: null }) as never },
      ...{ quotes: live({}), quote: () => live({}) as never, say: () => ({ draft: null, parts: [], problems: [], next: [] }) },
      watchlist: { ...live([]), set: () => undefined } as never,
      money: partial<Money>({
        ...{ ways: live([]), moves: live([]), people: live([]), places: live([]), gaps: live([]), mayLeave: live('0') },
        activity: () => Object.assign(live({ lines: [] }), { older: async () => false }) as never,
        preparedStatements: still({ is: 'loading' }),
        statements,
        file,
      }),
    });

let box: HTMLElement, root: Root;
beforeEach(() => {
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});
const show = (plug: Plug, what: JSX.Element, open = vi.fn()) =>
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug, open: vi.fn() })}>
          <Opens.Provider value={open}>{what}</Opens.Provider>
        </HouseIs.Provider>,
      ),
    ),
  lines = () =>
    [...box.querySelectorAll('.mo-line, .month-lines > div')].map((one) => [
      (one.querySelector('.name') ?? one.querySelector('dt')!.firstChild!).textContent,
      one.querySelector('.n, dd')!.textContent,
    ]);

// Catches: a month that says something else on the phone than on the laptop, or that loses a line or a cent of a long one.
test('the phone shows every line of the laptop’s month, and they come to its end', () => {
  const plug = plugOf(live([LONG, BEFORE])),
    open = vi.fn();
  show(plug, <Months />);
  const laptop = lines();
  expect(laptop).toHaveLength(13);
  // Catches: "Not counted here" beside an amount that the end needs.
  expect(laptop).toContainEqual(['Other transfers', '+$5.00']);
  expect(laptop.at(-1)).toEqual(['You have now', '$175,307,764,357.11']);
  show(plug, <MoneyRoom />, open);
  expect(lines()).toEqual(laptop);
  const plain = (text: string | null | undefined) => text!.replace(/[$,+]/g, '').replace('−', '-');
  expect(
    lines()
      .slice(0, -1)
      .reduce((sum, [, v]) => add(sum, plain(v)), '0'),
  ).toBe(LONG.end);
  act(() => [...box.querySelectorAll('button')].find((b) => b.textContent!.startsWith('Month by month'))!.click());
  expect(open.mock.calls[0]![0]).toEqual({ k: 'months' });
  show(plug, <PageOf page={{ k: 'months' }} />);
  expect(lines()).toEqual(laptop);
  expect(box.textContent).toContain('TEST note');
});

// Catches: the file of another month than the one that is read.
test('the page shows the month that was picked and gives its file', async () => {
  const plug = plugOf(live([LONG, BEFORE]));
  show(plug, <PageOf page={{ k: 'months' }} />);
  const select = box.querySelector('select')!;
  select.value = BEFORE.id;
  act(() => void select.dispatchEvent(new Event('change', { bubbles: true })));
  expect(lines().at(-1)).toEqual(['It ended with', '$94.50']);
  await act(async () => [...box.querySelectorAll('button')].find((b) => b.textContent === 'Save it as a file')!.click());
  expect(plug.money!.file).toHaveBeenCalledWith({ statement: BEFORE.id });
  expect(box.textContent).toContain('No file here');
});

// Catches: the phone's Money, built ahead behind Home, asking for the months of everybody who only looks at a chart.
test('the months wait until somebody sees the room', () => {
  const statements = live<readonly Statement[]>([LONG]),
    read = vi.spyOn(statements, 'read'),
    plug = plugOf(statements),
    room = (mode: 'hidden' | 'visible') =>
      show(
        plug,
        <Activity mode={mode}>
          <MoneyRoom />
        </Activity>,
      );
  room('hidden');
  expect(read).not.toHaveBeenCalled();
  room('visible');
  expect(read).toHaveBeenCalled();
  expect(lines()).toHaveLength(13);
});

// Catches: a month that only Money leads to. Search opens its page on the phone and on the laptop.
test.each([true, false])('Search opens the months (phone: %s)', (phone) => {
  for (const words of ['month by month', 'monthly statement']) {
    const { c, lead } = createRoomCommand({
      plug: plugOf(live([LONG])),
      here: () => null,
      go: vi.fn(),
      visit: vi.fn(),
      onColours: () => undefined,
      phone,
    });
    c.open();
    c.type(words);
    expect(lead(c.read().rows[0]), words).toEqual({ k: 'months' });
  }
});
