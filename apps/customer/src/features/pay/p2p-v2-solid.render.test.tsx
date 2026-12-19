// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestSessionProvider } from '../session';
import { P2PBoard } from './p2p-board/Board';
import { OrderRoom } from './p2p-order/OrderRoom';
import { P2POffers } from './P2POffers';

const pending = () => new Promise<never>(() => {});
const stubApi = {
  canWrite: () => true,
  call: () => pending(),
  query: () => pending(),
  mutate: () => pending(),
  guard: { status: () => undefined, restore: () => Promise.resolve() },
};
const stubPay = new Proxy(
  {},
  {
    get: () => () => pending(),
  },
) as never;

describe('P2P V2 solid posture, single phone tab bar and non-clipping sort (project-state decision PR #4930, project-state decision PR #4936)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-14T12:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  // Catches: duplicate phone tab strips on /p2p at 390px or regressing /uc/order tabs back to lit lt-tabs, which types and lint do not catch.
  it('renders a single phone tab bar on /p2p with zero duplicate p2p-rooms strip and APP tabs on /uc/order (project-state decision PR #4930, project-state decision PR #4936)', () => {
    const page = Reflect.get(window, 'happyDOM') as { setViewport(size: { width: number }): void };
    const strips = (width: number) => {
      page.setViewport({ width });
      const host = document.createElement('div');
      const root = createRoot(host);
      act(() =>
        root.render(
          <TestSessionProvider value={{ userId: 'u-1', api: stubApi }}>
            <P2PBoard pay={stubPay} userId="u-1" />
          </TestSessionProvider>,
        ),
      );
      const found = ['p2p-phone-tabs', 'p2p-rooms'].map((id) => host.querySelectorAll(`[data-testid="${id}"]`).length);
      act(() => root.unmount());
      return found;
    };
    expect(strips(390)).toEqual([1, 0]);
    expect(strips(1024)).toEqual([0, 0]);

    const orderHtml = renderToStaticMarkup(
      <TestSessionProvider value={{ userId: 'u-1', api: stubApi }}>
        <OrderRoom pay={stubPay} tradeId={null} userId="u-1" />
      </TestSessionProvider>,
    );
    expect(orderHtml).toContain('class="app-chips app-chips--scroll"');
    expect(orderHtml).not.toContain('lt-tabs');
  });

  // Catches: Sort select clipping below max-content or regressing Refresh offers to a navigation chevron icon, which types and lint allow.
  it('renders non-clipping Sort control and refresh icon without navigation chevron on P2POffers (project-state decision PR #4930, project-state decision PR #4936)', () => {
    const html = renderToStaticMarkup(
      <TestSessionProvider value={{ userId: 'u-1', api: stubApi }}>
        <P2POffers pay={stubPay} userId="u-1" />
      </TestSessionProvider>,
    );
    expect(html).toContain('data-testid="p2p-sort-control"');
    expect(html).toContain('min-inline-size:max-content');
    expect(html).toContain('M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4h-4');
    expect(html).not.toContain('m9.5 6 6 6-6 6');
  });
});
