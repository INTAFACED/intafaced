// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act, useState, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import type {
  Account,
  Book,
  Draft,
  Holding,
  Known,
  Live,
  Market,
  OrderRecord,
  Plug,
  Position,
  Preview,
  Quote,
  UsualKept,
  Who,
} from '../../plug.ts';
import type { Alert, Alerts, Asset, Done, Swap } from '../../plug/markets.ts';
import type { Gap, Money, MoneyPreview, MoneyReviewed, Move, Place, Way } from '../../plug/money.ts';
import { add, cmp, sub } from '../../base/dec.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { useStepOf } from '../columns/pieces.tsx';
import { SEEN } from '../columns/meant.ts';
import { Opens } from './opens.ts';
import { AlertForm, Amount, CloseForm, End, GoBar, MarginForm, SendForm, ShiftForm, SwapForm, TradeForm } from './forms.tsx';
import { PhoneSureMoney } from './sure.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Catches: a tap aimed before the phone changed its prompt, delivered after the new one became enabled (#17918).
// The finger hasn't come down yet, so the check between pointerdown and click can't catch it.
test('a pending press on Review cannot grant a fee, nor can a pending fee press open Review', () => {
  vi.useFakeTimers();
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    press = vi.fn(),
    start = vi.fn(async () => {}),
    fee = { words: 'Agree to the fee', start };
  const show = (ask: boolean) => {
    act(() =>
      root.render(
        <GoBar off={false} step={ask ? fee : undefined} press={press}>
          Review
        </GoBar>,
      ),
    );
    return box.querySelector('button')!;
  };
  const tap = (button: HTMLButtonElement) =>
    act(() => {
      button.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    });
  try {
    const review = show(false);
    const grant = show(true);
    tap(grant);
    expect(start).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(SEEN));
    tap(review);
    expect(start).not.toHaveBeenCalled();
    tap(grant);
    expect(start).toHaveBeenCalledTimes(1);
    const back = show(false);
    act(() => void vi.advanceTimersByTime(SEEN));
    tap(grant);
    expect(press).not.toHaveBeenCalled();
    tap(back);
    expect(press).toHaveBeenCalledTimes(1);
  } finally {
    act(() => root.unmount());
    box.remove();
    vi.useRealTimers();
  }
});

// The review reads twice before it stands, so it is asked when the finger comes down. A button that grants something first, or that can't be pressed, asks for nothing.
test('the finger on Review begins it, and on a button that does something else it begins nothing', () => {
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    begins = vi.fn(),
    fee = { words: 'Agree to the fee', start: async () => {} };
  const down = (off: boolean, step?: typeof fee) => {
    act(() =>
      root.render(
        <GoBar off={off} step={step} press={() => {}} begins={begins}>
          Review
        </GoBar>,
      ),
    );
    act(() => void box.querySelector('button')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true })));
    return begins.mock.calls.length;
  };
  try {
    expect(down(false)).toBe(1);
    expect(down(true)).toBe(1);
    expect(down(false, fee)).toBe(1);
  } finally {
    act(() => root.unmount());
    box.remove();
  }
});

// Catches: a visitor picks an amount, and the button stays dark with no way on.
test('the button of a visitor’s order leads to the sign-in', async () => {
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    leave = vi.fn(),
    partial = <T,>(some: Partial<T>): T => some as T,
    now: Known<Who> = { is: 'known', value: partial<Who>({ as: 'visitor', name: null, blocked: 'Sign in to trade.' }), at: 0 },
    plug = partial<Plug>({ who: { read: () => now, watch: () => () => {} } });
  function Bar() {
    const asks = useStepOf({ field: 'account', words: 'Sign in to trade.', weight: 'stops' });
    return (
      <GoBar off step={asks} press={() => {}}>
        Review
      </GoBar>
    );
  }
  try {
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug, leave })}>
          <Bar />
        </HouseIs.Provider>,
      ),
    );
    const button = box.querySelector('button')!;
    expect(button.textContent).toBe('Sign in');
    await act(async () => button.click());
    expect(leave).toHaveBeenCalledWith({ room: 'door' });
  } finally {
    act(() => root.unmount());
    box.remove();
  }
});

