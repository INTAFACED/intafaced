// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi, type Mock } from 'vitest';
import { NOT_YET, still } from '../../base/known.ts';
import type { Market, Plug, Position, Quote, WhatIf } from '../../plug.ts';
import type { Money, Sale, SaleOutcome } from '../../plug/money.ts';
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
vi.mock('./add.tsx', () => ({ AddMoney: () => null }));
vi.mock('./lens.tsx', () => ({ Lens: () => null }));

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
    partial = <T,>(fields: Partial<T>) => fields as T,
    times = partial<Times>({ line: new Line(), put }),
    plug = partial<Plug>({ account: NOT_YET, holdings: NOT_YET, positions: NOT_YET, worth: () => NOT_YET, change: () => NOT_YET });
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
    plug = partial<Plug>({ markets: NOT_YET, money }),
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
    partial = <T,>(some: Partial<T>) => some as T,
    live = <T,>(value: T) => still<T>({ is: 'known', value, at: 0 }),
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
