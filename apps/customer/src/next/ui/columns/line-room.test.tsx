// @vitest-environment happy-dom
/** The place of the one sentence: free from the first moment where a sentence comes, and none where there is nothing to say. */
import '../desk/no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import type { Known, Plug } from '../../plug.ts';
import type { Line, Lines, Soon } from '../../plug/lines.ts';
import { still } from '../../base/still.ts';
import { useLineRoom } from './one-line.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const LINE = partial<Line>({ id: 'leave:BTC-PERP' });
type Step = { said?: Known<boolean>; soon: Soon | 'loading'; line?: Line | null; on?: boolean };
/** One visit, moment by moment: what the place was at each. */
function visit(steps: Step[], card = false): { room: boolean; quiet: boolean }[] {
  const root = createRoot(document.createElement('div')),
    was: { room: boolean; quiet: boolean }[] = [];
  const Place = ({ said, soon, line = null, on = true }: Step) => {
    const follows: Known<Soon> = soon === 'loading' ? { is: 'loading' } : { is: 'known', value: soon, at: 0 };
    const plug = partial<Plug>({
      lines: partial<Lines>({ on: true, now: still<Line | null>({ is: 'loading' }), soon: still(follows) }),
      ...(said ? { seen: partial<NonNullable<Plug['seen']>>({ said: still(said) }) } : {}),
    });
    was.push(useLineRoom(plug, line, { on, card }));
    return null;
  };
  for (const step of steps) act(() => root.render(<Place {...step} />));
  act(() => root.unmount());
  return was;
}
const last = (value: boolean): Known<boolean> => ({ is: 'old', value, at: 0 }),
  now = (value: boolean): Known<boolean> => ({ is: 'known', value, at: 0 });
const rooms = (steps: Step[], card = false) => visit(steps, card).map((one) => one.room);

it('keeps the place from the first moment where a sentence stood last time, until it is there again', () => {
  expect(
    rooms([
      { said: last(true), soon: 'maybe' },
      { said: last(true), soon: 'comes' },
      { said: now(true), soon: 'no', line: LINE },
    ]),
  ).toEqual([true, true, false]);
});
it('keeps it for as long as they look, though nothing comes, and has none the next time', () => {
  expect(
    rooms([
      { said: last(true), soon: 'maybe' },
      { said: now(false), soon: 'no' },
      { said: now(false), soon: 'no' },
    ]),
  ).toEqual([true, true, true]);
  expect(
    rooms([
      { said: last(false), soon: 'maybe' },
      { said: now(false), soon: 'no' },
    ]),
  ).toEqual([false, false]);
});
it('keeps none on a first visit until it is known that a sentence comes, except where a card stands meanwhile', () => {
  const first: Step[] = [{ soon: 'loading' }, { soon: 'maybe' }, { soon: 'comes' }];
  expect(rooms(first)).toEqual([false, false, true]);
  expect(rooms(first, true)).toEqual([true, true, true]);
  expect(rooms([{ soon: 'no' }], true)).toEqual([false]);
});
it('lets go of it once the sentence was answered or can no longer stand there', () => {
  expect(
    rooms([
      { said: last(true), soon: 'maybe' },
      { said: now(true), soon: 'no', line: LINE },
      { said: now(true), soon: 'no' },
    ]),
  ).toEqual([true, false, false]);
  expect(
    rooms([
      { said: last(true), soon: 'maybe' },
      { said: last(true), soon: 'maybe', on: false },
    ]),
  ).toEqual([true, false]);
});
it('is quiet only while nobody knows yet what there is now, where there was nothing to say', () => {
  expect(
    visit([
      { said: last(false), soon: 'maybe' },
      { said: now(false), soon: 'no' },
    ]).map((one) => one.quiet),
  ).toEqual([true, false]);
  expect(visit([{ said: last(true), soon: 'maybe' }])[0]!.quiet).toBe(false);
});