function type(field: HTMLInputElement, text: string) {
  act(() => {
    field.dispatchEvent(new Event('beforeinput', { bubbles: true }));
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

// Catches: typing 57000 over the offered stop sent 5700058200 to the form (#17765). Both are valid prices. Only the delayed cursor exposes it.
test('the first edit replaces the offered stop, then the cursor is free', () => {
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    set = vi.fn();
  try {
    act(() => root.render(<End name="Stop" on pick={() => {}} text={null} value="58200" far="" set={set} mark="60000" />));
    const price = box.querySelector('input')!,
      cursor = () => {
        price.setSelectionRange(0, 0);
        document.dispatchEvent(new Event('selectionchange'));
      };
    act(() => price.focus());
    cursor();
    const next = price.value.slice(0, price.selectionStart!) + '57000' + price.value.slice(price.selectionEnd!);
    type(price, next);
    expect(set).toHaveBeenCalledWith('57000');
    cursor();
    expect(price.selectionEnd).toBe(0);
  } finally {
    act(() => root.unmount());
    box.remove();
  }
});

// Catches: an offered stop that follows the market while the finger is in its field, so that 58.70 stood behind it as ".40658.70".
test('an offered stop that moves stays chosen until something is typed', () => {
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    show = (value: string) =>
      act(() => root.render(<End name="Stop" on pick={() => {}} text={null} value={value} far="" set={() => {}} mark="60" />)),
    chosen = () => [price().selectionStart, price().selectionEnd],
    price = () => box.querySelector('input')!;
  try {
    show('59.406');
    act(() => price().focus());
    show('59.4');
    expect([price().value, ...chosen()]).toEqual(['59.4', 0, 4]);
    // A second touch puts the cursor where it is wanted, and there it stays.
    price().dispatchEvent(new Event('pointerdown', { bubbles: true }));
    price().setSelectionRange(1, 1);
    show('59.4');
    expect(chosen()).toEqual([1, 1]);
  } finally {
    act(() => root.unmount());
    box.remove();
  }
});

// Catches: a comma multiplying a coin amount by 1,000 or a typed amount leaving Max selected.
// A parser alone never sees the available balance, the current price, or the picked share.
test('the phone resolves ambiguous input in its own field when the keyboard closes', () => {
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box);
  function Fields() {
    const [text, set] = useState(''),
      [share, pick] = useState<string | null>('1'),
      [stop, place] = useState<string | null>(null);
    return (
      <>
        <Amount label="Sell" text={text} set={set} unit="BTC" have="10" share={share} pick={pick} />
        <End name="Stop" on pick={() => {}} text={stop} value="42500" far="" set={place} mark="50000" />
      </>
    );
  }
  try {
    act(() => root.render(<Fields />));
    const amount = box.querySelector('input')!,
      price = box.querySelectorAll('input')[1]!,
      enter = (field: HTMLInputElement, text: string) => {
        act(() => field.focus());
        type(field, text);
        expect(field.value).toBe(text);
        act(() => {
          field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        });
        return field.value;
      };
    expect(enter(amount, '1,234')).toBe('1.234');
    expect(box.querySelector('[aria-pressed=true]')).toBeNull();
    act(() => box.querySelector('button')!.click());
    expect(amount.value).toBe('');
    expect(enter(amount, '1,000')).toBe('1000');
    expect(enter(price, '1,234')).toBe('1234');
    expect(enter(price, '')).toBe('42500');
  } finally {
    act(() => root.unmount());
    box.remove();
  }
});

// Catches: "You can’t undo it." standing twice on the phone's send form, once from the warning Say shows and once from the list of dangers (seen on the beta, 25 Dec 2026).
test('the phone send form says each warning once', () => {
  const partial = <T,>(some: Partial<T>): T => some as T,
    live = <T,>(value: T): Live<T> => {
      const now = { is: 'known', value, at: 0 } as const;
      return { read: () => now, watch: () => () => undefined };
    };
  const undo = 'You can’t undo it.',
    network = 'It arrives on Hyperliquid. Make sure the recipient accepts USDC there.';
  const way = partial<Way>({
      id: 'w',
      from: 'wallet',
      to: 'somebody',
      asset: 'USDC',
      most: '10',
      least: null,
      fee: '0',
      feeWords: '',
      takes: null,
      needs: [],
      legs: 1,
      off: null,
      dangers: [undo, network],
    }),
    preview = partial<MoneyPreview>({
      problems: [
        { field: 'amount', words: undo, weight: 'warns' },
        { field: 'amount', words: network, weight: 'warns' },
      ],
      way,
      amount: null,
      fee: null,
      arrives: null,
      takes: null,
      from: null,
      to: null,
      risk: null,
    }),
    plug = partial<Plug>({
      money: partial<NonNullable<Plug['money']>>({
        people: live([]),
        ways: live([way]),
        preview: () => preview,
      }),
      holdings: live([]),
      positions: live([]),
      account: live(partial<Account>({})),
      markets: live([]),
    }),
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box);
  try {
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <SendForm to={`0x${'a'.repeat(40)}`} name={null} amount="1" at={0} />
        </HouseIs.Provider>,
      ),
    );
    const text = box.textContent ?? '';
    expect(text.split(undo).length - 1).toBe(1);
    expect(text.split(network).length - 1).toBe(1);
  } finally {
    act(() => root.unmount());
    box.remove();
  }
});

// Catches: a transfer's From or To label put on a separate line from its choices (#17641).
// The two rows must also keep their sides and the amount in agreement when the source changes.
test('the phone reviews the selected route with an amount from that source only', () => {
  const partial = <T,>(some: Partial<T>): T => some as T;
  const live = <T,>(value: T): Live<T> => {
    const now = { is: 'known', value, at: 1 } as const;
    return { read: () => now, watch: () => () => undefined };
  };
  const ways = [
    partial<Way>({ from: 'trading', to: 'wallet', most: '42.01' }),
    partial<Way>({ from: 'wallet', to: 'trading', most: '110.05' }),
    partial<Way>({ from: 'wallet', to: 'spending', most: '110.05' }),
  ];
  const why = 'Your waiting ETH order can open a trade, so up to $303.30 stays behind it.',
    places = [partial<Place>({ where: 'trading', because: [{ what: 'order', market: null, words: why }] })];
  const preview = vi.fn(() => partial<MoneyPreview>({ problems: [], fee: null, way: null }));
  const plug = partial<Plug>({
    money: partial<NonNullable<Plug['money']>>({ ways: live(ways), places: live(places), preview }),
    account: live(partial<Account>({})),
    markets: live([]),
    holdings: live([]),
    positions: live([]),
  });
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    open = vi.fn();
  const button = (where: Element, label: string) => [...where.querySelectorAll('button')].find((b) => b.textContent === label)!;
  const press = (where: Element, label: string) => act(() => button(where, label).click());
  try {
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <Opens.Provider value={open}>
            <ShiftForm from="trading" to="wallet" at={2} />
          </Opens.Provider>
        </HouseIs.Provider>,
      ),
    );
    const group = (name: string) => box.querySelector<HTMLElement>('[role="group"][aria-label="' + name + '"]')!;
    const from = group('From'),
      to = group('To');
    for (const row of [from, to]) {
      expect(row.querySelector(':scope > span')?.textContent).toBe(row.getAttribute('aria-label'));
      // phone.css makes these other, stacked pairs display as blocks even inside a flex row.
      expect(row.matches('.two:not(.fct, .y-row)')).toBe(false);
    }
    // Catches: a sum that may leave, with no word on why it isn't all of it, and that word beside another place's sum.
    expect(box.textContent).toContain(why);
    press(box, '50%');
    expect(preview).toHaveBeenLastCalledWith({ do: 'move', asset: 'USDC', from: 'trading', to: 'wallet', amount: '21' });
    press(from, 'Wallet');
    expect(button(from, 'Wallet').getAttribute('aria-pressed')).toBe('true');
    expect(button(to, 'Trading').getAttribute('aria-pressed')).toBe('true');
    expect(box.textContent).not.toContain(why);
    press(box, 'Review');
    expect(open).not.toHaveBeenCalled();
    press(to, 'Spending');
    press(box, '50%');
    press(box, 'Review');
    expect(open).toHaveBeenCalledExactlyOnceWith(
      { k: 'suremoney', draft: { do: 'move', asset: 'USDC', from: 'wallet', to: 'spending', amount: '55.02' } },
      2,
    );
  } finally {
    act(() => root.unmount());
    box.remove();
  }
});

