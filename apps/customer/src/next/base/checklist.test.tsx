// @vitest-environment happy-dom
import { act, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cell } from '../live/cell.ts';
import type { Draft, Plug, Preview } from '../plug.ts';
import { Checklist } from '../ui/columns/checklist.tsx';
import { addsRisk, checksFirst, LINES_MOST, readChecklist, withLine, type Checklist as List } from './checklist.ts';
import { useChecklist } from './use-checklist.ts';

const partial = <T,>(one: Partial<T>): T => one as T,
  draft = (one: object): Draft => one as Draft,
  long = draft({ do: 'open', market: 'BTC', side: 'long', kind: 'market' }),
  effect = (is: Preview['effect']): Pick<Preview, 'effect'> => ({ effect: is });
const plugWith = (list: unknown, more: Partial<Plug> = {}): Plug => {
  const store = cell<unknown>({ is: 'known', value: list, at: 0 });
  const kept: unknown = () => Object.assign(store, { set: vi.fn() });
  return partial<Plug>({ mode: 'practice', kept: kept as NonNullable<Plug['kept']>, ...more });
};

// Catches: a close, a stop or a cancel that waits for a list while the price runs.
it('asks only about what adds risk', () => {
  const ways: readonly (readonly [Draft, Preview['effect'], boolean, boolean])[] = [
    [long, 'opens', false, true],
    [long, 'adds', false, true],
    [long, 'turns', false, true],
    [long, 'shrinks', false, false],
    [long, 'closes', false, false],
    [draft({ ...long, closesOnly: true }), 'opens', false, false],
    [draft({ ...long, side: 'short' }), undefined, true, false],
    [long, undefined, true, true],
    [draft({ do: 'ladder', market: 'BTC', side: 'long' }), 'opens', false, true],
    [draft({ do: 'flip', market: 'BTC' }), 'turns', false, true],
    ...(['close', 'close all', 'protect', 'protect all', 'cancel', 'leave', 'withdraw', 'leverage', 'change order'] as const).map(
      (what) => [draft({ do: what, market: 'BTC' }), undefined, false, false] as const,
    ),
  ];
  for (const [d, v, spot, yes] of ways) expect([d, v, spot, addsRisk(d, effect(v), spot)]).toEqual([d, v, spot, yes]);
});

// Catches: a one-click order that goes past a list the person said it has to wait for, or a close that no longer goes at one press.
it('holds back a one-click order only while the list holds', () => {
  const close = draft({ do: 'close', market: 'BTC' }),
    asks = (list: unknown, d = long, more?: Partial<Plug>): boolean => checksFirst(plugWith(list, more), d, effect('opens'));
  expect(asks({ lines: ['Trend'], holds: true })).toBe(true);
  expect(asks({ lines: ['Trend'], holds: true }, close)).toBe(false);
  expect(asks({ lines: ['Trend'], holds: false })).toBe(false);
  expect(asks({ lines: [], holds: true })).toBe(false);
});

it('reads what another device wrote, and takes no line twice and none past the most', () => {
  expect(readChecklist({ lines: [' a  b ', 'a b', '', 4, null], holds: 'yes' })).toEqual({ lines: ['a b'], holds: false });
  for (const bad of [null, 'x', 7, {}, { lines: 'a' }]) expect(readChecklist(bad)).toEqual({ lines: [], holds: false });
  let now: List = { lines: [], holds: true };
  for (let i = 0; i < LINES_MOST; i++) now = withLine(now, `line ${i}`) as List;
  expect(now).toMatchObject({ holds: true });
  expect(withLine(now, 'one more')).toMatch(/Remove one first/);
  expect(withLine({ lines: ['Trend'], holds: false }, 'trend')).toMatch(/already/);
});

let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  document.body.innerHTML = '<div></div>';
  root = createRoot(document.body.firstElementChild!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
function Shown({ plug, d }: { plug: Plug; d: Draft }): JSX.Element {
  const of = useChecklist(plug, d, effect('opens'), false);
  return of ? (
    <>
      <Checklist of={of} still={false} />
      <output>{String(of.waits)}</output>
    </>
  ) : (
    <output>none</output>
  );
}
const says = (): string | null | undefined => document.querySelector('output')?.textContent,
  press = (i: number) => act(async () => document.querySelectorAll<HTMLInputElement>('input')[i]!.click()),
  draw = (plug: Plug, d: Draft) => act(async () => root.render(<Shown plug={plug} d={d} />));

// Catches: a tick for BTC that counts for ETH too, or one from a while ago that still counts.
it('waits for every line, and forgets its ticks with another market and after ten minutes', async () => {
  const plug = plugWith({ lines: ['Trend', 'Stop'], holds: true });
  await draw(plug, long);
  expect(says()).toBe('true');
  await press(0);
  expect(says()).toBe('true');
  await press(1);
  expect(says()).toBe('false');
  // Another stop or size of the same order keeps them.
  await draw(plug, draft({ ...long, stop: '48000' }));
  expect(says()).toBe('false');
  await draw(plug, draft({ ...long, market: 'ETH' }));
  expect(says()).toBe('true');
  await press(0);
  await press(1);
  expect(says()).toBe('false');
  await act(async () => void vi.advanceTimersByTime(10 * 60_000));
  expect(says()).toBe('true');
});

it('only reminds where it doesn’t hold, and isn’t there without lines, for a close or in a replay', async () => {
  await draw(plugWith({ lines: ['Trend'], holds: false }), long);
  expect([says(), document.querySelectorAll('input').length]).toEqual(['false', 1]);
  await draw(plugWith({ lines: [], holds: true }), long);
  expect(says()).toBe('none');
  await draw(plugWith({ lines: ['Trend'], holds: true }), draft({ do: 'close', market: 'BTC' }));
  expect(says()).toBe('none');
  await draw(plugWith({ lines: ['Trend'], holds: true }, { replayAt: 1 }), long);
  expect(says()).toBe('none');
});
