// @vitest-environment happy-dom
import { act, useState, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Fits, Lens } from './parts.tsx';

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

/** What the page watches, and a browser that tells of all of it in one go, as it does before each picture. */
function observers(): { tell(): void; watched: Map<Element, string | undefined>; made: () => number } {
  // A window has one observer as long as something in it is watched: the page above goes first, and its observer with it.
  act(() => root.render(null));
  const watched = new Map<Element, string | undefined>();
  let made = 0,
    say: (all: { target: Element }[]) => void = () => {};
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(tell: typeof say) {
        made++;
        say = tell;
      }
      observe = (el: Element, how?: ResizeObserverOptions) => void watched.set(el, how?.box);
      unobserve = (el: Element) => void watched.delete(el);
      disconnect = () => watched.clear();
    },
  );
  return { tell: () => say([...watched.keys()].map((target) => ({ target }))), watched, made: () => made };
}

// Catches: the page laid out by force for every switch while a screen comes up, and the switch drawn again for a place it already has; types, lint and the tests above miss when its place is asked.
it('asks where the plate lies only once the page is laid out, and draws it again only when that changed', () => {
  const { tell } = observers();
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
      tell();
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

// Catches: a switch drawn before the next one has asked for its place, which lays the page out again for each switch on it; a plate that stays behind when a label of the same count or only the padding around it changes; and an observer that outlives its page.
it('asks for every switch and every amount of a page first, then draws them together', () => {
  const { tell, watched, made } = observers(),
    own = document.body.appendChild(document.createElement('div')),
    page = createRoot(own),
    did: string[] = [];
  let wide = 80;
  const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    did.push('ask');
    return { x: this.role === 'tab' ? 40 : 0, y: 0, width: wide, height: 28 } as DOMRect;
  });
  const whole = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => (did.push('ask'), wide)),
    room = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(60);
  const put = Node.prototype.insertBefore;
  const insert = vi.spyOn(Node.prototype, 'insertBefore').mockImplementation(function <T extends Node>(
    this: Node,
    node: T,
    before: Node | null,
  ): T {
    did.push('draw');
    return put.call(this, node, before) as T;
  });
  const show = (words: string): void =>
    act(() =>
      page.render(
        <>
          <Lens label="One" on="a" set={() => {}} of={[['a', words]]} />
          <Fits of="$1,234.56" short="$1,235" />
          <Lens label="Two" on="b" set={() => {}} of={[['b', words]]} />
        </>,
      ),
    );
  try {
    show('Day');
    expect([made(), did.includes('ask')]).toEqual([1, false]);
    expect([...own.querySelectorAll('[role=tab]')].every((el) => watched.get(el) === 'border-box')).toBe(true);
    did.length = 0;
    tell();
    expect(own.querySelectorAll('.lens > i')).toHaveLength(2);
    expect(own.querySelector('.fits')?.className).toBe('fits tight');
    expect(did).toContain('draw');
    expect(did.slice(did.indexOf('draw'))).not.toContain('ask');
    wide = 120;
    show('A week');
    tell();
    expect([...own.querySelectorAll<HTMLElement>('.lens > i')].map((el) => el.style.width)).toEqual(['120px', '120px']);
    act(() => page.unmount());
    expect(watched.size).toBe(0);
  } finally {
    insert.mockRestore();
    act(() => page.unmount());
    own.remove();
    for (const spy of [rect, whole, room]) spy.mockRestore();
    vi.unstubAllGlobals();
  }
});

// Catches: an amount whose short form is cut as well, shown for a picture before the shortest one comes; it reads like another amount.
it('goes from the whole amount to the shortest one before anything is painted, and back', () => {
  const { tell } = observers(),
    own = document.body.appendChild(document.createElement('div')),
    page = createRoot(own);
  let place = 20;
  const wide = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.textContent!.length * 10;
    }),
    room = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => place);
  const seen = (): string | null | undefined => own.querySelector('.fits > span:last-child')?.textContent;
  try {
    act(() => page.render(<Fits of="$123,456.78" short="$123,457" least="≈$123k" />));
    tell();
    expect(seen()).toBe('≈$123k');
    place = 80;
    tell();
    expect(seen()).toBe('$123,457');
    place = 200;
    tell();
    expect([seen(), own.querySelector('.fits')?.className]).toEqual(['$123,456.78', 'fits']);
  } finally {
    act(() => page.unmount());
    own.remove();
    wide.mockRestore();
    room.mockRestore();
    vi.unstubAllGlobals();
  }
});