// Catches: a phone's withdrawal that knows only the own wallet; and one to an address that is taken from the wallet, because that one has some too.
test('the phone offers an address beside the own wallet, and that withdrawal leaves trading', () => {
  const partial = <T,>(some: Partial<T>): T => some as T,
    live = <T,>(value: T): Live<T> => {
      const now = { is: 'known', value, at: 1 } as const;
      return { read: () => now, watch: () => () => undefined };
    },
    to = `0x${'a'.repeat(40)}`,
    way = partial<Way>({ asset: 'USDC', off: null, needs: [], dangers: [], feeWords: 'TEST' }),
    known = (value: Way[]): Known<Way[]> => ({ is: 'known', value, at: 1 }),
    own: Way = { ...way, from: 'wallet', to: 'somebody', most: '20' },
    why = 'No USDC in your trading account can be withdrawn now.';
  let ways = known([{ ...way, from: 'trading', to: 'wallet', most: '100' }, own, { ...way, from: 'trading', to: 'somebody', most: '99' }]);
  const plug = partial<Plug>({
      money: partial<NonNullable<Plug['money']>>({
        ways: {
          read: () => ways,
          watch: () => () => undefined,
        },
        people: live([]),
        places: live([]),
        gaps: live([]),
        preview: () => partial<MoneyPreview>({ problems: [], fee: null, way: null }),
      }),
      account: live(partial<Account>({})),
      markets: live([]),
      holdings: live([]),
      positions: live([]),
    }),
    box = document.body.appendChild(document.createElement('div')),
    open = vi.fn();
  const show = (form: JSX.Element) => {
      const root = createRoot(box);
      act(() =>
        root.render(
          <HouseIs.Provider value={partial<House>({ plug })}>
            <Opens.Provider value={open}>{form}</Opens.Provider>
          </HouseIs.Provider>,
        ),
      );
      return root;
    },
    press = (words: string) => act(() => [...box.querySelectorAll('button')].find((b) => b.textContent === words)!.click());
  let root = show(<ShiftForm from="trading" to="wallet" amount="50" at={2} />);
  try {
    press('An address');
    expect(open).toHaveBeenLastCalledWith({ k: 'people', from: 'trading', amount: '50' }, 2);
    act(() => root.unmount());
    root = show(<SendForm to={to} name={null} amount="50" leaves="trading" at={3} />);
    press('Review');
    expect(open).toHaveBeenLastCalledWith({ k: 'suremoney', draft: { do: 'send', asset: 'USDC', amount: '50', from: 'trading', to } }, 3);
    act(() => root.unmount());

    // Trading can give nothing now, and the wallet could: it says why, and never takes the wallet's money instead.
    ways = known([own, { ...way, from: 'trading', to: 'somebody', most: '0', off: { words: why, until: null } }]);
    open.mockClear();
    root = show(<SendForm to={to} name={null} amount="5" leaves="trading" at={3} />);
    expect(box.textContent).toContain(why);
    press('Review');
    expect(open).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    box.remove();
  }
});

// Catches: "Dollars in your wallet $0.00 → $0.20" on the form and its review while the wallet, with $717.17 in it, was still being read (#19572).
test.each(['form', 'review'] as const)('the %s of a withdrawal tells what is in the wallet only once the wallet is read', async (what) => {
  vi.useFakeTimers();
  const partial = <T,>(some: Partial<T>): T => some as T,
    cell = <T,>(now: Known<T>) => {
      const told = new Set<() => void>();
      return {
        read: () => now,
        watch: (tell: () => void) => (told.add(tell), () => void told.delete(tell)),
        set(next: Known<T>) {
          now = next;
          for (const tell of told) tell();
        },
      };
    },
    live = <T,>(value: T): Live<T> => cell<T>({ is: 'known', value, at: 1 });
  const holdings = cell<readonly Holding[]>({ is: 'loading' }),
    gaps = cell<readonly Gap[]>({ is: 'loading' }),
    preview = partial<MoneyPreview>({ amount: '1.2', fee: '1', arrives: '0.2', problems: [], takes: 10, from: null, to: null, risk: null }),
    draft = { do: 'move', asset: 'USDC', amount: '1.2', from: 'trading', to: 'wallet' } as const,
    plug = partial<Plug>({
      money: partial<Money>({
        ways: live([partial<Way>({ from: 'trading', to: 'wallet', asset: 'USDC', most: '42.01' })]),
        people: live([]),
        moves: live([]),
        gaps,
        preview: () => preview,
        review: async () => partial<MoneyReviewed>({ id: 'm', until: Date.now() + 60_000, preview, words: 'TEST', steps: [], must: [] }),
      }),
      account: live(partial<Account>({})),
      who: live(partial<Who>({ as: 'person' })),
      markets: live([]),
      holdings,
      positions: live([]),
    }),
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box);
  try {
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <Opens.Provider value={vi.fn()}>
            {what === 'form' ? <ShiftForm from="trading" to="wallet" amount="1.2" at={2} /> : <PhoneSureMoney draft={draft} at={2} />}
          </Opens.Provider>
        </HouseIs.Provider>,
      ),
    );
    await act(async () => void (await vi.advanceTimersByTimeAsync(200)));
    const says = (now: Known<readonly Holding[]>, lacks: Known<readonly Gap[]>) => {
      act(() => {
        gaps.set(lacks);
        holdings.set(now);
      });
      return box.textContent;
    };
    const known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 1 }),
      rows = [partial<Holding>({ asset: 'USDC', where: 'wallet', amount: '717.17' })],
      silent = partial<Gap>({ id: 'wallet-Base', where: 'wallet', words: 'TEST', asset: null, amount: null });
    // the rest of the page stands already
    expect(box.textContent).toContain('$0.20');
    expect(box.textContent).not.toContain('Dollars in your wallet');
    expect(says({ is: 'unknown', why: 'TEST' }, { is: 'unknown', why: 'TEST' })).not.toContain('Dollars in your wallet');
    expect(says(known([]), known([silent]))).not.toContain('Dollars in your wallet');
    // one network of two answered: what it holds isn't all there is
    expect(says(known(rows), known([silent]))).not.toContain('Dollars in your wallet');
    expect(says(known(rows), known([]))).toContain('Dollars in your wallet$717.17 → $717.37');
    // read, and really empty
    expect(says(known([]), known([]))).toContain('Dollars in your wallet$0.00 → $0.20');
  } finally {
    act(() => root.unmount());
    box.remove();
    vi.useRealTimers();
  }
});

