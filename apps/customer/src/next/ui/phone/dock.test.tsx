// @vitest-environment happy-dom
/** The line of the dock before its search is there: what is typed into it, what it says meanwhile, and when the search is asked for. TEST markets. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cell } from '../../live/cell.ts';
import type { Account, Known, Market, Order, Plug, Position, Preview, Quote, Who } from '../../plug.ts';
import type { House } from '../columns/kit.tsx';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
const reported = vi.fn();
vi.stubGlobal('reportError', reported);
/** The way to the search's files: `come` is what each asking for them gets, `real` the search itself. */
const files = vi.hoisted(() => ({ asked: 0, come: (): Promise<void> => Promise.resolve(), real: null as unknown }));
vi.mock('./finds.tsx', () => ({
  get Finds() {
    files.asked++;
    return files.come().then(() => files.real);
  },
}));
vi.mock('./lens.tsx', () => ({ Lens: () => null }));

const partial = <T,>(some: Partial<T>): T => some as T;
const unread = { equity: null, free: null, marginUsed: null };
const known = <T,>(value: T): Known<T> => ({ is: 'known', at: 1, value });
const market = (base: string): Market =>
  partial<Market>({
    id: `${base}-PERP`,
    base,
    name: base,
    kind: 'perp',
    open: true,
    group: 'crypto',
    quote: 'USDC',
    priceStep: () => '1',
    sizeStep: '0.001',
  });

let box: HTMLDivElement,
  own: Plug,
  root: Root,
  markets: ReturnType<typeof cell<readonly Market[]>>,
  orders: ReturnType<typeof cell<readonly Order[]>>,
  positions: ReturnType<typeof cell<readonly Position[]>>,
  account: ReturnType<typeof cell<Account>>;
const open = vi.fn(),
  visit = vi.fn(),
  /** Every sentence the search read, in order. */ read: string[] = [];
beforeEach(async () => {
  vi.useFakeTimers();
  // Whether the search has come is kept for as long as the page stands, so each test opens a page of its own.
  vi.resetModules();
  files.asked = 0;
  read.length = 0;
  files.come = () => Promise.resolve();
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  const [{ Dock }, { HouseIs }, { Line }] = await Promise.all([
    import('./dock.tsx'),
    import('../columns/kit.tsx'),
    import('../sheet/moment.ts'),
  ]);
  files.real = (await vi.importActual<typeof import('./finds.tsx')>('./finds.tsx')).Finds;
  positions = cell<readonly Position[]>();
  account = cell<Account>();
  markets = cell<readonly Market[]>(known([market('BTC'), market('GLINT')]));
  orders = cell<readonly Order[]>(known([]));
  const none = cell(known([])),
    plug = partial<Plug>({
      mode: 'test',
      markets,
      positions,
      account,
      holdings: none,
      holds: none,
      dangers: none,
      orders,
      preview: () => partial<Preview>({ problems: [], before: unread, after: unread }),
      watchlist: { ...cell(known([])), set: () => {} },
      who: cell<Who>(known({ as: 'person' as const, name: null, blocked: null })),
      quotes: cell(known({})),
      quote: () => cell<Quote>(),
      say: (text) => {
        read.push(text);
        return { draft: null, parts: [], problems: [], next: [] };
      },
    });
  own = plug;
  await act(async () =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug, times: partial<NonNullable<House['times']>>({ line: new Line() }) })}>
        <Dock plug={plug} open={open} under={false} covered={false} here={null} room="home" visit={visit} box={{ current: box }} />
      </HouseIs.Provider>,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
  vi.clearAllMocks();
  vi.useRealTimers();
});
const field = (): HTMLInputElement => box.querySelector('input')!,
  says = (): string => box.querySelector('.found')?.textContent ?? '',
  /** Files come outside of the clock, so whatever a step asked for gets its turn. */
  does = (what: () => unknown) =>
    act(async () => {
      await what();
      await vi.dynamicImportSettled();
    }),
  passes = (ms: number) => does(() => vi.advanceTimersByTimeAsync(ms)),
  /** One letter behind what stands in the field, as a keyboard writes it. */
  letter = (l: string) =>
    does(() => {
      const el = field();
      el.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, el.value + l);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }),
  enter = () => does(() => field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));

