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

// Catches: the page laid out by force for every switch while a screen comes up, and the switch drawn again for a place it already has; types, lint and the tests above miss when its place is asked.
it('asks where the plate lies only once the page is laid out, and draws it again only when that changed', () => {
  const told: (() => void)[] = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(tell: () => void) {
        told.push(tell);
      }
      observe(): void {}
      disconnect(): void {}
    },
  );
  let asked = 0,
    drawn = 0,
    left = 40;
  const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    asked++;
    return { x: this.role === 'tab' ? left : 0, y: 0, width: 50, height: 28 } as DOMRect;
  });
  const own = document.body.appendChild(document.createElement('div')),
    lens = createRoot(own),
    plate = (): string | undefined => own.querySelector<HTMLElement>('.lens > i')?.style.transform;
  const seen = new MutationObserver(() => {});
  try {
    act(() => lens.render(<Lens label="Rooms" on="home" set={() => {}} of={[['home', 'Home']]} />));
    expect(asked).toBe(0);
    seen.observe(own, { subtree: true, childList: true, attributes: true });
    const look = (): void => {
      told.at(-1)!();
      drawn += seen.takeRecords().length ? 1 : 0;
    };
    // It stands there as soon as the browser has told it, before anything is painted.
    look();
    expect([plate(), drawn]).toEqual(['translate(40px,0px)', 1]);
    look();
    expect(drawn).toBe(1);
    left = 60;
    look();
    expect([plate(), drawn]).toEqual(['translate(60px,0px)', 2]);
  } finally {
    seen.disconnect();
    act(() => lens.unmount());
    own.remove();
    rect.mockRestore();
    vi.unstubAllGlobals();
  }
});