// Catches: the safe size scrolled away or half hidden under the bar with Review (#18811), where nobody reads it before they go on.
test.each(['trade', 'buy'] as const)('the safe size of a %s stands in the bar with Review and fills in the amount', (what) => {
  const partial = <T,>(some: Partial<T>): T => some as T,
    live = <T,>(value: T): Live<T> => {
      const now = { is: 'known', value, at: 1 } as const;
      return { read: () => now, watch: () => () => undefined };
    },
    short = { equity: '10000', free: '10000', marginUsed: '0' };
  const preview = (draft: Draft): Preview => {
    const size = draft.do === 'open' && draft.size.in === 'quote' ? draft.size.amount : '0',
      safe = Number(size) <= 2500;
    return partial<Preview>({
      problems: [],
      size: '0.03',
      value: size,
      price: '100000',
      worst: '100000',
      liquidation: { before: null, after: null },
      ifStop: null,
      ifTarget: null,
      before: short,
      after: short,
      impact: {
        status: safe ? 'safe' : 'danger',
        unknownReasons: [],
        withdrawableBefore: '10000',
        withdrawableAfter: '9400',
        tradesInDanger: [],
        billsInDanger: safe
          ? []
          : [
              {
                id: 'rent',
                name: 'Rent',
                amount: '9500',
                dueDays: 6,
                availableAfter: '9400',
                shortfallBefore: '0',
                shortfallAfter: '100',
                beforeLiquidation: false,
              },
            ],
        smallestCut: {
          is: safe ? 'none_needed' : 'cut',
          maxSafeSize: safe ? null : '0.025',
          minCutBase: null,
          minCutQuote: null,
          belowMinOrder: false,
        },
      },
    });
  };
  const market = partial<Market>({
      id: 'BTC-PERP',
      base: 'BTC',
      quote: 'USDC',
      kind: 'perp',
      open: true,
      maxLeverage: 40,
      sizeStep: '0.001',
      priceStep: () => '1',
      minValue: '10',
    }),
    asset = live(
      partial<Asset>({
        id: 'BTC',
        symbol: 'BTC',
        name: 'Bitcoin',
        main: 'BTC-PERP',
        markets: ['BTC-PERP'],
        own: 'BTC-PERP',
        future: 'BTC-PERP',
      }),
    ),
    quote = live(partial<Quote>({ mark: '100000', bid: '99999', ask: '100000', change24h: '0' })),
    none = live([]),
    plug = partial<Plug>({
      mode: 'test',
      who: live({ as: 'person', name: 'A', blocked: null } as never),
      account: live(partial<Account>(short)),
      positions: none,
      orders: none,
      holdings: none,
      fills: none,
      markets: live([market]),
      quote: () => quote,
      book: () => live({ bids: [], asks: [] }),
      candles: () => Object.assign(live([]), { older: async () => false }),
      preview,
      daily: partial<NonNullable<Plug['daily']>>({
        asset: () => asset,
        assets: none,
        swap: (ask) =>
          partial<Swap>({
            problems: [],
            draft: {
              do: 'open',
              market: 'BTC-PERP',
              side: 'long',
              size: { in: 'quote', amount: 'give' in ask ? ask.give : '0' },
              kind: 'market',
              stop: 'none',
              target: 'none',
            },
          }),
      }),
    }),
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box);
  try {
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          {what === 'trade' ? (
            <TradeForm page={{ k: 'trade', id: 'BTC', market: 'BTC-PERP', side: 'long', amount: '3000' }} at={0} />
          ) : (
            <SwapForm id="BTC" way="buy" amount="3000" at={0} />
          )}
        </HouseIs.Provider>,
      ),
    );
    const cut = [...box.querySelectorAll('button')].find((b) => b.textContent === 'Cut to $2,500')!,
      review = [...box.querySelectorAll('button')].find((b) => b.textContent === 'Review')!;
    expect(cut.closest('.sh-body')).toBeNull();
    expect(review.parentElement!.contains(cut)).toBe(true);
    act(() => cut.click());
    expect(box.querySelector('input')!.value).toBe('2500');
    expect(box.textContent).not.toContain('Cut to');
  } finally {
    act(() => root.unmount());
    box.remove();
  }
});

// Catches: a breakout that is bought at once, waits on the wrong side, or has its stop loss counted from the price of now.
test('a stop entry waits past the price of now, and its stop loss is counted from there', () => {
  const partial = <T,>(some: Partial<T>): T => some as T,
    live = <T,>(value: T): Live<T> => {
      const now = { is: 'known', value, at: 1 } as const;
      return { read: () => now, watch: () => () => undefined };
    },
    none = live([]),
    asked: Draft[] = [],
    asset = partial<Asset>({ id: 'BTC', symbol: 'BTC', name: 'Bitcoin', main: 'BTC-PERP', markets: ['BTC-PERP'], future: 'BTC-PERP' }),
    market = partial<Market>({
      id: 'BTC-PERP',
      base: 'BTC',
      quote: 'USDC',
      kind: 'perp',
      open: true,
      maxLeverage: 40,
      sizeStep: '0.001',
      priceStep: () => '1',
      minValue: '10',
    }),
    quote = live(partial<Quote>({ mark: '100000', bid: '99999', ask: '100000', high24h: '101000', low24h: '99000', change24h: '0' })),
    plugOf = (offers: boolean) =>
      partial<Plug>({
        mode: 'test',
        account: live(partial<Account>({ equity: '10000', free: '10000', marginUsed: '0' })),
        positions: none,
        orders: none,
        holdings: none,
        fills: none,
        markets: live([market]),
        stopEntries: live(offers),
        quote: () => quote,
        book: () => live({ bids: [], asks: [] }),
        candles: () => Object.assign(live([]), { older: async () => false }),
        kept: <T,>(_name: string, first: T) => ({ ...live(first), set: () => undefined }),
        preview: (draft) => (asked.push(draft), partial<Preview>({ problems: [], liquidation: { before: null, after: null } })),
        daily: partial<NonNullable<Plug['daily']>>({ asset: () => live(asset), assets: none }),
      }),
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    named = (name: string) => [...box.querySelectorAll('button')].find((b) => b.textContent === name),
    show = (side: 'long' | 'short', offers = true) =>
      act(() =>
        root.render(
          <HouseIs.Provider value={partial<House>({ plug: plugOf(offers) })}>
            <TradeForm key={`${side}${offers}`} page={{ k: 'trade', id: 'BTC', market: 'BTC-PERP', side, amount: '1000' }} at={0} />
          </HouseIs.Provider>,
        ),
      ),
    last = () => asked.at(-1) as Extract<Draft, { do: 'open' }>;
  try {
    show('long', false);
    expect(named('Stop entry')).toBeUndefined();
    show('long');
    act(() => named('Stop entry')!.click());
    expect(last()).toMatchObject({ do: 'open', kind: 'market', when: '101000' });
    expect(Number(last().stop)).toBeLessThan(101_000);
    expect(Number(last().stop)).toBeGreaterThan(95_000);
    act(() => named('+3%')!.click());
    expect(last().when).toBe('103000');
    expect(box.textContent).toContain(
      'Buys once the mark price rises to the trigger. The exchange holds the order, also with the app closed.',
    );
    act(() => named('Market')!.click());
    expect(last()).not.toHaveProperty('when');
    show('short');
    act(() => named('Stop entry')!.click());
    expect(last()).toMatchObject({ side: 'short', when: '99000' });
    expect(Number(last().stop)).toBeGreaterThan(99_000);
  } finally {
    act(() => root.unmount());
    box.remove();
  }
});

