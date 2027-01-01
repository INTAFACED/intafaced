// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RESTS, thumb, type Board, type Told } from './study-thumb.ts';

type Spot = readonly [x: number, y: number];
let el: HTMLElement,
  end: () => void,
  now = 1000,
  flings = false,
  whole = false,
  line: number | null = null,
  takes = false,
  log: string[] = [];
const board: Board = {
  plot: 300,
  halt: () => {
    const was = flings;
    flings = false;
    return was;
  },
  pan: (dx, dy) => void log.push(`pan ${Math.round(dx)} ${Math.round(dy)}`),
  fling: (v) => void (v && log.push(`fling ${v.toFixed(1)}`)),
  pinched: (x) => ({ bar: 5, place: x }),
  spread: (_, by) => void log.push(`spread ${by.toFixed(1)}`),
  squeeze: (dy) => void log.push(`squeeze ${Math.round(dy)}`),
  readAt: (x) => void log.push(`read ${x === null ? 'off' : Math.round(x)}`),
};
const told: Told = {
  board: () => board,
  hand: () =>
    takes
      ? {
          rests: () => void log.push('rests'),
          go: (x, y, rested) => void log.push(`go ${Math.round(x)} ${Math.round(y)}${rested ? ' rested' : ''}`),
          end: (_x, _y, moved) => (log.push(moved ? 'ends' : 'tapped'), !moved),
          drop: () => void log.push('drops'),
        }
      : null,
  takes: () => line,
  holds: (on) => void log.push(on ? 'holds' : 'lets go'),
  pull: (y) => void log.push(`price ${Math.round(y)}`),
  tap: (x, y) => void log.push(`tap ${x} ${y}`),
  off: () => void log.push('off'),
  whole: () => whole,
};
/** One event as the glass sends it. Says whether the page may still scroll with it. */
function touch(
  type: 'touchstart' | 'touchmove' | 'touchend',
  on: readonly Spot[],
  left: readonly Spot[] = [],
  ms = 16,
  cancelable = true,
): boolean {
  now += ms;
  const e = new Event(type, { bubbles: true, cancelable }),
    of = (all: readonly Spot[]) => all.map(([clientX, clientY]) => ({ clientX, clientY, target: el }));
  Object.defineProperties(e, {
    timeStamp: { value: now },
    touches: { value: of(on) },
    targetTouches: { value: of(on) },
    changedTouches: { value: of(left) },
  });
  el.dispatchEvent(e);
  return !e.defaultPrevented;
}
const prices = (): string[] => log.filter((l) => /^(?:price|tap|holds)/.test(l));
beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '<div class="sh-body"><div id="c"></div></div>';
  el = document.getElementById('c')!;
  now = 1000;
  flings = whole = takes = false;
  line = null;
  log = [];
  end = thumb(el, told);
});
afterEach(() => {
  end();
  vi.useRealTimers();
});

