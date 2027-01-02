// @vitest-environment happy-dom
/** Phone Home one-line regressions: late-arriving safe-money sentence on fresh load, reload, and returning from Money. */
import { readFileSync } from 'node:fs';
import { Activity, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { preprocessCSS, resolveConfig } from 'vite';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Account, Hold, Holding, Known, Live, Plug, Position, Who } from '../../plug.ts';
import type { Line } from '../../plug/lines.ts';
import type { Activity as ActivityData, Gap, Line as MoneyLine, Money, MoneyDraft } from '../../plug/money.ts';
import type { Leaving } from '../../plug/waits.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { Times } from '../columns/times.tsx';
import { PhoneHome } from './home.tsx';
import { Opens } from './opens.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;

function cell<T>(initial: Known<T>): Live<T> & { set(next: Known<T>): void } {
  let now = initial;
  const all = new Set<() => void>();
  return {
    read: () => now,
    watch: (tell) => {
      all.add(tell);
      return () => void all.delete(tell);
    },
    set(next) {
      now = next;
      all.forEach((tell) => tell());
    },
  };
}

const known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 1 });

const MOVE_DRAFT: MoneyDraft = { do: 'move', asset: 'USDC', amount: '2501', from: 'trading', to: 'wallet' };
const SAFE_SHORTFALL_LINE: Line = {
  id: 'start:safe-shortfall',
  moment: 'start',
  urgency: 'safe-money',
  words: 'Your $2,500 safe money is still in trading. Move it out?',
  button: 'Move $2,501',
  press: MOVE_DRAFT,
  stake: '2500',
  until: null,
};

function makePlug(over: { holds?: readonly Hold[]; coins?: readonly string[] } = {}) {
  const lineNow = cell<Line | null>(known(null));
  const ignore = vi.fn();
  const dismiss = vi.fn();
  const open = vi.fn();
  const positions = cell<readonly Position[]>(known([]));
  const dangers = cell(known([]));
  const holdings = cell<readonly Holding[]>(
    known([
      partial<Holding>({ asset: 'USDC', name: 'USD Coin', where: 'trading', amount: '5000', value: '5000', price: '1', change24h: '0' }),
      ...(over.coins ?? []).map((asset) =>
        partial<Holding>({ asset, name: asset, where: 'wallet', amount: '1', value: '10', price: '10', change24h: '0' }),
      ),
    ]),
  );
  const emptyWatchlist = known<readonly string[]>([]);
  const plug = partial<Plug>({
    mode: 'test',
    who: cell<Who>(known(partial<Who>({ as: 'person', name: 'Trader', blocked: null }))),
    account: cell<Account>(
      known(
        partial<Account>({
          everything: '5000',
          inTrading: '5000',
          equity: '5000',
          free: '5000',
          withdrawable: '5000',
          marginUsed: '0',
          openProfit: '0',
        }),
      ),
    ),
    positions,
    dangers,
    orders: cell(known([])),
    holds: cell<readonly Hold[]>(known(over.holds ?? [])),
    holdings,
    markets: cell(known([])),
    quotes: cell(known({})),
    quote: () => cell({ is: 'loading' }),
    lately: cell(known({})),
    watchlist: { read: () => emptyWatchlist, watch: () => () => undefined, set: vi.fn() },
    fills: cell(known([])),
    trades: cell(known([])),
    events: cell(known([])),
    past: cell(known([])),
    worth: () => cell(known([])),
    change: () => cell({ is: 'loading' }),
    leaving: cell(known(partial<Leaving>({ words: 'Nothing of yours waits.' }))),
    lines: {
      on: true,
      now: lineNow,
      withDraft: () => null,
      ignore,
      dismiss,
    },
  });
  const times = new Times(plug, false);
  cleanup.push(() => times.close());
  return { plug, times, lineNow, ignore, dismiss, open };
}

let box: HTMLDivElement;
let root: Root;
const cleanup: (() => void)[] = [];

beforeEach(() => {
  if (!('fonts' in document) || !document.fonts) {
    Object.defineProperty(document, 'fonts', { configurable: true, value: { load: () => Promise.resolve([]) } });
  }
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});

afterEach(() => {
  act(() => root.unmount());
  while (cleanup.length) cleanup.pop()!();
  box.remove();
});