// Catches: a first order that can't be placed, because the stop loss the form had suggested for a loss stayed where it was when the buying price went below it.
test.each([
  ['long', '−2%'],
  ['short', '+2%'],
] as const)('the exit a %s was offered follows its price after a change of unit, and a typed one stays', (side, step) => {
  localStorage.setItem('intafaced:switch:one-line', 'on');
  const partial = <T,>(some: Partial<T>): T => some as T,
    live = <T,>(value: T): Live<T> => {
      const now = { is: 'known', value, at: 1 } as const;
      return { read: () => now, watch: () => () => undefined };
    },
    none = live([]),
    asked: Draft[] = [],
    asset = partial<Asset>({ id: 'BTC', symbol: 'BTC', name: 'Bitcoin', main: 'BTC-PERP', markets: ['BTC-PERP'], future: 'BTC-PERP' }),
    market = partial<Market>({
      id: 'BTC-PERP',
      base: 'BTC',
      quote: 'USDC',
      kind: 'perp',
      open: true,
      maxLeverage: 40,
      sizeStep: '0.001',
      priceStep: () => '1',
      minValue: '10',
    }),
    quote = live(partial<Quote>({ mark: '100000', bid: '99999', ask: '100000', high24h: '101000', low24h: '99000', change24h: '0' })),
    plug = partial<Plug>({
      mode: 'test',
      account: live(partial<Account>({ equity: '10000', free: '10000', marginUsed: '0' })),
      positions: none,
      orders: none,
      holdings: none,
      fills: none,
      markets: live([market]),
      quote: () => quote,
      book: () => live({ bids: [], asks: [] }),
      candles: () => Object.assign(live([]), { older: async () => false }),
      kept: <T,>(name: string, first: T) => ({ ...live(name === 'phone:order-unit' ? ('loss' as T) : first), set: () => undefined }),
      preview: (draft) => (asked.push(draft), partial<Preview>({ problems: [], liquidation: { before: null, after: null } })),
      daily: partial<NonNullable<Plug['daily']>>({ asset: () => live(asset), assets: none }),
    }),
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    press = (name: string) => {
      const button = [...box.querySelectorAll('button')].find((b) => b.textContent === name);
      if (!button) throw new Error(`No button ${name}`);
      act(() => button.click());
    },
    field = () => box.querySelector<HTMLInputElement>(`[aria-label="Stop loss, a price"]`)!,
    write = (input: HTMLInputElement, value: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }),
    last = () => {
      const draft = asked.at(-1);
      if (draft?.do !== 'open') throw new Error('No order was asked about');
      return { price: Number(draft.price), stop: Number(draft.stop) };
    },
    clear = ({ price, stop }: { price: number; stop: number }) => (side === 'long' ? stop < price : stop > price);
  try {
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <TradeForm page={{ k: 'trade', id: 'BTC', market: 'BTC-PERP', side }} at={0} />
        </HouseIs.Provider>,
      ),
    );
    press('Details');
    const offered = field().value;
    press('Worth');
    // the unit alone changes nothing
    expect(field().value).toBe(offered);
    write(box.querySelector('input')!, '60');
    press('Limit');
    press(step);
    expect(clear(last())).toBe(true);
    write(field(), side === 'long' ? '90000' : '110000');
    press(side === 'long' ? '−5%' : '+5%');
    expect(last().stop).toBe(side === 'long' ? 90000 : 110000);
  } finally {
    act(() => root.unmount());
    box.remove();
    localStorage.clear();
  }
});

// Catches: an amount that fills itself in on the phone, a form that jumps when the smaller size comes late, or a frame that stays chosen under another amount.
test('while money is away from trading the usual size made smaller stands under the amount, to press', () => {
  localStorage.setItem('intafaced:switch:one-line', 'on');
  const partial = <T,>(some: Partial<T>): T => some as T,
    live = <T,>(value: T): Live<T> => {
      const now = { is: 'known', value, at: 1 } as const;
      return { read: () => now, watch: () => () => undefined };
    },
    none = live([]),
    opened = vi.fn(),
    asked: Draft[] = [];
  let moves: Known<readonly Move[]> = { is: 'loading' };
  const heard = new Set<() => void>(),
    took = partial<Move>({
      asset: 'USDC',
      amount: '5000',
      state: 'arrived',
      from: { where: 'trading' },
      to: { where: 'wallet' },
      startedAt: 2,
    }),
    plug = partial<Plug>({
      mode: 'test',
      account: live(partial<Account>({ equity: '5000', free: '5000', marginUsed: '0' })),
      positions: none,
      orders: none,
      holdings: none,
      fills: none,
      records: live<readonly OrderRecord[]>([]),
      usualSize: { ...live<UsualKept | null>({ asset: 'USDC', since: 1, usual: '994.65', larger: 0 }), set: () => undefined },
      money: partial<Money>({ crossed: { read: () => moves, watch: (run) => (heard.add(run), () => void heard.delete(run)) } }),
      markets: live([
        partial<Market>({
          id: 'BTC-PERP',
          base: 'BTC',
          quote: 'USDC',
          kind: 'perp',
          open: true,
          maxLeverage: 40,
          sizeStep: '0.001',
          priceStep: () => '1',
          minValue: '10',
        }),
      ]),
      quote: () =>
        live(partial<Quote>({ mark: '100000', bid: '99999', ask: '100000', high24h: '101000', low24h: '99000', change24h: '0' })),
      book: () => live({ bids: [], asks: [] }),
      candles: () => Object.assign(live([]), { older: async () => false }),
      kept: <T,>(name: string, first: T) => ({ ...live(name === 'phone:order-unit' ? ('quote' as T) : first), set: () => undefined }),
      preview: (draft) => (asked.push(draft), partial<Preview>({ problems: [], liquidation: { before: null, after: null } })),
      daily: partial<NonNullable<Plug['daily']>>({
        asset: () => live(partial<Asset>({ id: 'BTC', symbol: 'BTC', name: 'Bitcoin', markets: ['BTC-PERP'], future: 'BTC-PERP' })),
        assets: none,
      }),
    }),
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    line = () => box.querySelector('.smallerLine'),
    amount = () => box.querySelector('input')!,
    offer = () => line()!.querySelector('button')!,
    write = (value: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(amount(), value);
        amount().dispatchEvent(new Event('input', { bubbles: true }));
      });
  try {
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <Opens.Provider value={opened}>
            <TradeForm page={{ k: 'trade', id: 'BTC', market: 'BTC-PERP', side: 'long' }} at={0} />
          </Opens.Provider>
        </HouseIs.Provider>,
      ),
    );
    // its place is there before its words
    expect(line()?.textContent).toBe('');
    moves = { is: 'known', value: [took], at: 1 };
    act(() => heard.forEach((run) => run()));
    expect(line()?.textContent).toBe('You took out $5,000.Your usual $995 is now$497');
    expect(amount().value).toBe('');
    act(() => offer().click());
    expect(amount().value).toBe('497');
    expect(asked.at(-1)).toMatchObject({ do: 'open', size: { in: 'quote', amount: '497' } });
    expect(offer().getAttribute('aria-pressed')).toBe('true');
    write('800');
    expect(offer().getAttribute('aria-pressed')).toBe('false');
    act(() => [...box.querySelectorAll('button')].find((b) => b.textContent === 'Review')!.click());
    // the review learns what stood beside it, so that a larger order counts once it went out
    expect(opened).toHaveBeenCalledWith(expect.objectContaining({ k: 'sure', beside: '497' }), 0);
  } finally {
    act(() => root.unmount());
    box.remove();
    localStorage.clear();
  }
});