// Catches: a trade that is sized or an alert that is set because somebody dragged the candles, zoomed, or stopped what was moving.
it('points at a price for a clean tap and for nothing else that is quick', () => {
  touch('touchstart', [[100, 80]]);
  touch('touchend', [], [[103, 82]], 60);
  expect(log).toEqual(['tap 103 82']);

  log = [];
  touch('touchstart', [[100, 80]]);
  for (let x = 110; x <= 180; x += 10) touch('touchmove', [[x, 82]]);
  touch('touchend', [], [[180, 82]]);
  expect(log.filter((l) => l.startsWith('pan')).length).toBeGreaterThan(4);
  expect(log.at(-1)).toMatch(/^fling 0\.6/);
  expect(prices()).toEqual([]);

  // There and back again to where it began is a drag too.
  log = [];
  touch('touchstart', [[100, 80]]);
  for (const x of [115, 130, 115, 100]) touch('touchmove', [[x, 80]]);
  touch('touchend', [], [[100, 80]]);
  expect(prices()).toEqual([]);

  log = [];
  flings = true;
  touch('touchstart', [[100, 80]]);
  touch('touchend', [], [[100, 80]], 40);
  expect(prices()).toEqual([]);

  log = [];
  touch('touchstart', [[100, 80]]);
  touch('touchstart', [
    [100, 80],
    [200, 80],
  ]);
  touch('touchmove', [
    [50, 80],
    [250, 80],
  ]);
  touch('touchend', [[50, 80]], [[250, 80]]);
  touch('touchmove', [[60, 80]]);
  touch('touchend', [], [[60, 80]]);
  expect(log).toContain('spread 2.0');
  expect(prices()).toEqual([]);
});
// Catches: a page that can't be scrolled any more where the chart lies, or a price that is taken by a finger that scrolls.
it('leaves up and down to the page, until the chart has it to itself', () => {
  expect(touch('touchstart', [[100, 80]])).toBe(true);
  expect(touch('touchmove', [[101, 95]])).toBe(true);
  expect(touch('touchmove', [[140, 130]])).toBe(true);
  touch('touchend', [], [[140, 130]]);
  expect(log).toEqual([]);
  // The page was still rolling under the finger that stopped it.
  document.querySelector('.sh-body')!.dispatchEvent(Object.defineProperty(new Event('scroll'), 'timeStamp', { value: now }));
  touch('touchstart', [[100, 80]]);
  touch('touchend', [], [[100, 80]]);
  expect(log).toEqual([]);

  whole = true;
  touch('touchstart', [[100, 80]]);
  expect(touch('touchmove', [[101, 95]])).toBe(false);
  touch('touchmove', [[101, 125]]);
  touch('touchend', [], [[101, 125]]);
  expect(log[0]).toBe('pan 0 30');
  log = [];
  touch('touchstart', [[330, 80]]);
  touch('touchmove', [[330, 95]]);
  touch('touchmove', [[330, 115]]);
  touch('touchend', [], [[330, 115]]);
  expect(log).toEqual(['squeeze 20']);
});
// Catches: a finger that only reads candles and leaves a price behind, or one that rested and can't take a price.
it('reads the candle under a finger that rests, and from there takes a price', () => {
  touch('touchstart', [[100, 80]]);
  vi.advanceTimersByTime(RESTS + 10);
  touch('touchmove', [[120, 82]], [], RESTS + 30);
  touch('touchmove', [[150, 82]]);
  touch('touchend', [], [[150, 82]], 400);
  expect(log).toEqual(['read 100', 'read 120', 'read 150', 'read off']);

  log = [];
  touch('touchstart', [[100, 80]]);
  vi.advanceTimersByTime(RESTS + 10);
  touch('touchmove', [[101, 92]], [], RESTS + 30);
  touch('touchmove', [[101, 110]]);
  touch('touchend', [], [[101, 110]]);
  expect(log).toEqual(['read 100', 'read off', 'holds', 'price 92', 'holds', 'price 110', 'lets go']);
});
// Catches: candles that stay where they are under a quick finger, because the page was busy and heard of it late (seen on a slow machine).
it('goes by the finger’s own clock when the page was late', () => {
  touch('touchstart', [[100, 80]]);
  vi.advanceTimersByTime(RESTS + 200);
  touch('touchmove', [[112, 80]]);
  touch('touchmove', [[132, 80]]);
  touch('touchend', [], [[132, 80]], 200);
  expect(log).toEqual(['read 100', 'read off', 'pan 20 0']);
});
// Catches: the line jumping under the thumb that takes it, and a second finger that leaves it in the hand.
it('pulls the line by as much as the finger goes, and lets go when another comes down', () => {
  line = 60;
  touch('touchstart', [[200, 72]]);
  touch('touchmove', [[200, 82]]);
  expect(log).toEqual(['holds', 'holds', 'price 70']);
  touch('touchstart', [
    [200, 82],
    [100, 82],
  ]);
  expect(log.at(-1)).toBe('lets go');
  log = [];
  touch('touchend', [[200, 82]], [[100, 82]]);
  touch('touchmove', [[200, 120]]);
  touch('touchend', [], [[200, 120]]);
  expect(prices()).toEqual([]);
  // A tap on it puts it away where the chart is alone, and does nothing where a card with a cross stands under it.
  for (whole of [false, true]) {
    log = [];
    touch('touchstart', [[200, 60]]);
    touch('touchend', [], [[200, 60]], 60);
    expect(log.includes('off')).toBe(whole);
  }
});

// Catches: a line of theirs that stays in the hand, or is let go at a price, because a second finger came down to zoom.
it('gives what it took one finger, and nothing more once a second one comes', () => {
  takes = true;
  touch('touchstart', [[100, 80]]);
  touch('touchmove', [[103, 80]]);
  touch('touchmove', [[100, 120]]);
  touch('touchend', [], [[100, 120]]);
  expect(log).toEqual(['go 100 120', 'ends']);
  log = [];
  touch('touchstart', [[100, 80]]);
  vi.advanceTimersByTime(200);
  touch('touchmove', [[100, 120]], [], 200);
  touch('touchstart', [
    [100, 120],
    [200, 80],
  ]);
  touch('touchend', [], [[100, 120]]);
  expect(log).toEqual(['rests', 'go 100 120 rested', 'drops']);
  log = [];
  touch('touchstart', [[100, 80]]);
  touch('touchend', [], [[100, 80]], 60);
  expect(log).toEqual(['tapped', 'tap 100 80']);
});