// Catches: Phone Home latching silent as soon as positions and dangers are known, then permanently dropping the later-arriving safe-money sentence (#19072).
test('shows a safe-money sentence that arrives after positions and dangers are already known on Phone Home', () => {
  const { plug, times, lineNow, open } = makePlug({
    holds: [
      partial<Hold>({ market: 'BTC-PERP', words: 'Order 1', since: 1 }),
      partial<Hold>({ market: 'ETH-PERP', words: 'Order 2', since: 2 }),
    ],
  });

  act(() => {
    root.render(
      <HouseIs.Provider value={partial<House>({ plug, times })}>
        <Opens.Provider value={open}>
          <PhoneHome under={false} />
        </Opens.Provider>
      </HouseIs.Provider>,
    );
  });

  // Positions and dangers were already known with no line yet; safe-money arrives afterwards.
  act(() => {
    lineNow.set(known(SAFE_SHORTFALL_LINE));
  });

  expect(box.textContent).toContain('Your $2,500 safe money is still in trading. Move it out?');
  const moveBtn = [...box.querySelectorAll('button')].find((b) => b.textContent?.includes('Move $2,501'));
  expect(moveBtn).toBeDefined();
  act(() => moveBtn!.click());
  expect(open).toHaveBeenCalledWith({ k: 'suremoney', draft: MOVE_DRAFT });
});

// Catches: Phone Home kept mounted inside <Activity mode="hidden"> staying silent when returning from Money after setting safe money (#19072).
test('shows the safe-money sentence when returning to Phone Home from Money (<Activity> re-show) and resets Later after clearing', () => {
  const { plug, times, lineNow, ignore, open } = makePlug();

  const draw = (visible: boolean) => {
    act(() => {
      root.render(
        <HouseIs.Provider value={partial<House>({ plug, times })}>
          <Opens.Provider value={open}>
            <Activity mode={visible ? 'visible' : 'hidden'}>
              <PhoneHome under={false} />
            </Activity>
          </Opens.Provider>
        </HouseIs.Provider>,
      );
    });
  };

  // First visit to Home with no safe money set -> switch to Money (hidden) -> set safe money -> return to Home (visible).
  draw(true);
  expect(box.textContent).not.toContain('safe money is still in trading');
  draw(false);
  act(() => lineNow.set(known(SAFE_SHORTFALL_LINE)));
  draw(true);
  expect(box.textContent).toContain('Your $2,500 safe money is still in trading. Move it out?');

  // Pressing Later hides the line and records an ignore.
  const laterBtn = [...box.querySelectorAll('button')].find((b) => b.textContent === 'Later');
  expect(laterBtn).toBeDefined();
  act(() => laterBtn!.click());
  expect(ignore).toHaveBeenCalledWith(SAFE_SHORTFALL_LINE);
  expect(box.textContent).not.toContain('Your $2,500 safe money is still in trading. Move it out?');

  // Once the shortfall resolves and later recurs (e.g., user raises safe money in Money), Home shows it again.
  act(() => lineNow.set(known(null)));
  act(() => lineNow.set(known(SAFE_SHORTFALL_LINE)));
  expect(box.textContent).toContain('Your $2,500 safe money is still in trading. Move it out?');
});