type Bells = NonNullable<NonNullable<Plug['daily']>['alerts']>;
// Catches: a refused removal of an alert whose words stay after the next one went through, and which keeps "Save alert" off meanwhile (#19912).
test('an alert that could not be taken away leaves the form usable, and its words go with the next try', async () => {
  const partial = <T,>(some: Partial<T>): T => some as T,
    live = <T,>(value: T): Live<T> => {
      const now = { is: 'known', value, at: 1 } as const;
      return { read: () => now, watch: () => () => undefined };
    },
    none = live([]),
    words = 'Our service didn’t take it, so nothing changed.',
    alert = (id: string, price: string) => partial<Alert>({ id, market: 'BTC-PERP', price, way: 'up', state: 'watching' }),
    make = vi.fn(async () => ({ refused: 'TEST', words: 'No room for another alert.' })),
    remove = vi.fn<Bells['remove']>().mockResolvedValueOnce({ refused: 'TEST', words }),
    plug = partial<Plug>({
      mode: 'test',
      who: live(partial<Who>({ as: 'person', blocked: null })),
      positions: none,
      orders: none,
      holdings: none,
      fills: none,
      markets: live([partial<Market>({ id: 'BTC-PERP', base: 'BTC', quote: 'USDC', kind: 'perp', open: true, priceStep: () => '1' })]),
      quote: () => live(partial<Quote>({ mark: '100000', high24h: '101000', low24h: '99000', change24h: '0' })),
      quotes: live({}),
      candles: () => Object.assign(live([]), { older: async () => false }),
      kept: <T,>(_: string, first: T) => ({ ...live(first), set: () => undefined }),
      daily: partial<NonNullable<Plug['daily']>>({
        asset: () => live(partial<Asset>({ id: 'BTC', symbol: 'BTC', name: 'Bitcoin', markets: ['BTC-PERP'], future: 'BTC-PERP' })),
        assets: none,
        alerts: partial<Bells>({
          ...live<Alerts>({ list: [alert('a', '110000'), alert('b', '120000')], watched: 'always', room: null }),
          look: () => ({ way: 'up', away: '0.05', problem: null }),
          make,
          remove,
        }),
      }),
    }),
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    set = () => [...box.querySelectorAll('button')].find((b) => b.textContent === 'Save alert')!,
    off = () => set().getAttribute('aria-disabled') === 'true',
    cross = () => box.querySelector<HTMLButtonElement>('[aria-label="Take this alert away"]')!;
  try {
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <AlertForm id="BTC" market="BTC-PERP" at={0} />
        </HouseIs.Provider>,
      ),
    );
    expect(off()).toBe(false);
    await act(async () => cross().click());
    expect(box.textContent).toContain(words);
    expect(off()).toBe(false);
    // the next try is on its way: what the last one said is over
    let answer: (done: Done) => void = () => undefined;
    remove.mockReturnValueOnce(new Promise((ok) => (answer = ok)));
    await act(async () => cross().click());
    expect(remove).toHaveBeenCalledTimes(2);
    expect(box.textContent).not.toContain(words);
    await act(async () => answer({ done: true }));
    expect(box.textContent).not.toContain(words);
    // a refusal of the alert itself still holds the button
    await act(async () => set().click());
    expect(make).toHaveBeenCalledTimes(1);
    expect(box.textContent).toContain('No room for another alert.');
    expect(off()).toBe(true);
  } finally {
    act(() => root.unmount());
    box.remove();
    localStorage.clear();
  }
});

function marginSheet(form = <MarginForm id="BTC" market="BTC-PERP" way="take" at={0} />) {
  const partial = <T,>(some: Partial<T>): T => some as T,
    live = <T,>(value: T): Live<T> => {
      const now = { is: 'known', value, at: 1 } as const;
      return { read: () => now, watch: () => () => undefined };
    },
    none = live([]),
    market = partial<Market>({ id: 'BTC-PERP', base: 'BTC', quote: 'USDC', kind: 'perp', open: true, priceStep: () => '1' }),
    asset = live(
      partial<Asset>({ id: 'BTC', symbol: 'BTC', name: 'Bitcoin', main: 'BTC-PERP', markets: ['BTC-PERP'], future: 'BTC-PERP' }),
    ),
    trade = partial<Position>({
      market: 'BTC-PERP',
      side: 'long',
      size: '0.01',
      entry: '100000',
      leverage: '10',
      margin: '400',
      marginMode: 'isolated',
    }),
    // What a pick comes to follows the price, as it does at the exchange.
    comes: Record<string, string> = {
      '70000': '30',
      '80000': '130',
      '85000': '170',
      '90000': '215',
      '95000': '251',
      '69930': '29.44',
      '79920': '129.3',
    };
  let quote = live(partial<Quote>({ mark: '100000' }));
  let most: string | null = '250.5';
  let says: Preview['problems'] = [];
  const open = vi.fn(),
    plug = partial<Plug>({
      mode: 'test',
      account: live(partial<Account>({ equity: '1000', free: '600', marginUsed: '400' })),
      positions: live([trade]),
      orders: none,
      holdings: none,
      fills: none,
      markets: live([market]),
      quote: () => quote,
      candles: () => Object.assign(live([]), { older: async () => false }),
      book: () => live(partial<Book>({})),
      marginFor: (_, price) => (comes[price] ? { change: 'take', amount: comes[price] } : null),
      preview: (draft) => {
        const amount = draft.do === 'margin' ? draft.amount : '0',
          liquidation = { before: '65000', after: '75000' };
        if (most === null) return partial<Preview>({ problems: [], liquidation });
        const above = cmp(amount, most) > 0;
        return partial<Preview>({
          after: partial<Preview['after']>({ free: '600' }),
          problems: above ? [{ field: 'size', weight: 'stops', words: 'Too much' }, ...says] : says,
          liquidation,
          ownMargin: {
            asset: 'USDC',
            most,
            keeps: '99.2912',
            before: { margin: '400', free: '600' },
            after: !above && cmp(amount, '0') > 0 ? { margin: sub('400', amount), free: add('600', amount) } : null,
          },
        });
      },
      daily: partial<NonNullable<Plug['daily']>>({ asset: () => asset, assets: none }),
    }),
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    show = () =>
      act(() =>
        root.render(
          <HouseIs.Provider value={partial<House>({ plug: { ...plug } })}>
            <Opens.Provider value={open}>{form}</Opens.Provider>
          </HouseIs.Provider>,
        ),
      ),
    field = () => box.querySelector<HTMLInputElement>('input[aria-label="Take out of this trade"]')!,
    button = (word: string) => [...box.querySelectorAll('button')].find((b) => b.textContent === word)!,
    marked = () => [...box.querySelectorAll('.f-amount + .f-chips button[aria-pressed="true"]')].map((b) => b.textContent);
  show();
  return {
    field,
    button,
    marked,
    open,
    price(mark: string) {
      quote = live(partial<Quote>({ mark }));
      show();
    },
    limit(next: string | null) {
      most = next;
      show();
    },
    problems(next: Preview['problems']) {
      says = next;
      show();
    },
    close() {
      act(() => root.unmount());
      box.remove();
    },
    box,
  };
}

