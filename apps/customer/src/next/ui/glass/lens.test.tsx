// @vitest-environment happy-dom
import { act, useState, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Lens } from './parts.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Room = 'home' | 'markets' | 'money';
const went = vi.fn<(to: Room) => void>();
/** `money` is a room they may not enter: it chooses another way, and the plate has to come back. */
const Rooms = (): JSX.Element => {
  const [on, go] = useState<Room>('home');
  return (
    <Lens<Room>
      heavy
      label="Rooms"
      on={on}
      set={(to) => {
        went(to);
        if (to !== 'money') go(to);
      }}
      of={[
        ['home', 'Home'],
        ['markets', 'Markets'],
        ['money', 'Money'],
      ]}
    />
  );
};
const box = document.createElement('div');
const root = createRoot(box);
const tab = (n: number): HTMLElement => box.querySelectorAll<HTMLElement>('[role=tab]')[n]!;
const lit = (): string | null | undefined => box.querySelector('[aria-selected=true]')?.textContent;
const press = (n: number): void => {
  for (const type of ['mousedown', 'click'])
    act(() => void tab(n).dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail: 1 })));
};
const drawn = (): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(150)));
beforeEach(async () => {
  vi.useFakeTimers();
  document.body.append(box);
  await act(async () => root.render(<Rooms />));
});
afterEach(async () => {
  await act(async () => root.render(null));
  vi.useRealTimers();
  went.mockClear();
});

// Catches: a press on a room that shows nothing until the whole room is drawn, and one that then never goes there.
it('lights the room at once and goes there after that picture, once', async () => {
  press(1);
  expect([lit(), went.mock.calls]).toEqual(['Markets', []]);
  await drawn();
  expect([lit(), went.mock.calls]).toEqual(['Markets', [['markets']]]);
});
it('goes only to the last of two quick presses, and lights where they really are', async () => {
  press(1);
  press(2);
  await drawn();
  expect(went.mock.calls).toEqual([['money']]);
  expect(lit()).toBe('Home');
});