// Catches: the button of a day that is past its limit setting one that counts today, which would stop new trades and cancel waiting orders at once.
test('a limit from tomorrow is shown and set as one from tomorrow', async () => {
  const { plug, times, lineNow, open, dismiss } = makePlug();
  const line: Line = {
    id: 'day:lost:2026-12-27',
    moment: 'day',
    urgency: 'day-limit',
    words: 'You’ve lost $1,234.56 since 08:00 with no daily limit.',
    button: 'Set $500 limit from tomorrow',
    press: { open: 'day-limit', most: '500', from: 'tomorrow' },
    stake: '1234.56',
    until: null,
  };
  const before = vi.fn(() => ({ refused: null, takes: ['Counts from tomorrow 08:00.', 'Nothing changes today.'] }));
  const set = vi.fn(async () => ({ result: 'done' as const, words: 'It counts from tomorrow 08:00.' }));
  const rest = partial<NonNullable<Plug['rest']>>({ before, do: set });
  act(() => {
    root.render(
      <HouseIs.Provider value={partial<House>({ plug: { ...plug, rest }, times })}>
        <Opens.Provider value={open}>
          <PhoneHome under={false} />
        </Opens.Provider>
      </HouseIs.Provider>,
    );
  });
  act(() => lineNow.set(known(line)));
  const button = (words: string) => [...box.querySelectorAll('button')].find((b) => b.textContent?.includes(words));
  act(() => button('Set $500 limit from tomorrow')!.click());
  expect(box.textContent).toContain('Counts from tomorrow 08:00. Nothing changes today.');
  expect(set).not.toHaveBeenCalled();
  // The account turns out to be worth less: the limit of before can't be confirmed any more.
  act(() =>
    lineNow.set(known({ ...line, button: 'Set $400 limit from tomorrow', press: { ...line.press!, most: '400' } as Line['press'] })),
  );
  expect(button('Confirm $500')).toBeUndefined();
  act(() => lineNow.set(known(line)));
  await act(async () => button('Confirm $500 daily limit from tomorrow')!.click());
  const order = { do: 'rule', dayLoss: { most: '500', hard: true, from: 'tomorrow' } };
  expect(before).toHaveBeenCalledWith(order);
  expect(set).toHaveBeenCalledExactlyOnceWith(order);
  expect(dismiss).toHaveBeenCalledWith(line);
  // Where the day of a limit begins anew on this very day, the confirmation says the hour, as the line did.
  const at = new Date();
  at.setHours(3, 13, 0, 0);
  vi.useFakeTimers({ now: at, toFake: ['Date'] });
  try {
    const until = new Date(at).setHours(8, 0, 0, 0);
    act(() => lineNow.set(known({ ...line, button: 'Set $500 limit from 08:00', until })));
    act(() => button('Set $500 limit from 08:00')!.click());
    expect(button('Confirm $500 daily limit from 08:00')).toBeDefined();
  } finally {
    vi.useRealTimers();
  }
});

// Catches: the row that folds the smaller coins away saying "1 more coins" (#19346).
test.each([
  [7, '1 more coin'],
  [8, '2 more coins'],
])('with %i coins, the row under the last listed one reads "%s"', (owned, words) => {
  const { plug, times, open } = makePlug({ coins: ['BTC', 'ETH', 'SOL', 'XRP', 'ADA', 'DOGE', 'LINK', 'AVAX'].slice(0, owned) });
  act(() => {
    root.render(
      <HouseIs.Provider value={partial<House>({ plug, times })}>
        <Opens.Provider value={open}>
          <PhoneHome under={false} />
        </Opens.Provider>
      </HouseIs.Provider>,
    );
  });
  const row = box.querySelector('.others');
  expect(row?.textContent).toMatch(new RegExp(`${words}(?!s)`));
});

// Catches: the sentence about a sold stop at the very edge of its card, because its room was written for warm cards only (#19785); no type or lint reads a style sheet.
test('the one sentence and its button have the same room in a card that asks for nothing as in a warm one', async () => {
  const { plug, times, lineNow, open } = makePlug(),
    sheet = document.head.appendChild(document.createElement('style'));
  cleanup.push(() => sheet.remove());
  // happy-dom doesn't read a rule inside a rule, so the sheet is written out for a browser that doesn't either.
  const file = `${import.meta.dirname}/phone.css`,
    old = { transformer: 'lightningcss', lightningcss: { targets: { chrome: 100 << 16 } } } as const,
    config = await resolveConfig({ configFile: false, css: old }, 'build');
  sheet.textContent = (await preprocessCSS(readFileSync(file, 'utf8'), file, config)).code;
  box.className = 'ph';
  act(() => {
    root.render(
      <HouseIs.Provider value={partial<House>({ plug, times })}>
        <Opens.Provider value={open}>
          <PhoneHome under={false} />
        </Opens.Provider>
      </HouseIs.Provider>,
    );
  });
  const stands = (line: Line) => {
    act(() => lineNow.set(known(line)));
    const body = box.querySelector('.one-line-body')!,
      style = (at: Element) => getComputedStyle(at),
      copy = style(body.querySelector('.one-line-copy')!);
    return {
      card: body.closest('.pane')!.className,
      room: [style(body).padding, style(body).display, style(body).gap],
      type: [copy.fontSize, copy.lineHeight, copy.fontWeight],
      button: style(body.querySelector('.one-line-cta')!).width,
    };
  };
  const warm = stands(SAFE_SHORTFALL_LINE),
    sold = stands({
      ...SAFE_SHORTFALL_LINE,
      id: 'sold:BTC-PERP',
      moment: 'sold',
      words: 'Your stop loss sold at $60,000.',
      button: 'OK',
      press: { open: 'dismiss' },
    });
  expect(warm.card).toContain('warm');
  expect(sold.card).not.toContain('warm');
  expect(warm.room[0]).toBe('4px 16px 14px');
  expect({ ...sold, card: '' }).toEqual({ ...warm, card: '' });
});