// Catches: a pick under the margin of an open trade that emptied the amount instead of filling it, or that lost its mark at the next price (#20302).
test('a pick of margin stands in the amount and stays marked while the price moves, until somebody types', () => {
  const { field, button, marked, price, close, box } = marginSheet();
  try {
    expect(marked()).toEqual([]);
    act(() => button('20%').click());
    expect(field().value).toBe('130');
    expect(marked()).toEqual(['20%']);
    // The price moves: what was picked keeps its amount and its mark.
    price('99900');
    expect(field().value).toBe('130');
    expect(marked()).toEqual(['20%']);
    act(() => button('Most').click());
    expect(field().value).toBe('250.5');
    expect(marked()).toEqual(['Most']);
    type(field(), '40');
    expect(field().value).toBe('40');
    expect(marked()).toEqual([]);
    // The other way begins empty, with nothing marked.
    act(() => button('Most').click());
    act(() => button('Add margin').click());
    expect(box.querySelector<HTMLInputElement>('input[aria-label="Put into this trade"]')!.value).toBe('');
    expect(marked()).toEqual([]);
  } finally {
    close();
  }
});

// Catches: the row a cent under the sentence below it, which rounds what has to stay up (#23162).
test('the minimum margin is rounded up, as in the sentence that refuses more', () => {
  const { close, box } = marginSheet();
  try {
    const row = [...box.querySelectorAll('.facts > *')].find((x) => x.textContent!.startsWith('Minimum margin'))!;
    expect(row.textContent).toBe('Minimum margin$99.30');
  } finally {
    close();
  }
});

// Catches: Most staying marked with a refused amount (#20696). Moving the price alone leaves the test limit fixed.
test('Most follows the limit through Review until a typed amount or a percentage takes its place', () => {
  const { field, button, marked, open, limit, close, box } = marginSheet();
  try {
    act(() => button('Most').click());
    limit('250.499');
    expect(button('Review').getAttribute('aria-disabled')).toBeNull();
    expect(field().value).toBe('250.49');
    expect(box.querySelector('.facts')!.textContent).toContain('$149.51');
    expect(marked()).toEqual(['Most']);
    act(() => button('Review').click());
    expect(open).toHaveBeenCalledWith(
      { k: 'sure', draft: { do: 'margin', market: 'BTC-PERP', change: 'take', amount: '250.49', most: true } },
      0,
    );
    limit('251.237');
    expect(field().value).toBe('251.23');
    expect(marked()).toEqual(['Most']);
    for (const missing of [null, '0']) {
      limit(missing);
      expect(field().value).toBe('251.23');
      expect(button('Review').getAttribute('aria-disabled')).toBe('true');
      limit('250.8');
      expect(field().value).toBe('250.8');
      expect(marked()).toEqual(['Most']);
      limit('251.237');
    }
    type(field(), '40');
    type(field(), '251.23');
    limit('252');
    expect(field().value).toBe('251.23');
    expect(marked()).toEqual([]);
    // What somebody typed is exact, also where it is the same figure.
    act(() => button('Review').click());
    expect(open).toHaveBeenLastCalledWith({ k: 'sure', draft: { do: 'margin', market: 'BTC-PERP', change: 'take', amount: '251.23' } }, 0);
    limit('250.5');
    act(() => button('Most').click());
    act(() => button('20%').click());
    limit('253');
    expect(field().value).toBe('130');
    expect(marked()).toEqual(['20%']);
  } finally {
    close();
  }
});

// Catches: Review off under a valid amount while the line over it only says how much can come out, and why stands somewhere else in the sheet (#21095).
test('Review of a margin is on while the trade is read again, and where it is off the line over it says why, once', () => {
  const { field, button, problems, close, box } = marginSheet(),
    over = () => box.querySelector('.f-go .f-note')!.textContent!,
    off = () => button('Review').getAttribute('aria-disabled') === 'true',
    times = (words: string) => box.textContent!.split(words).length - 1;
  try {
    expect(over()).toContain('can come out');
    type(field(), '50');
    act(() => field().blur());
    expect(off()).toBe(false);
    problems([{ field: 'market', weight: 'warns', words: 'Checking what is open in BTC.', reading: true }]);
    expect(off()).toBe(false);
    expect(over()).toContain('can come out');
    expect(times('Checking what is open in BTC.')).toBe(1);
    problems([{ field: 'account', weight: 'stops', words: "What this trade holds can't be read right now." }]);
    expect(off()).toBe(true);
    expect(over()).toBe("What this trade holds can't be read right now.");
    expect(times("What this trade holds can't be read right now.")).toBe(1);
    problems([]);
    expect(off()).toBe(false);
    type(field(), '300');
    act(() => field().blur());
    expect(off()).toBe(true);
    expect(over()).toBe('Too much');
    // Nothing typed yet is no mistake: the line says what can come out.
    type(field(), '');
    expect(over()).toContain('can come out');
  } finally {
    close();
  }
});

// Catches: Review off under more than is open, and no word why (#23270).
test('closing more than is open says over the button how much there is, typing or not, and closes nothing', () => {
  const { button, open, close, box } = marginSheet(<CloseForm id="BTC" market="BTC-PERP" at={0} />),
    field = () => box.querySelector<HTMLInputElement>('.f-amount input')!,
    over = () => box.querySelector('.f-go .f-note')?.textContent ?? '',
    off = () => button('Review').getAttribute('aria-disabled') === 'true';
  try {
    act(() => field().focus());
    type(field(), '0.05');
    expect(over()).toBe('Your position is only 0.01 BTC');
    act(() => field().blur());
    expect(over()).toBe('Your position is only 0.01 BTC');
    expect(off()).toBe(true);
    act(() => button('Review').click());
    expect(open).not.toHaveBeenCalled();
    type(field(), '0.005');
    act(() => field().blur());
    expect(over()).toBe('');
    expect(off()).toBe(false);
  } finally {
    close();
  }
});

