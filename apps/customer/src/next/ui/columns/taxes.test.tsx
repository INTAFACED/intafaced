// @vitest-environment happy-dom
/** The year for a tax form: reached on every screen, and one set of figures everywhere. TEST figures. */
import { act, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { add } from '../../base/dec.ts';
import { still } from '../../base/still.ts';
import type { Known, Live, Plug } from '../../plug.ts';
import type { Money, Statement, TaxAs, Year } from '../../plug/money.ts';
import { asked } from '../glass/asked.tsx';
import { Months } from '../glass/money-lately.tsx';
import { createRoomCommand } from '../room-command.ts';
import { HouseIs, type House } from './kit.tsx';
import { PageOf } from './pages.tsx';
import { yearLines } from './taxes.tsx';

const partial = <T,>(some: Partial<T>): T => some as T,
  live = <T,>(value: T): Live<T> => still<T>({ is: 'known', value, at: 0 });
/** Each part rounded alone comes to −1.42, and the year to −1.41. */
const YEAR: Year = {
  id: '2026',
  running: true,
  closed: '-0.025',
  sold: '-0.005',
  funding: '0',
  fees: '-1.386',
  booked: '-1.411',
  won: 0,
  lost: 1,
};
const BEFORE: Year = {
  id: '2025',
  running: false,
  closed: '40',
  funding: '-1',
  fees: '-2',
  booked: '37',
  won: 1,
  lost: 0,
  blind: ['HYPE'],
};
const plugOf = (
  years: Money['years'],
  months = true,
  reader = false,
  file = vi.fn<Money['file']>(async () => ({ refused: 'TEST', words: 'No file here' })),
) => {
  const month = partial<Statement>({
    id: '2026-12',
    name: 'December 2026',
    running: true,
    from: 0,
    to: 1,
    start: '10',
    in: '0',
    out: '0',
    trading: '0',
    coins: '0',
    funding: '0',
    fees: '0',
    end: '10',
  });
  const list = <T,>() => live<readonly T[]>([]);
  return {
    file,
    plug: partial<Plug>({
      mode: 'test',
      lines: partial<NonNullable<Plug['lines']>>({ on: reader, now: live(null) as never }),
      markets: list(),
      positions: list(),
      holdings: list(),
      orders: list(),
      dangers: list(),
      quotes: live({}),
      trades: list(),
      watchlist: { ...list(), set: () => undefined } as never,
      account: live({}) as never,
      who: live({ as: 'person', name: null, blocked: null }) as Plug['who'],
      quote: () => live({}) as never,
      say: () => ({ draft: null, parts: [], problems: [], next: [] }),
      money: partial<Money>({
        people: list(),
        ways: list(),
        places: list(),
        moves: list(),
        gaps: list(),
        statements: live(months ? [month] : []),
        mayLeave: live('0'),
        years,
        file,
      } as Partial<Money>),
    }),
  };
};

// Catches: a year whose lines don't come to its sum as it is written, on the page, on the card and in the answer (#20608). Types can't add up.
it('the lines of a year come to its sum, to the cent', () => {
  for (const y of [YEAR, BEFORE]) {
    const lines = yearLines(y).map(([, v]) => v);
    expect(lines.slice(0, -1).reduce((sum, v) => add(sum, v), '0')).toBe(lines.at(-1));
  }
  // The file says −0.02, −0.005 and −1.386: each line is that one in cents, and what they leave over is named.
  expect(yearLines(YEAR)).toEqual([
    ['Closed futures trades', '-0.02'],
    ['Coins you sold', '-0.01'],
    ['Funding', '0'],
    ['Fees', '-1.39'],
    ['Rounding', '0.01'],
    ['Net result so far', '-1.41'],
  ]);
});

// Catches: the year's figures and its file that only the widest screen could reach (#20608), or only while a month can be read.
it.each([true, false])('opens from Money on a laptop, and each year gives its own file (a month is read: %s)', async (months) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    { plug, file } = plugOf(live([YEAR, BEFORE]), months),
    open = vi.fn(),
    show = (page: JSX.Element) =>
      act(() => root.render(<HouseIs.Provider value={partial<House>({ plug, open })}>{page}</HouseIs.Provider>)),
    buttons = (words: string) => [...box.querySelectorAll<HTMLElement>('button')].filter((b) => b.textContent === words);
  try {
    show(<Months taxes />);
    act(() => buttons('Tax reports')[0]!.click());
    expect(open.mock.calls[0]).toContainEqual({ k: 'taxes' });
    show(<PageOf page={{ k: 'taxes' }} />);
    expect(box.textContent).toContain('Gains and losses on HYPE sales are excluded.');
    for (const b of buttons('Download tax report')) await act(async () => b.click());
    expect(file.mock.calls).toEqual([[{ year: '2026' }], [{ year: '2025' }]]);
    // It says so where the file didn't come.
    expect(buttons('No file here')).toHaveLength(2);
  } finally {
    act(() => root.unmount());
    box.remove();
    vi.unstubAllGlobals();
  }
});