// Catches: letters typed on a slow line lost or out of order when the search comes, the keyboard shut by it, or an early Enter doing something nobody has read.
it('keeps every letter typed before the search is there and answers them when it comes', async () => {
  let come!: () => void;
  const way = new Promise<void>((go) => (come = go));
  files.come = () => way;
  const was = field();
  for (const l of 'gli') await letter(l);
  expect(field().value).toBe('gli');
  expect(says()).toBe('Reading…');
  await enter();
  expect(open).not.toHaveBeenCalled();
  const glass = box.querySelector('.found');
  await does(() => come());
  expect(field()).toBe(was);
  expect(document.activeElement).toBe(was);
  expect(box.querySelector('.found')).toBe(glass);
  expect(was.value).toBe('gli');
  expect(open).not.toHaveBeenCalled();
  expect(says()).toContain('GLINT');
  expect(was.getAttribute('aria-expanded')).toBe('true');
  expect(document.getElementById(was.getAttribute('aria-activedescendant')!)?.textContent).toContain('GLINT');
  for (const l of 'nt') await letter(l);
  expect(was.value).toBe('glint');
  expect(says()).toContain('GLINT');
  await enter();
  expect(open).toHaveBeenCalledOnce();
  expect(was.value).toBe('');
  expect(was.getAttribute('aria-expanded')).toBe('false');
});

// Catches: a line that stays silent, or waits for ever, when the search's files don't come.
it('says that the search didn’t load, keeps the letters and tries again by itself', async () => {
  files.come = () => Promise.reject(new Error('offline'));
  await letter('g');
  await passes(1_100);
  expect(reported).toHaveBeenCalled();
  expect(box.querySelector('[role=alert]')?.textContent).toContain('The search didn’t load.');
  expect(box.querySelector('[role=alert] button')?.textContent).toBe('Try again');
  await letter('l');
  const asked = files.asked;
  await passes(4_100);
  expect(files.asked).toBeGreaterThan(asked);
  expect(box.querySelector('[role=alert]')).not.toBeNull();
  files.come = () => Promise.resolve();
  await does(() => window.dispatchEvent(new Event('online')));
  expect(box.querySelector('[role=alert]')).toBeNull();
  expect(field().value).toBe('gl');
  expect(says()).toContain('GLINT');
});

// Catches: the dock itself waiting for its search: a room that doesn't open, or an empty glass over the keyboard.
it('opens the rooms and shows its ideas before the search is there', async () => {
  files.come = () => new Promise(() => {});
  await does(() => field().focus());
  expect(files.asked).toBe(1);
  expect(says()).toContain('nvidia');
  await does(() => [...box.querySelectorAll('button')].find((b) => b.textContent === 'Markets')!.click());
  expect(visit).toHaveBeenCalledWith('markets');
  await does(() => box.querySelector<HTMLElement>('.idea')!.click());
  expect(field().value).toBe('nvidia');
});

// Catches: the search coming along with Home again and holding it up, or only after somebody has begun to type.
it('asks for the search once the account stands, or at once when the line is touched', async () => {
  await passes(1_000);
  expect(files.asked).toBe(0);
  await does(() => {
    positions.set(known([]));
    account.set(known(partial<Account>({ everything: '100' })));
  });
  expect(files.asked).toBe(0);
  await passes(1_000);
  expect(files.asked).toBe(1);
});
it('asks for the search when a finger comes down on the line', async () => {
  await does(() => field().dispatchEvent(new Event('pointerdown', { bubbles: true })));
  expect(files.asked).toBe(1);
});