// Catches: "Long $1,0…": a trade opened at $999 had grown to $1,000, and its row kept the room of the shorter amount (#22949).
test('gives the worth of a trade the room it needs when it grows by a digit, and never less than its letters take', async () => {
  const { plug, times, open } = makePlug(),
    sheet = document.head.appendChild(document.createElement('style')),
    positions = plug.positions as ReturnType<typeof cell<readonly Position[]>>,
    worth = (value: string) =>
      known([
        partial<Position>({
          market: 'BTC-PERP',
          side: 'long',
          size: '0.0166',
          leverage: '1',
          value,
          entry: '60000',
          mark: '60000',
          profit: '0',
          share: '0',
          margin: '999',
          liquidation: null,
          stop: null,
          target: null,
          guardsRead: 'known',
        }),
      ]);
  cleanup.push(() => sheet.remove());
  Object.assign(plug, { whatIf: () => ({ change: '0', positions: [] }) });
  const file = `${import.meta.dirname}/phone.css`,
    old = { transformer: 'lightningcss', lightningcss: { targets: { chrome: 100 << 16 } } } as const,
    config = await resolveConfig({ configFile: false, css: old }, 'build');
  sheet.textContent = (await preprocessCSS(readFileSync(file, 'utf8'), file, config)).code;
  box.className = 'ph';
  positions.set(worth('999'));
  act(() => {
    root.render(
      <HouseIs.Provider value={partial<House>({ plug, times })}>
        <Opens.Provider value={open}>
          <PhoneHome under={false} />
        </Opens.Provider>
      </HouseIs.Provider>,
    );
  });
  const room = () => Number.parseFloat(box.querySelector<HTMLElement>('.trades')!.style.getPropertyValue('--ln')),
    before = room();
  act(() => positions.set(worth('1000')));
  const words = box.querySelector('.ln-row.trade .ln')!;
  expect(words.textContent).toContain('Long $1,000');
  expect(room()).toBeGreaterThan(before);
  expect(getComputedStyle(words).minWidth).toBe('max-content');
});

// Catches: "Positions can’t be read right now. They may still be open." for somebody whose wallet was never connected for trading, where waiting changes nothing (#21397).
test('says why no open trade is there: not connected, or not read', () => {
  const { plug, times, open } = makePlug();
  const gaps = cell<readonly Gap[]>(known([]));
  // What it traded from the wallet itself stands on Home, though nobody can say what the day came to.
  const line = partial<MoneyLine>({
    id: 'ordered:1',
    at: Date.now() - 60_000,
    what: 'trade',
    state: 'done',
    market: 'ETH-USDC',
    words: 'ETH-USDC bought',
  });
  const told = { ...cell<ActivityData>(known(partial<ActivityData>({ lines: [line], gaps: [], more: false }))), older: async () => false };
  const now = {
    ...plug,
    positions: cell<readonly Position[]>({ is: 'unknown', why: '' }),
    money: partial<Money>({
      gaps,
      moves: cell(known([])),
      ways: cell<never>({ is: 'loading' }),
      mayLeave: cell<never>({ is: 'loading' }),
      places: cell<never>({ is: 'loading' }),
      activity: () => told,
    }),
  };
  const draw = (): void =>
    act(() => {
      root.render(
        <HouseIs.Provider value={partial<House>({ plug: now, times })}>
          <Opens.Provider value={open}>
            <PhoneHome under={false} />
          </Opens.Provider>
        </HouseIs.Provider>,
      );
    });
  draw();
  expect(box.textContent).toContain('Positions can’t be read right now. They may still be open.');
  act(() => gaps.set(known([partial<Gap>({ id: 'trading', words: 'TEST', unconnected: true })])));
  expect(box.textContent).toContain('Positions unavailable. Connect this wallet for trading.');
  expect(box.textContent).not.toContain('They may still be open');
  expect(box.querySelector('.while')?.textContent).toMatch(/ETH.* bought/);
});
