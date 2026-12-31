// @vitest-environment happy-dom
import { act, useContext, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NOT_YET } from '../../base/known.ts';
import type { Visit } from '../../base/house.ts';
import type { Plug } from '../../plug.ts';
import { HouseIs } from '../columns/kit.tsx';
import type { RoomsProps } from '../rooms/screen.ts';
import Phone from './index.tsx';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
const Go = vi.hoisted(() => (name: string, to: () => void) => (
  <button key={name} type="button" onClick={to}>
    {name}
  </button>
));
vi.mock('./home.tsx', () => ({
  PhoneHome: function Home() {
    const { leave } = useContext(HouseIs)!;
    return <div data-room="home">{Go('all', () => leave?.({ room: 'more' }))}</div>;
  },
}));
vi.mock('../rooms/phone.tsx', () => ({
  Rooms: function More({ at, to, back }: RoomsProps) {
    const { leave } = useContext(HouseIs)!;
    return at === null ? null : (
      <div data-room={`more ${at}`.trim()}>
        {Go('card', () => to('card'))}
        {Go('limits', () => to('card/limits'))}
        {Go('list', () => to(''))}
        {Go('follow', () => leave?.({ room: 'follow' }))}
        {Go('back', () => back?.())}
      </div>
    );
  },
}));
vi.mock('../follow/phone.tsx', () => ({
  FollowPhone: ({ back }: { back(): void }) => <div data-room="follow">{Go('to home', back)}</div>,
}));
vi.mock('./sheet.tsx', () => ({ SheetIs: () => null }));
vi.mock('./pool.tsx', () => ({ Pool: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock('./pin.tsx', () => ({ Pin: () => null }));
vi.mock('./dock.tsx', () => ({ Dock: () => null }));
vi.mock('../columns/times.tsx', () => ({
  Times: class {
    line = { reach() {} };
    open() {}
    close() {}
  },
}));

let box: HTMLDivElement, root: Root;
/** The browser's own history: what lies in it, and which step they stand on. */
let steps: { state: unknown; url: string }[], on: number;
const plug: Partial<Plug> = { mode: 'test', who: NOT_YET, markets: NOT_YET, holdings: NOT_YET, account: NOT_YET };
const settle = async (): Promise<void> => {
  for (let i = 0; i < 6; i += 1) await act(async () => void (await vi.dynamicImportSettled()));
};
const begin = async (at?: Visit): Promise<void> => {
  root = createRoot(box);
  act(() =>
    root.render(
      <Phone
        plug={plug as Plug}
        {...(at ? { at } : {})}
        href={(to) => ['', to.room, to.part].filter((one) => one !== undefined).join('/')}
      />,
    ),
  );
  await settle();
};
const press = async (name: string): Promise<void> => {
  const button = [...box.querySelectorAll('button')].find(
    (one) => one.textContent === name && !one.closest<HTMLElement>('[style*="display: none"]'),
  )!;
  act(() => button.click());
  await settle();
};
const goes = async (by: number): Promise<void> => {
  history.go(by);
  await settle();
};
/** The room they see and the address over it. */
const here = (): readonly unknown[] => [
  [...box.querySelectorAll<HTMLElement>('[data-room]')]
    .filter((one) => !one.closest('[style*="display: none"]'))
    .map((one) => one.dataset['room'])[0],
  steps[on]!.url,
];
beforeEach(() => {
  [steps, on] = [[{ state: null, url: '/home' }], 0];
  vi.spyOn(history, 'state', 'get').mockImplementation(() => steps[on]!.state);
  vi.spyOn(history, 'pushState').mockImplementation((state, _, url) => {
    steps = [...steps.slice(0, on + 1), { state: structuredClone(state), url: String(url) }];
    on += 1;
  });
  vi.spyOn(history, 'replaceState').mockImplementation((state, _, url) => {
    steps[on] = { state: structuredClone(state), url: url ? String(url) : steps[on]!.url };
  });
  vi.spyOn(history, 'go').mockImplementation((by = 0) => {
    queueMicrotask(() => {
      on += by;
      act(() => void window.dispatchEvent(new PopStateEvent('popstate', { state: steps[on]!.state })));
    });
  });
  box = document.body.appendChild(document.createElement('div'));
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  vi.restoreAllMocks();
});

// Catches: the phone's own Back leading from a room to Home, past the list it was opened from (31 Dec 2026).
it('goes back to the list from a room opened there, and from the list to Home', async () => {
  await begin();
  await press('all');
  expect(here()).toEqual(['more', '/more']);
  await press('follow');
  expect(here()).toEqual(['follow', '/follow']);
  await goes(-1);
  expect(here()).toEqual(['more', '/more']);
  await goes(-1);
  expect(here()).toEqual(['home', '/home']);
  expect(steps).toHaveLength(3);
});

it('goes back part by part, and each press on a part further up takes its steps away', async () => {
  await begin();
  await press('all');
  await press('card');
  await press('limits');
  expect(here()).toEqual(['more card/limits', '/more/card/limits']);
  await goes(-1);
  expect(here()).toEqual(['more card', '/more/card']);
  await press('limits');
  await press('list');
  expect(here()).toEqual(['more', '/more']);
  await press('card');
  await press('back');
  expect(here()).toEqual(['more', '/more']);
  await press('back');
  expect([here(), on]).toEqual([['home', '/home'], 0]);
});

it('keeps the way through a reload, and leads Home in one press from the end of it', async () => {
  await begin();
  await press('all');
  await press('card');
  await press('follow');
  act(() => root.unmount());
  await begin({ room: 'follow' });
  expect([here(), on]).toEqual([['follow', '/follow'], 3]);
  await goes(-1);
  expect(here()).toEqual(['more card', '/more/card']);
  await press('follow');
  await press('to home');
  expect([here(), on]).toEqual([['home', '/home'], 0]);
});

it('begins at a part somebody was sent a link to', async () => {
  steps = [{ state: null, url: '/more/card' }];
  await begin({ room: 'more', part: 'card' });
  expect(here()[0]).toBe('more card');
  await press('limits');
  await press('follow');
  await goes(-1);
  expect(here()).toEqual(['more card/limits', '/more/card/limits']);
  await goes(-1);
  expect([here()[0], on]).toEqual(['more card', 0]);
  await press('back');
  expect(here()).toEqual(['home', '/home']);
  await goes(-1);
  expect(here()[0]).toBe('more card');
});
