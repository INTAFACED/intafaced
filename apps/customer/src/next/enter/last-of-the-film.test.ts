// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const chart = document.body.appendChild(document.createElement('canvas'));
let heard: string[] = [];
for (const type of ['wheel', 'pointerdown', 'click']) chart.addEventListener(type, (e) => heard.push(`${type} ${e.timeStamp}`));
const does = (type: string, ...times: number[]): void => {
  for (const at of times) {
    const e = new (type === 'wheel' ? WheelEvent : MouseEvent)(type, { bubbles: true, cancelable: true });
    Object.defineProperties(e, { timeStamp: { value: at }, isTrusted: { value: true } });
    chart.dispatchEvent(e);
  }
};
/** The film's last picture stands until 3,000, and then the desk. */
let stands: () => void;
beforeEach(async () => {
  vi.useFakeTimers({ now: 0, toFake: ['performance', 'setTimeout', 'clearTimeout'] });
  vi.resetModules();
  heard = [];
  const [{ lastOfTheFilm }, { letSee }] = [await import('./last-of-the-film'), await import('../base/first-picture')];
  lastOfTheFilm();
  stands = () => {
    vi.advanceTimersByTime(3_000);
    letSee();
  };
});
afterEach(() => {
  vi.advanceTimersByTime(12_000);
  vi.useRealTimers();
});

// Catches: the wheel that brought somebody over from the film turned on for a moment, and the desk's large chart stood pressed together with half of it
// empty (27 Dec 2026).
test('the last turns of the wheel belong to the film, and after its first rest the wheel is theirs', () => {
  stands();
  // Turned while the desk was being built, and heard only now.
  does('wheel', 2_800);
  does('wheel', 3_040, 3_300, 3_520, 3_700);
  expect(heard).toEqual([]);
  does('wheel', 4_100, 4_150);
  expect(heard).toEqual(['wheel 4100', 'wheel 4150']);
});

// Catches: a trackpad that runs out for a second and more scrolls the watchlist or the book of a desk that has only just come.
test('a scroll that rests early or runs on for long is still the film\u2019s, and nobody waits for ever', () => {
  // The lists are there before anybody sees them.
  does('wheel', 1_000, 2_000);
  stands();
  // A rest within the first moments counts for nothing: the next push of the same hand is on its way.
  does('wheel', 3_050, 3_400, 3_790);
  // It runs out without a rest, long after.
  for (let at = 3_800; at < 6_000; at += 100) does('wheel', at);
  expect(heard).toEqual([]);
  does('wheel', 6_200);
  expect(heard).toEqual(['wheel 6200']);
});
test('a hand that never rests has the desk after four seconds', () => {
  stands();
  for (let at = 3_000; at <= 7_000; at += 100) does('wheel', at);
  expect(heard).toEqual([]);
  does('wheel', 7_100);
  expect(heard).toEqual(['wheel 7100']);
});
test('a finger that came down too early scrolls nothing, and the next one does', () => {
  stands();
  const moves = (down: number, ...then: number[]) =>
    [down, ...then].map((at, i) => {
      const e = new Event(i ? 'touchmove' : 'touchstart', { bubbles: true, cancelable: true });
      Object.defineProperty(e, 'timeStamp', { value: at });
      chart.dispatchEvent(e);
      return e.defaultPrevented;
    });
  expect(moves(3_500, 3_600, 4_200)).toEqual([false, true, true]);
  expect(moves(4_300, 4_400)).toEqual([false, false]);
});

// Catches: a double click on the film's "Open desk" opened the search over the desk, because the search stands in the same place (27 Dec 2026).
test('the second click of a double click belongs to the film, and the next press is theirs', () => {
  // Before the desk stands there may be a word that it couldn't load, with a button.
  does('click', 2_000);
  expect(heard).toEqual(['click 2000']);
  heard = [];
  stands();
  does('pointerdown', 3_150);
  does('click', 3_240);
  // Too early to be meant for the desk, and held for long.
  does('pointerdown', 3_350);
  does('click', 3_900);
  expect(heard).toEqual([]);
  does('pointerdown', 4_000);
  does('click', 4_080);
  expect(heard).toEqual(['pointerdown 4000', 'click 4080']);
});
