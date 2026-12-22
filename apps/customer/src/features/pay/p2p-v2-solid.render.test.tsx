// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestSessionProvider } from '../session';
import { P2PBoard } from './p2p-board/Board';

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

describe('P2P board has one phone tab bar (project-state decision PR #4930, project-state decision PR #4936)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-14T12:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  // Catches: duplicate phone tab strips on /p2p at 390px, which types and lint do not catch.
  it('renders a single phone tab bar on /p2p with zero duplicate p2p-rooms strip (project-state decision PR #4930, project-state decision PR #4936)', () => {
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
  });
});
