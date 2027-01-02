// @vitest-environment happy-dom
import { act, useInsertionEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi, type Mock, onTestFinished } from 'vitest';
import { marginStore, pickIn } from '../../base/ticket-terms.ts';
import { HELD, letSee } from '../../base/first-picture.ts';
import { ONE_LINE_STORAGE_KEY } from '../../base/one-line.ts';
import { NOT_YET, still } from '../../base/known.ts';
import type { Account, Holding, Live, Market, Plug, Position, Preview, Quote, WhatIf, Who } from '../../plug.ts';
import type { Money, Sale, SaleOutcome } from '../../plug/money.ts';
import type { Asset, MarketsPart, Swap } from '../../plug/markets.ts';
import { formsOf } from '../glass/stage-ask.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import type { Times } from '../columns/times.tsx';
import { Line } from '../sheet/moment.ts';
import { Stop } from '../first/risk.tsx';
import { Finger, type Seen } from './finger.tsx';
import { Opens, applyOpen, type Any, type Open, type StackSheet } from './opens.ts';
import { Scrub } from './scrub.tsx';
import { SheetIs } from './sheet.tsx';

// On an iPhone the browser owns Back. The app learns of it through history.
vi.mock('./touch.ts', async (load) => ({ ...(await load<typeof import('./touch.ts')>()), SWIPES: true }));
const lensProps: { covered?: boolean; sheet?: boolean }[] = [];
vi.mock('./add.tsx', () => ({ AddMoney: () => null }));
vi.mock('./lens.tsx', () => ({
  Lens: (props: { covered?: boolean; sheet?: boolean }) => {
    lensProps.push(props);
    return null;
  },
}));

const partial = <T,>(fields: Partial<T>) => fields as T;
const live = <T,>(value: T) => still<T>({ is: 'known', value, at: 0 });

const fingerOn =
  (el: Element) =>
  (type: string, clientY: number, timeStamp = performance.now(), clientX = 100, otherX?: number) => {
    const point = { clientX, clientY },
      touches = type === 'touchend' ? [] : [point],
      event = new Event(type, { bubbles: true, cancelable: true });
    if (otherX !== undefined) touches.push({ clientX: otherX, clientY });
    Object.defineProperties(event, {
      touches: { value: touches },
      changedTouches: { value: [point] },
      timeStamp: { value: timeStamp },
    });
    act(() => {
      el.dispatchEvent(event);
    });
    return event.defaultPrevented;
  };

function timeline(check: (touch: ReturnType<typeof fingerOn>, put: Mock) => void): void {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'] });
  const rootBox = document.createElement('div'),
    root = createRoot(rootBox),
    put = vi.fn(),
    times = partial<Times>({ line: new Line(), put }),
    plug = partial<Plug>({
      who: NOT_YET,
      account: NOT_YET,
      holdings: NOT_YET,
      positions: NOT_YET,
      worth: () => NOT_YET,
      change: () => NOT_YET,
    });
  try {
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug, times })}>
          <Scrub />
        </HouseIs.Provider>,
      ),
    );
    const touch = fingerOn(rootBox.querySelector('[role="slider"]')!);
    check(touch, put);
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
}

// Catches: the timeline takes a pinch away from the browser and leaves a queued drag behind (#17849).
it('lets the page zoom until both fingers lift, then takes the next one-finger drag', () => {
  timeline((touch, put) => {
    touch('touchstart', 100, 0, 100);
    expect(touch('touchmove', 100, 5, 130)).toBe(true);
    touch('touchstart', 100, 8, 130, 210);
    expect(touch('touchmove', 100, 10, 110, 230)).toBe(false);
    touch('touchend', 100, 14, 230, 110);
    expect(touch('touchmove', 100, 18, 150)).toBe(false);
    touch('touchend', 100, 20, 150);
    vi.advanceTimersByTime(32);
    expect(put).not.toHaveBeenCalled();

    touch('touchstart', 100, 70, 100);
    expect(touch('touchmove', 100, 80, 150)).toBe(true);
    vi.advanceTimersByTime(32);
    expect(put).toHaveBeenCalledOnce();
  });
});

// Catches: a resting thumb traps a vertical scroll or queues another selection on Home (#17373). A pinch never enters the rested state.
it('lets a resting thumb read the timeline, then scroll away without another selection', () => {
  timeline((touch, put) => {
    touch('touchstart', 100, 0);
    vi.advanceTimersByTime(280);
    expect(put).toHaveBeenCalledOnce();
    expect(touch('touchmove', 101, 280)).toBe(false);
    expect(touch('touchmove', 162, 288, 103)).toBe(false);
    touch('touchend', 162, 310, 103);
    vi.advanceTimersByTime(32);
    expect(put).toHaveBeenCalledOnce();
  });
});

