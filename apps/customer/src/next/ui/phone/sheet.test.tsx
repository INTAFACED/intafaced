// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { Market } from '../../plug.ts';
import { Finger, type Seen } from './finger.tsx';
import { SheetIs } from './sheet.tsx';

vi.mock('./add.tsx', () => ({ AddMoney: () => null }));
vi.mock('./lens.tsx', () => ({ Lens: () => null }));

const fingerOn =
  (el: Element) =>
  (type: string, clientY: number, timeStamp = performance.now(), clientX = 100) => {
    const point = { clientX, clientY },
      event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperties(event, {
      touches: { value: type === 'touchend' ? [] : [point] },
      changedTouches: { value: [point] },
      timeStamp: { value: timeStamp },
    });
    act(() => {
      el.dispatchEvent(event);
    });
    return event.defaultPrevented;
  };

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

/** A TEST price per pixel. Supply only the canvas's last drawing, so the real sheet gestures decide when and what to edit. */
function chart(mode: 'point' | 'drag', check: (touch: ReturnType<typeof fingerOn>, prices: string[], seen: Seen) => void): void {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    prices: string[] = [],
    put = (price: string) => prices.push(price),
    market = { quote: 'USDC', priceStep: (_near: string) => '1' } as Market,
    seen: Seen = {
      lo: 0,
      hi: 200,
      top: 0,
      bottom: 200,
      plot: 200,
      pitch: 10,
      bars: [{ t: 1000, o: 100, h: 100, l: 100, c: 100, v: 0 }],
      grip: mode === 'drag' ? { left: 200, top: 5, bottom: 25 } : null,
      still: { current: null },
      again() {},
    };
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
