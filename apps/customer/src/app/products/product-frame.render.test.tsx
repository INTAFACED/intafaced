// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { Storage } from 'happy-dom';
import { TestSessionProvider } from '../../features/session';
import { barSlot } from '../../shared/bar-slots';
import { keepProductOnRoot, useProduct } from '../../shared/product';
import { Shell } from '../Shell';

// Catches: the desk drawn inside the app's frame again (so a change to the app's look redraws the desk), or a screen that loses what the person typed because moving between products put it at another place in the tree; no type ties the two frames together.
it('the desk stands in its own frame, outside the app, and a screen keeps its state when the product around it changes (project-state decision PR #5070)', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('localStorage', new Storage());
  vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: true }));
  const api = { query: () => new Promise(() => undefined), call: () => new Promise(() => undefined) };
  let openDesk: (open: boolean) => void = () => undefined;
  function Room() {
    const [desk, setDesk] = useState(false);
    openDesk = setDesk;
    return (
      <>
        <input aria-label="size" />
        {desk ? (
          <header>
            <span ref={barSlot.links} />
            <span ref={barSlot.notices} />
            <span ref={barSlot.account} />
          </header>
        ) : null}
      </>
    );
  }
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const draw = () =>
    act(async () =>
      root.render(
        <TestSessionProvider value={{ session: { userId: 'u-1' }, userId: 'u-1', restoring: false, api }}>
          <Shell door="Trade" path="/trade/futures">
            <Room />
          </Shell>
        </TestSessionProvider>,
      ),
    );
  const stopMarking = keepProductOnRoot();
  const product = () => document.documentElement.getAttribute('data-product');
  const main = () => host.querySelector('main')!;
  const input = () => host.querySelector('input')!;
  try {
    await draw();
    expect(product()).toBe('desktop');
    expect(main().closest('[data-system="app"]')).not.toBeNull();
    const typed = input();
    typed.value = '0.5';

    await act(async () => openDesk(true));
    expect(product()).toBe('desk');
    expect(main().closest('[data-system="app"]'), "the app's system is nowhere above the desk").toBeNull();
    expect(host.querySelector('.app-topbar-l, .app-topbar-p, .app-tabbar, [class^="tb-"]'), "none of the app's frame").toBeNull();
    expect(host.querySelector('header .ds-avatar, header .ds-account'), "the desk's own keys in its own bar").not.toBeNull();
    expect(input()).toBe(typed);
    expect(input().value).toBe('0.5');

    await act(async () => openDesk(false));
    expect(product()).toBe('desktop');
    expect(input()).toBe(typed);

    await act(async () => root.unmount());
  } finally {
    stopMarking();
    host.remove();
    vi.unstubAllGlobals();
  }
});

// Catches: the desk's small sizes and colours reaching a phone, where a thumb can't press a 24 px key: the room stays the desk's, but below 1024 px the page wears the phone's own set.
it('on a phone the desk keeps its own frame and wears the phone’s values, not the desk’s', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const width = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal('matchMedia', () => width);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const stopMarking = keepProductOnRoot();
  const worn = () => document.documentElement.getAttribute('data-product');
  const Bar = () => {
    const product = useProduct();
    return (
      <header data-frame={product}>
        <span ref={barSlot.links} />
        <span ref={barSlot.notices} />
        <span ref={barSlot.account} />
      </header>
    );
  };
  try {
    await act(async () => root.render(<Bar />));
    expect(host.querySelector('header')!.dataset.frame).toBe('desk');
    expect(worn()).toBe('phone');

    await act(async () => {
      width.matches = true;
      width.dispatchEvent(new Event('change'));
    });
    expect(host.querySelector('header')!.dataset.frame).toBe('desk');
    expect(worn()).toBe('desk');
  } finally {
    await act(async () => root.unmount());
    stopMarking();
    host.remove();
    vi.unstubAllGlobals();
  }
});