// Catches: a sheet without an amount says "Say which wallet you trade with." and has no button that does it.
test.each([
  ['a person', 'Choose your wallet'],
  ['a visitor', 'Sign in'],
] as const)('a long without an amount already offers %s the way on that it asks for', (as, words) => {
  const partial = <T,>(some: Partial<T>): T => some as T,
    live = <T,>(value: T): Live<T> => {
      const now = { is: 'known', value, at: 1 } as const;
      return { read: () => now, watch: () => () => undefined };
    },
    none = live([]),
    start = vi.fn(async () => {}),
    leave = vi.fn(),
    who = partial<Who>(
      as === 'a visitor'
        ? { as: 'visitor', name: null, blocked: 'Sign in to trade.' }
        : { as: 'person', blocked: 'Say which wallet you trade with.', next: { words: 'Choose your wallet', wallet: true, start } },
    ),
    plug = partial<Plug>({
      mode: 'test',
      who: live(who),
      positions: none,
      orders: none,
      holdings: none,
      fills: none,
      markets: live([partial<Market>({ id: 'BTC-PERP', base: 'BTC', quote: 'USDC', kind: 'perp', maxLeverage: 40, priceStep: () => '1' })]),
      quote: () => live(partial<Quote>({ mark: '100000', change24h: '0' })),
      book: () => live({ bids: [], asks: [] }),
      candles: () => Object.assign(live([]), { older: async () => false }),
      preview: () => partial<Preview>({ problems: [], liquidation: { before: null, after: null } }),
      daily: partial<NonNullable<Plug['daily']>>({
        asset: () => live(partial<Asset>({ id: 'BTC', symbol: 'BTC', name: 'Bitcoin', main: 'BTC-PERP', markets: ['BTC-PERP'] })),
        assets: none,
      }),
    }),
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box);
  try {
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug, leave })}>
          <TradeForm page={{ k: 'trade', id: 'BTC', market: 'BTC-PERP', side: 'long' }} at={0} />
        </HouseIs.Provider>,
      ),
    );
    const go = box.querySelector<HTMLButtonElement>('button.go')!;
    // Beside it stands the switch to Pro.
    expect(box.querySelector('.f-note > span')!.textContent).toBe(who.blocked);
    expect(go.textContent).toBe(words);
    expect(go.getAttribute('aria-disabled')).toBeNull();
    act(() => go.click());
    expect(as === 'a visitor' ? leave : start).toHaveBeenCalledTimes(1);
  } finally {
    act(() => root.unmount());
    box.remove();
  }
});

// A controlled amount can be restored by a redraw between native input and React's delegated change.
test('Worth keeps the first input even when the previous controlled value is restored during the event', () => {
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box);
  function Entry() {
    const [text, set] = useState('');
    return <Amount label="Worth" text={text} set={set} unit="$" share={null} pick={() => {}} />;
  }
  try {
    act(() => root.render(<Entry />));
    const field = box.querySelector('input')!;
    act(() => field.focus());
    field.addEventListener(
      'input',
      () => {
        field.value = '';
      },
      { once: true },
    );
    type(field, '600');
    expect(field.value).toBe('600');
    type(field, '60');
    expect(field.value).toBe('60');
  } finally {
    act(() => root.unmount());
    box.remove();
  }
});

// Catches: the phone saying nothing of what a large order pays to the book, while the desk does; and an order counted in Worth whose book nobody reads (#22237).
test('a large order on the phone says what it slips at market beside the spread', () => {
  const partial = <T,>(some: Partial<T>): T => some as T,
    live = <T,>(value: T): Live<T> => {
      const now = { is: 'known', value, at: 1 } as const;
      return { read: () => now, watch: () => () => undefined };
    },
    none = live([]),
    full: Known<Book> = { is: 'known', value: { bids: [], asks: [] }, at: 1 },
    /** As in the engine: the book is there, and with it what an order slips, only once somebody watches it. */
    levels: { now: Known<Book> } = { now: { is: 'loading' } },
    book: Live<Book> = { read: () => levels.now, watch: () => ((levels.now = full), () => undefined) },
    plug = partial<Plug>({
      mode: 'practice',
      who: live(partial<Who>({ as: 'person', blocked: null })),
      spreads: partial<NonNullable<Plug['spreads']>>({ orders: none }),
      positions: none,
      orders: none,
      holdings: none,
      fills: none,
      markets: live([partial<Market>({ id: 'BTC-PERP', base: 'BTC', quote: 'USDC', kind: 'perp', maxLeverage: 40, priceStep: () => '1' })]),
      quote: () => live(partial<Quote>({ mark: '100000', change24h: '0' })),
      book: () => book,
      candles: () => Object.assign(live([]), { older: async () => false }),
      preview: () =>
        partial<Preview>({
          problems: [],
          slippage: levels.now.is === 'known' ? '38.191' : null,
          fee: '20',
          liquidation: { before: null, after: null },
        }),
      daily: partial<NonNullable<Plug['daily']>>({
        asset: () => live(partial<Asset>({ id: 'BTC', symbol: 'BTC', name: 'Bitcoin', main: 'BTC-PERP', markets: ['BTC-PERP'] })),
        assets: none,
      }),
    }),
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box);
  try {
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <TradeForm page={{ k: 'trade', id: 'BTC', market: 'BTC-PERP', side: 'long', amount: '50000' }} at={0} />
        </HouseIs.Provider>,
      ),
    );
    expect(box.querySelector('.spreadField')?.textContent).toBe('Spread over timeEst. slippage $38.20');
  } finally {
    act(() => root.unmount());
    box.remove();
  }
});

// Catches: Spread over time flush with the sheet's edges, its words against the box until it is ticked (#21406).
test('Spread over time keeps the distance of the sheet from its edges, and has its style before the tick', () => {
  const read = (file: string) => readFileSync(`src/next/${file}`, 'utf8').replace(/\s+/g, ' ');
  expect(read('ui/phone/phone.css')).toMatch(/\.ph \.spreadField \{ padding: \S+ var\(--pad\); \}/);
  // The order on its way, on Home and on the coin's page.
  expect(read('ui/phone/phone.css')).toContain('.ph .spreadRows > .spreadLine { padding-inline: var(--pad); }');
  expect(read('ui/columns/spread.tsx')).toContain("import '../../base/spread-field.css';");
});