/** Letters in one go, as they come faster than a picture. No clock runs meanwhile. */
const quickly = (word: string): void =>
  act(() => {
    const el = field();
    el.focus();
    for (const l of word) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, el.value + l);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
/** The search is there and has rested, so what is read from now on is only what somebody types. */
const ready = async (): Promise<void> => {
  await does(() => field().focus());
  await passes(6_000);
  read.length = 0;
};

// Catches: a letter that waits for its answer before it is seen, an empty glass until then, or every letter of a quick word answered.
it('shows the letters first, keeps its ideas until they are answered and answers only the last', async () => {
  await ready();
  quickly('gli');
  expect(field().value).toBe('gli');
  expect(read).toEqual([]);
  expect(says()).toContain('nvidia');
  expect(says()).not.toContain('GLINT');
  await passes(200);
  expect(says()).toContain('GLINT');
  expect(says()).not.toContain('nvidia');
  expect(read).toContain('gli');
  expect(read).not.toContain('g');
  expect(read).not.toContain('gl');
});

// Catches: an Enter right behind the last letter that opens what the letters before it meant, or nothing.
it('reads all that was typed before an Enter counts', async () => {
  await ready();
  quickly('b');
  await passes(200);
  expect(says()).toContain('BTC');
  act(() => {
    const el = field();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, 'glint');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(says()).toContain('BTC');
  act(() => void field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
  expect(open).toHaveBeenCalledOnce();
  expect(JSON.stringify(open.mock.calls[0]![0])).toMatch(/glint/i);
});

// Catches: a finger that opens the answer to other words than those that stand in the field.
it('does nothing for a press on an answer to the words before', async () => {
  await ready();
  quickly('b');
  await passes(200);
  act(() => {
    const el = field();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, 'glint');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => box.querySelector<HTMLElement>('[role=option]')!.click());
  expect(open).not.toHaveBeenCalled();
  expect(field().value).toBe('glint');
  expect(says()).toContain('GLINT');
  act(() => box.querySelector<HTMLElement>('[role=option]')!.click());
  expect(open).toHaveBeenCalledOnce();
});

// Catches: a letter that comes back into the line after it was cleared.
it('forgets a letter that nobody has read when the line is cleared', async () => {
  await ready();
  quickly('g');
  act(() => box.querySelector<HTMLElement>('.clear')!.click());
  expect(field().value).toBe('');
  await passes(200);
  expect(field().value).toBe('');
  expect(says()).toContain('nvidia');
});

// Catches: "eth orders down 10" on the phone moving the futures order and keeping silent about the coin order it leaves (#20719).
it('says which waiting orders a move leaves in place, and offers the line for those', async () => {
  const future = market('GLINT'),
    coin: Market = { ...future, id: 'GLINT-USDC', kind: 'spot' },
    bid = (id: string, at: Market): Order =>
      partial<Order>({ id, market: at.id, side: 'buy', kind: 'limit', price: '10', size: '1', filled: '0', trigger: null });
  await does(() => {
    markets.set(known([future, coin]));
    orders.set(known([bid('a', future), bid('b', coin)]));
  });
  for (const l of 'glint orders down 1') await letter(l);
  await passes(1000);
  expect(says()).toContain('Move GLINT orders down 1');
  expect(says()).toContain('GLINT coin orders stay where they are');
  const other = [...box.querySelectorAll<HTMLButtonElement>('.found button')].find((b) => b.textContent === 'glint coin orders down 1')!;
  await does(() => other.click());
  await passes(1000);
  expect(field().value).toBe('glint coin orders down 1');
  expect(says()).toContain('Move GLINT coin orders down 1');
  expect(says()).not.toContain('stay where they are');
  expect(open).not.toHaveBeenCalled();
});

// Catches: "pay myself" on the phone that lists rooms while a win waits, or opens the review of another amount than it says.
it('answers "pay myself" with the newest win that still pays', async () => {
  const now = Date.now(),
    paid = { trading: { most: '9000', fee: '1', to: 'spending' }, now: { parts: [{ pocket: 'spending', amount: '0' }] } },
    bill = { id: 'r', name: 'Rent', amount: '800', dueAt: new Date(now + 9 * 86_400_000).toISOString(), stage: 'waiting' },
    trades = cell(known([{ id: 'loss', result: '-40', closedAt: now - 1000 }] as never));
  Object.assign(own, {
    mode: 'practice',
    payPlan: cell(known({ weekly: true, rule: null, moves: [], bills: [bill] })),
    spend: { trading: cell(known(paid.trading)), now: cell(known(paid.now)) },
    money: {
      trades,
      people: cell(known([])),
      moves: cell(known([])),
      ways: cell(known([{ from: 'trading', to: 'spending', asset: 'USDC', least: '2' }])),
    },
  });
  for (const l of 'pay myself') await letter(l);
  await passes(1000);
  expect(says()).not.toContain('$');
  await does(() =>
    trades.set(
      known([
        { id: 'loss', result: '-40', closedAt: now - 1000 },
        { id: 'win', result: '1085.189', closedAt: now - 2000 },
      ] as never),
    ),
  );
  expect(says()).toContain('Pay myself $1,084.18');
  expect(says()).toContain('Covers Rent, $800.00, and leaves you $284.18.');
  await does(() => box.querySelector<HTMLButtonElement>('.found .ans-go')!.click());
  const draft = { do: 'move', asset: 'USDC', amount: '1085.18', from: 'trading', to: 'spending' };
  expect(open).toHaveBeenCalledWith({ k: 'suremoney', draft }, 99, undefined, undefined);
});

// Catches: "send 200 to 0x…" on the phone that says only what is missing, next to a Review that brings it from savings (2 Jan 2027).
it('says where the rest of a payment comes from, and nothing of it where the wallet has enough', async () => {
  const to = '0x' + '1'.repeat(40),
    way = { asset: 'USDC', network: 'Base', chainId: 8453, off: null, needs: [], dangers: [], fee: '0' };
  Object.assign(own, {
    more: { rooms: cell(known([])), holds: cell(known([])) },
    spend: { now: cell(known({ now: '500', parts: [{ pocket: 'savings', amount: '400' }] })), savesOn: () => 8453 },
    money: {
      trades: cell(known([])),
      people: cell(known([])),
      moves: cell(known([])),
      gaps: cell(known([])),
      statements: cell(known([])),
      mayLeave: cell(known('100')),
      ways: cell(
        known([
          { ...way, id: 'pays', from: 'wallet', to: 'somebody', most: '100' },
          { ...way, id: 'out', from: 'trading', to: 'wallet', most: '0', dry: null },
        ]),
      ),
      preview: (d: { amount: string }) => ({
        amount: d.amount,
        arrives: d.amount,
        fee: '0',
        problems: Number(d.amount) > 100 ? [{ field: 'amount', words: 'Available in your wallet now: $100.', weight: 'stops' }] : [],
      }),
    },
  });
  for (const l of `send 200 to ${to}`) await letter(l);
  await passes(1000);
  expect(says()).toContain('Available in your wallet now: $100.');
  expect(says()).toContain('Your savings have the rest.');
  await does(() => box.querySelector<HTMLButtonElement>('.found .ans-go')!.click());
  expect(open).toHaveBeenCalledWith(
    { k: 'suremoney', draft: { do: 'send', asset: 'USDC', amount: '200', from: 'wallet', to } },
    99,
    undefined,
    undefined,
  );
  for (const l of `send 50 to ${to}`) await letter(l);
  await passes(1000);
  expect(says()).not.toContain('savings');
});

// Catches: the security page's own title answered with what a trade could lose, or with an account that isn't read yet.
it.each(['what protects my money', 'What protects my money?'])(
  'opens the security page for "%s", before the account is read',
  async (words) => {
    const opens = vi.fn();
    vi.stubGlobal('open', opens);
    for (const l of words) await letter(l);
    await passes(1000);
    expect(box.querySelector('.found [role=option]')?.textContent).toContain('What protects my money');
    await enter();
    expect(opens).toHaveBeenCalledWith('/security', '_blank', 'noopener');
    expect(open).not.toHaveBeenCalled();
  },
);

// Catches: "Money" in Search that opens what everything is worth, where "Pay yourself" and moving money aren't, and not the room of its own button.
it('opens the Money room for "money", as the button in the dock does', async () => {
  for (const l of 'money') await letter(l);
  await passes(1000);
  const row = [...box.querySelectorAll<HTMLElement>('[role=option]')].find((b) => b.textContent!.startsWith('Money'));
  await does(() => row!.click());
  expect(open.mock.calls.map(([page]) => page)).toEqual([{ k: 'money' }]);
});

// Catches: a page of the manual opened from an answer, whose button goes on to Money: the answer and the keyboard stood over that room (#21788).
it('is shut and has let go of the keyboard once a page of the manual comes', async () => {
  const { manual } = await import('../../base/manual.ts');
  for (const l of 'glint') await letter(l);
  await passes(1000);
  expect(field().getAttribute('aria-expanded')).toBe('true');
  await does(() => manual.open('money'));
  expect(field().value).toBe('');
  expect(field().getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).not.toBe(field());
  await does(() => manual.close());
});

// Catches: the page that answers "can I sleep" for any other account found by the search and left out under the answer.
it.each([true, false])('"can I sleep" shows the page for any address, with an answer of its own (%s) above it or not', async (answers) => {
  const opened = vi.spyOn(window, 'open').mockReturnValue(null);
  own.lines = partial<NonNullable<Plug['lines']>>({ on: answers, now: cell(known(null)) });
  await ready();
  for (const l of 'can i sleep') await letter(l);
  await passes(1000);
  expect(!!box.querySelector('.ans')).toBe(answers);
  const any = [...box.querySelectorAll<HTMLElement>('.found [role=option], .found button')].find((b) =>
    b.textContent?.includes('any Hyperliquid address'),
  );
  expect(any, says()).toBeTruthy();
  await does(() => any!.click());
  expect(opened).toHaveBeenCalledExactlyOnceWith('/walk-away', '_blank', 'noopener,noreferrer');
  expect(open).not.toHaveBeenCalled();
  opened.mockRestore();
});