// Catches: Home moves to a past price on Back or after the browser cancels a drag (#17373). A normal lift commits the queued frame.
it('reserves the left edge for Back and commits only the drag the browser lets finish', () => {
  timeline((touch, put) => {
    touch('touchstart', 100, 0, 4);
    expect(touch('touchmove', 100, 20, 142)).toBe(false);
    touch('touchend', 100, 30, 142);
    vi.advanceTimersByTime(32);
    expect(put).not.toHaveBeenCalled();
    for (const end of ['touchcancel', 'touchend']) {
      touch('touchstart', 100, 100);
      expect(touch('touchmove', 100, 110, 142)).toBe(true);
      touch(end, 100, 120, 142);
      vi.advanceTimersByTime(32);
      expect(put).toHaveBeenCalledTimes(end === 'touchcancel' ? 0 : 1);
    }
  });
});

// Catches: closing a phone sheet changes the market filter underneath it (#18390).
// Catches: "Move $6.00 from trading first" and "withdraw $5" opening a move without its amount (seen on the phone's preview, 25 Dec 2026).
it('opens a move with the amount that was said', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(Element.prototype, 'animate').mockImplementation(() => ({ currentTime: 0, cancel() {} }) as Animation);
  const live = <T,>(value: T): Live<T> => {
      const now = { is: 'known', value, at: 0 } as const;
      return { read: () => now, watch: () => () => undefined };
    },
    money: Partial<Money> = {
      ways: live([]),
      places: live([]),
      preview: () => ({ problems: [], way: null, amount: null, fee: null, arrives: null, takes: null, from: null, to: null, risk: null }),
    },
    plug: Partial<Plug> = {
      money: money as Money,
      who: live({} as Who),
      account: live({} as Account),
      holdings: live([]),
      positions: live([]),
      markets: live([]),
    },
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    none = vi.fn();
  try {
    act(() =>
      root.render(
        <HouseIs.Provider value={{ plug: plug as Plug } as House}>
          <SheetIs
            sheet={{ id: 1, page: { k: 'shift', from: 'trading', to: 'wallet', amount: '6.005' }, line: null, out: false }}
            {...{ at: 0, z: 0, top: true, next: null, from: null, close: none, stay: () => true, gone: none, under: () => null }}
          />
        </HouseIs.Provider>,
      ),
    );
    expect([...box.querySelectorAll('input')].map((one) => one.value)).toEqual(['6.005']);
  } finally {
    act(() => root.unmount());
    box.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
it('absorbs a tap on the leaving panel but lets a drag catch it', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  // Keep the exit in flight until the test releases the sheet.
  vi.spyOn(Element.prototype, 'animate').mockImplementation(() => ({ currentTime: 0, cancel() {} }) as Animation);
  const filter = document.createElement('button');
  const clicked = vi.fn();
  filter.onclick = clicked;
  vi.spyOn(document, 'elementFromPoint').mockReturnValue(filter);
  const box = document.createElement('div');
  document.body.append(filter, box);
  const root = createRoot(box);
  const stay = vi.fn(() => true);
  try {
    act(() =>
      root.render(
        <SheetIs
          sheet={{ id: 1, page: { k: 'add' }, line: null, out: true }}
          at={0}
          z={0}
          top
          next={null}
          from={null}
          close={vi.fn()}
          stay={stay}
          gone={vi.fn()}
          under={() => null}
        />,
      ),
    );
    const sheet = box.querySelector('.sh')!;
    const touch = fingerOn(sheet);
    touch('touchstart', 100);
    expect(touch('touchend', 100)).toBe(true);
    expect(clicked).not.toHaveBeenCalled();
    expect(stay).not.toHaveBeenCalled();

    touch('touchstart', 100);
    expect(touch('touchmove', 40)).toBe(true);
    touch('touchend', 40);
    expect(stay).toHaveBeenCalledOnce();
    expect(clicked).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    box.remove();
    filter.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

// Catches: two quick taps on Close, Buy or Long open the sheet and shut it again (#19764).
it('stays open for a tap beside it on its way up, and shuts for one once it stands', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const flights: Animation[] = [];
  vi.spyOn(Element.prototype, 'animate').mockImplementation(() => {
    const one = partial<Animation>({ currentTime: 0, onfinish: null, cancel() {} });
    flights.push(one);
    return one;
  });
  const button = document.createElement('button'),
    box = document.createElement('div');
  document.body.append(button, box);
  const root = createRoot(box);
  function Page() {
    const [stack, setStack] = useState<readonly number[]>([]);
    button.onclick = () => setStack((s) => [...s, s.length + 1]);
    return stack.map((id) => (
      <SheetIs
        key={id}
        sheet={{ id, page: { k: 'add' }, line: null, out: false }}
        {...{ at: 0, z: 0, top: true, next: null, from: null, stay: () => true, gone: () => undefined, under: () => null }}
        close={() => setStack((s) => s.filter((x) => x !== id))}
      />
    ));
  }
  const sheets = () => box.querySelectorAll('.sh').length,
    // Whatever lies on top there takes the tap: the button, and once a sheet comes the shade beside it.
    spot = () => box.querySelector<HTMLElement>('.sh-veil.on') ?? button,
    down = (on: HTMLElement) => act(() => void on.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))),
    lift = (on: HTMLElement) =>
      act(() => {
        on.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
        on.click();
      }),
    tap = () => {
      const on = spot();
      down(on);
      lift(on);
    },
    land = () => act(() => flights.forEach((x) => x.onfinish?.(partial<AnimationPlaybackEvent>({}))));
  try {
    act(() => root.render(<Page />));
    tap();
    expect(sheets()).toBe(1);
    tap();
    expect(sheets()).toBe(1);

    // The finger came down on its way up and leaves once it stands: still the same quick tap.
    const shade = spot();
    down(shade);
    land();
    lift(shade);
    expect(sheets()).toBe(1);

    tap();
    expect(sheets()).toBe(0);
  } finally {
    act(() => root.unmount());
    box.remove();
    button.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

// Catches: the second of two quick taps on Buy picking a coin or "25%" that the rising sheet carried past the finger (#19917).
it('presses nothing for a tap inside it on its way up, and everything once it stands', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const flights: Animation[] = [];
  vi.spyOn(Element.prototype, 'animate').mockImplementation(() => {
    const one = partial<Animation>({ currentTime: 0, onfinish: null, cancel() {} });
    flights.push(one);
    return one;
  });
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    close = vi.fn(),
    land = () => act(() => flights.splice(0).forEach((x) => x.onfinish?.(partial<AnimationPlaybackEvent>({}))));
  try {
    act(() =>
      root.render(
        <SheetIs
          sheet={{ id: 1, page: { k: 'add' }, line: null, out: false }}
          {...{ at: 0, z: 0, top: true, next: null, from: null, close, stay: () => true, gone: () => undefined, under: () => null }}
        />,
      ),
    );
    const button = box.querySelector<HTMLElement>('.sh-x')!,
      finger = fingerOn(button),
      began = vi.fn(),
      tells = (type: string) => act(() => void button.dispatchEvent(new PointerEvent(type, { bubbles: true })));
    // A share and a hold already begin as the finger comes down.
    button.addEventListener('pointerdown', began);

    // The browser sends no click, and gives no field the focus, after a touch that was taken.
    tells('pointerdown');
    finger('touchstart', 100);
    tells('pointerup');
    expect(finger('touchend', 100)).toBe(true);
    // A mouse always sends its click. This one came down on the way up and leaves once the sheet stands.
    tells('pointerdown');
    land();
    tells('pointerup');
    act(() => button.click());
    expect(began).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();

    tells('pointerdown');
    finger('touchstart', 100);
    tells('pointerup');
    expect(finger('touchend', 100)).toBe(false);
    act(() => button.click());
    expect(began).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    box.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

// Catches: a late sale erasing the review that took its place (#18360). Pure stack tests supply the opener id themselves.
it.each(['open', 'dismissed'])('keeps the right pages under a sale receipt when the original review is %s', async (state) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'] });
  vi.spyOn(Element.prototype, 'animate').mockImplementation(() => ({ currentTime: 0, cancel() {} }) as Animation);
  let answer!: (o: SaleOutcome) => void;
  let id = 0;
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    close = vi.fn(),
    partial = <T,>(fields: Partial<T>) => fields as T,
    ask = { asset: 'BTC', amount: '1' },
    sale: Sale = {
      ...ask,
      have: '2',
      price: '100',
      value: '100',
      fee: '1',
      gets: '99',
      left: '1',
      dollars: { before: '0', after: '99' },
      problem: null,
    },
    send = vi.fn(
      () =>
        new Promise<SaleOutcome>((done) => {
          answer = done;
        }),
    ),
    money = partial<Money>({
      sale: { look: () => sale, review: async () => ({ id: 'TEST', ask, sale, words: 'TEST', until: Date.now() + 60_000 }), send },
    }),
    plug = partial<Plug>({ markets: NOT_YET, who: NOT_YET, money }),
    make = (page: Any): StackSheet => ({ id: ++id, page, out: false, line: null }),
    review = make({ k: 'suresell', ask });
  let stack: readonly StackSheet[] = [review];
  const open: Open = (page, at = -1, fromId) => {
    if (page) stack = applyOpen(stack, page, at, fromId, make);
  };
  try {
    await act(async () =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <Opens.Provider value={open}>
            <SheetIs
              sheet={review}
              at={0}
              z={0}
              top
              next={null}
              from={null}
              close={close}
              stay={() => true}
              gone={vi.fn()}
              under={() => null}
            />
          </Opens.Provider>
        </HouseIs.Provider>,
      ),
    );
    await act(async () => vi.advanceTimersByTimeAsync(1500));
    act(() => {
      const key = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true });
      Object.defineProperty(key, 'timeStamp', { value: performance.now() });
      const hold = box.querySelector<HTMLButtonElement>('.hold-box button')!;
      hold.focus();
      hold.dispatchEvent(key);
    });
    await act(async () => vi.advanceTimersByTimeAsync(850));
    expect(send).toHaveBeenCalledOnce();

    if (state === 'dismissed') {
      // Catches: one iPhone Back dismisses two sheets (#17364). A downward gesture still belongs to the sheet.
      const touch = fingerOn(box.querySelector('[role="dialog"]')!);
      touch('touchstart', 100, 0, 4);
      expect(touch('touchmove', 100, 30, 208)).toBe(false);
      touch('touchend', 100, 40, 208);
      expect(close).not.toHaveBeenCalled();
      touch('touchstart', 80, 200);
      expect(touch('touchmove', 260, 240)).toBe(true);
      touch('touchend', 260, 250);
      expect(close).toHaveBeenCalledOnce();
      act(() => root.render(null));
      stack = [make({ k: 'sell', id: 'SOL' }), make({ k: 'suresell', ask: { asset: 'SOL', amount: '2' } })];
    }
    await act(async () => {
      answer({ result: 'accepted', sale, at: Date.now() });
    });
    const live = stack.filter((s) => !s.out).map((s) => s.page);
    expect(live.map((p) => p.k)).toEqual(state === 'open' ? ['sold'] : ['sell', 'suresell', 'sold']);
    expect(live.at(-1)).toMatchObject({ asset: 'BTC', amount: '1', gets: '99' });
  } finally {
    act(() => root.unmount());
    box.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

// Catches: Bitcoin that slides up over Home for whoever just sat at the film's desk, and a sheet that no longer rises for everybody else.
it.each([true, false])('stands in its place at once when it is the first picture of the app: %s', (first) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const animate = vi
      .spyOn(Element.prototype, 'animate')
      .mockImplementation(() => partial<Animation>({ currentTime: 0, cancel() {}, finished: new Promise<Animation>(() => {}) })),
    behindEl = document.createElement('div'),
    box = document.createElement('div');
  document.body.append(behindEl, box);
  const root = createRoot(box);
  function Page({ children }: { children: ReactNode }) {
    useInsertionEffect(letSee, []);
    return children;
  }
  if (first) document.head.append(Object.assign(document.createElement('link'), { id: HELD }));
  try {
    act(() =>
      root.render(
        <Page>
          <SheetIs
            sheet={{ id: 2, page: { k: 'add' }, line: null, out: false }}
            at={0}
            z={0}
            top
            next={null}
            from={null}
            close={vi.fn()}
            stay={vi.fn(() => true)}
            gone={vi.fn()}
            under={() => behindEl}
          />
        </Page>,
      ),
    );
    const sheet = box.querySelector<HTMLElement>('.sh')!;
    expect(document.getElementById(HELD)).toBeNull();
    expect(sheet.hasAttribute('data-still')).toBe(first);
    expect(document.activeElement).toBe(sheet);
    if (first) {
      expect(animate).not.toHaveBeenCalled();
      expect(behindEl.style.scale).toBe('0.955');
    } else expect(animate).toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    box.remove();
    behindEl.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

// Catches: a sheet mounted behind the sign-in door staying unblurred, running its Lens WebGL reflection, and animating while covered.
it('rests in place, blurs via .beneath, and pauses Lens when mounted behind the door (top=false)', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  lensProps.length = 0;
  const animate = vi.spyOn(Element.prototype, 'animate').mockImplementation(() => ({ currentTime: 0, cancel() {} }) as Animation);
  const behindEl = document.createElement('div');
  const box = document.createElement('div');
  document.body.append(behindEl, box);
  const root = createRoot(box);
  try {
    act(() =>
      root.render(
        <SheetIs
          sheet={{ id: 2, page: { k: 'add' }, line: null, out: false }}
          at={0}
          z={0}
          top={false}
          next={null}
          from={null}
          close={vi.fn()}
          stay={vi.fn(() => true)}
          gone={vi.fn()}
          under={() => behindEl}
        />,
      ),
    );
    const sheet = box.querySelector<HTMLElement>('.sh')!;
    expect(sheet.classList.contains('beneath')).toBe(true);
    expect(sheet.hasAttribute('data-still')).toBe(true);
    expect(document.activeElement).not.toBe(sheet);
    expect(animate).not.toHaveBeenCalled();
    expect(lensProps.at(-1)).toMatchObject({ sheet: true, covered: true });
    expect(behindEl.style.scale).toBe('0.955');
  } finally {
    act(() => root.unmount());
    box.remove();
    behindEl.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

/** A TEST price per pixel. Supply only the canvas's last drawing, so the real sheet gestures decide when and what to edit. */
const scale = (grip: boolean): Seen => ({
  lo: 0,
  hi: 200,
  top: 0,
  bottom: 200,
  plot: 200,
  pitch: 10,
  bars: [{ t: 1000, o: 100, h: 100, l: 100, c: 100, v: 0 }],
  grip: grip ? { left: 200, top: 5, bottom: 25 } : null,
  still: { current: null },
  again() {},
});

function orderSheet(
  page: (plug: Plug) => Any,
  check: (box: HTMLDivElement, opened: readonly (Any | null)[]) => void,
  swap?: MarketsPart['swap'],
): void {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(Element.prototype, 'animate').mockImplementation(() => ({ currentTime: 0, cancel() {} }) as Animation);
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    opened: (Any | null)[] = [],
    name = { name: 'Solana', group: 'crypto' } as const,
    market = partial<Market>({
      ...name,
      id: 'SOL-PERP',
      base: 'SOL',
      quote: 'USDC',
      kind: 'perp',
      open: true,
      maxLeverage: 20,
      priceStep: () => '1',
    }),
    spot = { ...market, id: 'SOL-USDC', kind: 'spot' as const },
    sol = partial<Asset>({
      ...name,
      id: 'SOL',
      symbol: 'SOL',
      main: market.id,
      future: market.id,
      own: spot.id,
      markets: [market.id, spot.id],
    }),
    quote = partial<Quote>({ mark: '60' }),
    price = live(quote),
    plug = partial<Plug>({
      who: live({ as: 'person', name: 'A', blocked: null } as never),
      fills: live([]),
      markets: live([market, spot]),
      quotes: live({ [market.id]: quote, [spot.id]: quote }),
      quote: () => price,
      account: NOT_YET,
      book: () => NOT_YET,
      candles: () => ({ ...NOT_YET, older: async () => false }),
      orders: live([]),
      positions: live([]),
      holdings: live([partial<Holding>({ asset: 'SOL', where: 'trading', amount: '3.5', value: '210' })]),
      daily: partial<MarketsPart>({ assets: live([sol]), asset: () => live(sol), ...(swap && { swap }) }),
      preview: () => partial<Preview>({ problems: [], liquidation: { before: null, after: null } }),
    });
  try {
    const sheet = { id: 1, page: page(plug), line: null, out: false };
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <Opens.Provider value={(next) => opened.push(next)}>
            <SheetIs
              sheet={sheet}
              at={0}
              z={0}
              top
              next={null}
              from={null}
              close={vi.fn()}
              stay={() => true}
              gone={vi.fn()}
              under={() => null}
            />
          </Opens.Provider>
        </HouseIs.Provider>,
      ),
    );
    check(box, opened);
  } finally {
    act(() => root.unmount());
    box.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
}

// Catches: the words are read correctly, then the phone drops the amount or opens Now instead of a limit (#17898, #17540).
it.each([
  { line: 'sell half of my sol at 70', ask: { from: 'SOL', to: 'USDC', give: '1.75', at: '70' } },
  { line: 'buy $500 sol @ 55', ask: { from: 'USDC', to: 'SOL', give: '500', at: '55' } },
])('asks for the exact conversion behind “$line”', ({ line, ask }) => {
  const swap = vi.fn<MarketsPart['swap']>(() => partial<Swap>({ problems: [], draft: null }));
  orderSheet(
    (plug) => formsOf(plug, line)[0]!.page,
    (box, opened) => {
      const field = (name: string) => box.querySelector<HTMLInputElement>(`[aria-label="${name}"]`)!.value;
      const buys = ask.from === 'USDC';
      expect(field(buys ? 'You pay' : 'You sell')).toBe(ask.give);
      expect(field('Limit price, a price')).toBe(ask.at);
      expect(swap).toHaveBeenLastCalledWith(ask);
      expect(opened).toEqual([]);
    },
    swap,
  );
});

// Catches: after removing a stop, the reference limit still took a finger meant to scroll (#17672). Only the selected line may move.
it('lets the limit take a drag only after selection, and reviews the edited price with the original terms', () => {
  orderSheet(
    () => ({ k: 'trade', market: 'SOL-PERP', id: 'SOL', side: 'long', amount: '1500', lever: 3, at: '55', stop: '50', target: '70' }),
    (box, opened) => {
      const touch = fingerOn(Object.assign(box.querySelector('canvas')!, { seen: scale(false) })),
        press = (word: string) => act(() => [...box.querySelectorAll('button')].find((b) => b.textContent === word)!.click());
      press('None');
      // The test plot runs from 200 to zero, one dollar per pixel. The limit at 55 is 145 pixels down.
      expect(touch('touchstart', 145)).toBe(false);
      touch('touchcancel', 145);
      act(() => box.querySelector<HTMLInputElement>('[aria-label="Limit price, a price"]')!.focus());
      expect(touch('touchstart', 145)).toBe(true);
      touch('touchmove', 155);
      touch('touchend', 155);
      expect(opened).toEqual([]);
      press('Review');
      expect(opened).toEqual([
        {
          k: 'sure',
          draft: {
            do: 'open',
            market: 'SOL-PERP',
            side: 'long',
            kind: 'limit',
            price: '45',
            size: { in: 'quote', amount: '1500' },
            leverage: '3',
            stop: 'none',
            target: '70',
          },
        },
      ]);
    },
  );
});

function chart(mode: 'point' | 'drag', check: (touch: ReturnType<typeof fingerOn>, prices: string[], seen: Seen) => void): void {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    prices: string[] = [],
    put = (price: string) => prices.push(price),
    market = { quote: 'USDC', priceStep: (_near: string) => '1' } as Market,
    seen = scale(mode === 'drag');
  try {
    act(() =>
      root.render(
        <Finger
          m={market}
          marks={
            mode === 'drag'
              ? [
                  { kind: 'entry', price: '140', word: 'Entry' },
                  { kind: 'new', price: '100', word: 'Stop' },
                ]
              : []
          }
          {...(mode === 'drag' ? { drag: put } : { point: put })}
        >
          <canvas />
        </Finger>,
      ),
    );
    const canvas = box.querySelector('canvas')!;
    Object.assign(canvas, { seen });
    check(fingerOn(canvas), prices, seen);
  } finally {
    act(() => root.unmount());
    box.remove();
    vi.unstubAllGlobals();
  }
}

// Catches: releasing a pinch writes a new chart price, even after a grabbed stop was released.
it.each(['point', 'drag'] as const)('abandons a two-finger %s until a fresh tap', (mode) => {
  chart(mode, (touch, prices, seen) => {
    touch('touchstart', 100, 1);
    if (mode === 'drag') expect(seen.still.current).not.toBeNull();
    touch('touchstart', 100, 5, 152, 100);
    expect(seen.still.current).toBeNull();
    expect(touch('touchmove', 97, 10, 98, 154)).toBe(false);
    touch('touchend', 97, 15, 154, 98);
    expect(touch('touchmove', 91, 24, 98)).toBe(false);
    touch('touchend', 91, 28, 98);
    expect(prices).toEqual([]);

    // The other finger can land outside the chart. The first move still sees both touches.
    touch('touchstart', 100, 40);
    expect(touch('touchmove', 92, 50, 100, 240)).toBe(false);
    touch('touchend', 92, 60);
    expect(prices).toEqual([]);

    touch('touchstart', 100, 61);
    const outside = fingerOn(document.body);
    outside('touchstart', 100, 62, 250, 100);
    outside('touchend', 100, 64, 250, 100);
    touch('touchend', 100, 65);
    expect(prices).toEqual([]);
    expect(seen.still.current).toBeNull();

    touch('touchstart', 150, 80);
    touch('touchend', 150, 95);
    expect(prices).toEqual(['50']);
  });
});

// Catches: the handle drawn aside from a stop moving the wrong line or jumping under the finger (#17668, #17672). Geometry alone never edits a price.
it('moves only the new stop by the distance dragged, even if the scale changes while held', () => {
  chart('drag', (touch, prices, seen) => {
    expect(touch('touchstart', 15, 10, 205)).toBe(true);
    expect(prices).toEqual([]);
    seen.hi = 400;
    touch('touchmove', 25, 50, 205);
    expect(prices).toEqual(['90']);
    touch('touchcancel', 25, 60, 205);
    expect(seen.still.current).toBeNull();
  });
});

// Catches: iOS starting to scroll on the first tiny movement after a rest (#17765). A tap and a mouse drag both bypass this choice.
it('a quick swipe scrolls without editing, a resting finger can choose a price', () => {
  chart('point', (touch, prices) => {
    touch('touchstart', 100, 10);
    expect(touch('touchmove', 120, 30)).toBe(false);
    touch('touchend', 120, 40);
    expect(prices).toEqual([]);
    touch('touchstart', 100, 500);
    expect(touch('touchmove', 101, 750)).toBe(true);
    expect(touch('touchmove', 120, 800)).toBe(true);
    touch('touchend', 120, 850);
    expect(prices).toEqual(['80']);
  });
});

// Catches: a dragged stop silently following a moving mark (#17805). The gesture alone cannot tell which price reaches review.
it('pins the price through a refresh and blocks a stale or crossed stop', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    seen = scale(false),
    open = vi.fn(),
    market = partial<Market>({ id: 'BTC-PERP', base: 'BTC', quote: 'USDC', priceStep: () => '1' }),
    plug = partial<Plug>({
      markets: live([market]),
      candles: () => ({ ...live(seen.bars), older: async () => false }),
      quote: () => live(partial<Quote>({ mark: '100' })),
      whatIf: () => partial<WhatIf>({ positions: [{ market: market.id, profit: '-10', ends: null }] }),
    }),
    show = (mark: string, updating = false) => {
      const trade = partial<Position>({ market: market.id, side: 'long', size: '1', entry: '100', mark, liquidation: '75' });
      act(() =>
        root.render(
          <HouseIs.Provider value={partial<House>({ plug, open })}>
            <Stop source={plug} trade={trade} phone updating={updating} />
          </HouseIs.Provider>,
        ),
      );
      return box.querySelector('button')!;
    };
  try {
    show('100');
    const touch = fingerOn(Object.assign(box.querySelector('canvas')!, { seen })),
      distance = box.querySelector('input')!;
    touch('touchstart', 102);
    touch('touchmove', 110);
    touch('touchend', 110);
    expect(distance.value).toBe('10');
    expect(show('120', true).disabled).toBe(true);
    expect(distance.value).toBe('25');
    const fresh = show('120');
    act(() => fresh.click());
    expect(open.mock.calls[0]![3]).toEqual({ k: 'exit', market: market.id, id: 'BTC', what: 'stop', at: '90' });
    expect(show('88').disabled).toBe(true);
    const ready = show('120');
    act(() => {
      distance.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', shiftKey: true, bubbles: true }));
    });
    act(() => ready.click());
    expect(open.mock.calls[1]![3]).toMatchObject({ what: 'stop', at: '89' });
  } finally {
    act(() => root.unmount());
    box.remove();
    vi.unstubAllGlobals();
  }
});

// Catches: "Waiting for the day’s price range" for ever, once a loss was given for an order at a price (met on the beta and by a tester).
it('keeps reading the day of a market whose stop comes from it, also for an order that waits', () => {
  localStorage.setItem(ONE_LINE_STORAGE_KEY, '1');
  onTestFinished(() => localStorage.removeItem(ONE_LINE_STORAGE_KEY));
  let near = 0;
  orderSheet(
    (plug) => {
      plug.who = live(partial<Who>({ as: 'person' }));
      plug.fills = live([]);
      plug.past = live([]);
      const [far, front] = [live(partial<Quote>({ mark: '60' })), live(partial<Quote>({ mark: '60', high24h: '72', low24h: '48' }))];
      const told = new Set<() => void>();
      const step = (by: number): void => {
        near += by;
        for (const tell of told) tell();
      };
      // As the app reads it: the day is asked for only while its book is watched.
      const quote: Live<Quote> = {
        read: () => (near > 0 ? front : far).read(),
        watch: (tell) => (told.add(tell), () => told.delete(tell)),
      };
      const book: ReturnType<Plug['book']> = { ...NOT_YET, watch: () => (step(1), () => step(-1)) };
      plug.quote = () => quote;
      plug.book = () => book;
      return { k: 'trade', market: 'SOL-PERP', id: 'SOL', side: 'short', risk: '15', at: '100' };
    },
    (box) => {
      expect(near).toBe(1);
      expect(box.textContent).not.toContain('Waiting for the day');
      expect(box.querySelector<HTMLInputElement>('.f-ends input')!.value).toBe('120');
    },
  );
});

// Catches: cutting a Loss entry to protect another trade switched the phone from 1× to 5× behind the review.
it('keeps the leverage and proposed stop when cutting a Loss entry to the safe size', () => {
  localStorage.setItem(ONE_LINE_STORAGE_KEY, '1');
  try {
    orderSheet(
      (plug) => {
        plug.who = live(partial<Who>({ as: 'person' }));
        plug.fills = live([]);
        plug.past = live([]);
        const quote = live(partial<Quote>({ mark: '60', high24h: '72', low24h: '48' }));
        plug.quote = () => quote;
        plug.preview = (draft) =>
          partial<Preview>({
            problems: [],
            worst: '60',
            size: '1',
            liquidation: { before: null, after: null },
            ...(draft.do === 'open' && draft.size.in === 'risk'
              ? {
                  impact: {
                    status: 'danger',
                    unknownReasons: [],
                    withdrawableBefore: null,
                    withdrawableAfter: null,
                    tradesInDanger: [
                      {
                        market: 'BTC-PERP',
                        side: 'long',
                        reasons: ['liquidated_now'],
                        liqBefore: null,
                        liqAfter: null,
                        roomBefore: null,
                        roomAfter: null,
                      },
                    ],
                    billsInDanger: [],
                    smallestCut: { is: 'cut', maxSafeSize: '0.5', minCutBase: '0.5', minCutQuote: '30', belowMinOrder: false },
                  },
                }
              : {}),
          });
        return { k: 'trade', market: 'SOL-PERP', id: 'SOL', side: 'long', risk: '15' };
      },
      (box, opened) => {
        expect(box.querySelector('.f-ends input')?.getAttribute('aria-label')).toBe('Stop loss, a price');
        expect(box.querySelector<HTMLInputElement>('.f-ends input')!.value).toBe('48');
        act(() => box.querySelector<HTMLButtonElement>('.f-cut')!.click());
        expect(opened).toEqual([]);
        act(() => box.querySelector<HTMLButtonElement>('.f-go .go')!.click());
        expect(opened).toMatchObject([{ k: 'sure', draft: { leverage: '1', stop: '48', size: { in: 'quote', amount: '30' } } }]);
      },
    );
  } finally {
    localStorage.removeItem(ONE_LINE_STORAGE_KEY);
  }
});

// Catches: starting every phone trade at 5× with a 3% stop, including markets with a different ticket setting.
it.each([
  [undefined, '58.8'],
  ['55', '53.9'],
] as const)('uses the saved market terms and the ticket stop on the phone at %s', (at, stop) => {
  let source: Plug;
  orderSheet(
    (plug) => {
      source = plug;
      const markets = plug.markets.read();
      if (markets.is !== 'known') throw new Error('No market');
      pickIn(marginStore(plug), 'SOL-PERP', { leverage: '4', marginMode: 'cross' });
      Object.assign(plug, {
        setting: () => live({ leverage: '20', marginMode: 'isolated' }),
        markets: live([{ ...markets.value[0]!, priceStep: () => '0.1' }]),
      });
      return { k: 'trade', market: 'SOL-PERP', id: 'SOL', side: 'long', amount: '600', ...(at ? { at } : {}) };
    },
    (box, opened) => {
      const review = [...box.querySelectorAll('button')].find((b) => b.textContent === 'Review')!;
      expect(box.querySelector('.f-row [aria-pressed="true"]')?.textContent).toBe('4×');
      act(() => review.click());
      act(() => pickIn(marginStore(source), 'SOL-PERP', { leverage: '2', marginMode: 'isolated' }));
      expect(opened).toMatchObject([
        {
          k: 'sure',
          draft: {
            kind: at ? 'limit' : 'market',
            ...(at ? { price: at } : {}),
            size: { in: 'quote', amount: '600' },
            leverage: '4',
            marginMode: 'cross',
            stop,
          },
        },
      ]);
    },
  );
});

// Catches: a phone that kept saying "checking" after sign-out or a failed account read.
it.each<[Who['as'], string, Partial<Who>]>([
  ['visitor', 'Sign in to trade.', { blocked: 'Sign in to trade.' }],
  ['person', 'Your open trades can’t be read right now.', {}],
  // Whoever just signed up read that their open trades can't be read, while their account was still being opened.
  ['person', 'Opening your account…', { blocked: 'Opening your account…', noWalletYet: true }],
])('explains why the phone has no open trades to read for a %s: %s', (as, words, more) => {
  orderSheet(
    (plug) => {
      Object.assign(plug, {
        who: live<Who>({ as, name: null, blocked: null, ...more }),
        positions: still({ is: 'unknown', why: 'Unavailable' }),
      });
      return { k: 'trade', market: 'SOL-PERP', id: 'SOL', side: 'long', amount: '600' };
    },
    (box, opened) => {
      expect(box.textContent).toContain(words);
      expect(box.textContent).not.toContain('Checking your open trades.');
      expect(opened).toEqual([]);
    },
  );
});