// Catches: a choice that changes only what the page says, or that takes the other one back.
it('keeps how the files are made, one choice beside the other', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    { plug } = plugOf(live([YEAR])),
    set = vi.fn(),
    show = (now: TaxAs) =>
      act(() => {
        const money = { ...plug.money!, taxAs: { ...live(now), set } };
        root.render(
          <HouseIs.Provider value={partial<House>({ plug: { ...plug, money }, open: vi.fn() })}>
            {<PageOf page={{ k: 'taxes' }} />}
          </HouseIs.Provider>,
        );
      }),
    pick = (label: string, value: string) => {
      const field = [...box.querySelectorAll('label')].find((one) => one.textContent!.startsWith(label))!.querySelector('select')!;
      field.value = value;
      act(() => void field.dispatchEvent(new Event('change', { bubbles: true })));
    };
  try {
    show({ method: 'fifo', currency: 'USD' });
    expect(box.textContent).not.toContain('European Central Bank');
    pick('Currency', 'EUR');
    expect(set).toHaveBeenLastCalledWith({ method: 'fifo', currency: 'EUR' });
    show({ method: 'fifo', currency: 'EUR' });
    expect(box.textContent).toContain('European Central Bank');
    pick('Cost of coins', 'average');
    expect(set).toHaveBeenLastCalledWith({ method: 'average', currency: 'EUR' });
  } finally {
    act(() => root.unmount());
    box.remove();
    vi.unstubAllGlobals();
  }
});

// Catches: "taxes" that the search doesn't understand (#20608), that answers with another year than was asked for, or that shows an unread year as none.
// The app's own search has a question reader, which took "how much tax do I owe" first and understood none of it (#20802).
it.each([
  [false, false],
  [false, true],
  [true, false],
  [true, true],
])('the search leads to the year that was asked for (phone: %s, question reader: %s)', (phone, reader) => {
  const answer = (text: string, years: Money['years'] = live([YEAR, BEFORE])) => {
    const { plug } = plugOf(years, true, reader),
      go = vi.fn(),
      { c, lead } = createRoomCommand({ plug, here: () => null, go, visit: vi.fn(), onColours: () => undefined, phone });
    c.open();
    c.type(text);
    const { rows } = c.read(),
      told = asked(plug, text, false, rows[0]);
    return {
      rows: rows.map((r) => r.title),
      first: rows[0] && lead(rows[0]),
      title: told?.title,
      page: told?.page?.[1],
      text: JSON.stringify(told),
    };
  };
  expect(answer('taxes').first).toEqual({ k: 'taxes' });
  // The desk has no such page: there the same words give the file itself.
  expect(answer('tax report for 2026').rows).toContain('2026 tax report');
  for (const [text, title] of [
    ['tax report for 2026', '2026 tax report'],
    ['my taxes 2025', '2025 tax report'],
    ['download my tax file', '2026 tax report'],
    ['export my taxes', '2026 tax report'],
    ['how much tax do i owe', '2026 tax report'],
    ['taxes 2019', 'No tax report for 2019'],
  ] as const)
    expect(answer(text), text).toMatchObject({ title, page: { k: 'taxes' } });
  const unread: Known<readonly Year[]> = { is: 'unknown', why: 'The exchange didn’t answer.', since: 0 } as never;
  expect(answer('tax report for 2026', still(unread)).text).toContain('The exchange didn’t answer.');
  for (const text of [
    'how much tax do i owe',
    'How much tax do I owe?',
    'how much taxes do I have to pay',
    'do I have to pay taxes?',
    'what taxes will I owe',
    'Did I pay too much tax last year?',
  ]) {
    const got = answer(text);
    expect(got.title, text).toMatch(/^20\d\d tax report$|^No tax report for 20\d\d$/);
    if (!/last year/.test(text)) expect(got.text, text).toContain('This report doesn’t calculate tax owed. Tax rules vary by location.');
    // The desk's search has only its rows for it, and none of them is an order.
    expect(got.rows, text).toContain('2026 tax report');
    expect(got.rows.join(), text).not.toMatch(/\b(?:buy|sell|long|short|send|pay)\b/i);
  }
  expect(answer('what was my tax for 2025?')).toMatchObject({ title: '2025 tax report' });
  expect(answer('what was my tax for 2025?').rows[0]).toBe('2025 tax report');
  for (const text of [
    'send 50 to the tax office',
    'set aside 500 for taxes',
    'should I sell my btc before the tax year ends?',
    'will I owe tax if I sell btc',
  ])
    expect(answer(text).title ?? '', text).not.toMatch(/tax report/);
});
