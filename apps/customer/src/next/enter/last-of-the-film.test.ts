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
