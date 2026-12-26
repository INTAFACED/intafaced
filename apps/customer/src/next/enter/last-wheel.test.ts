// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { letSee } from '../base/first-picture';
import { lastOfTheWheel } from './last-wheel';

afterEach(() => vi.useRealTimers());

// Catches: the wheel that brought somebody over from the film turned on for a moment, and the desk's large chart stood pressed together with half of it
// empty (27 Dec 2026).
test('the last turns of the wheel belong to the film, and after its first rest the wheel is theirs', () => {
  vi.useFakeTimers({ now: 0, toFake: ['performance', 'setTimeout', 'clearTimeout'] });
  const heard: number[] = [],
    chart = document.body.appendChild(document.createElement('canvas'));
  chart.addEventListener('wheel', (e) => heard.push(e.timeStamp));
  lastOfTheWheel();
  const turn = (at: number): void => {
    const e = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 100 });
    Object.defineProperty(e, 'timeStamp', { value: at });
    chart.dispatchEvent(e);
  };
  // The film's last picture still stands there, and nothing seems to happen: also after a rest it is the film's wheel.
  for (const at of [40, 120, 900, 2_800]) turn(at);
  vi.advanceTimersByTime(3_000);
  letSee();
  for (const at of [3_040, 3_300, 3_520, 3_700]) turn(at);
  expect(heard).toEqual([]);
  // The first rest, and from then on every turn is for the chart.
  for (const at of [4_100, 4_150]) turn(at);
  expect(heard).toEqual([4_100, 4_150]);
});
