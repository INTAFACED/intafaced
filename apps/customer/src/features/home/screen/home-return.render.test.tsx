// @vitest-environment happy-dom
import { BANK_PORTFOLIO_SUMMARY } from '@intafaced/contracts/bank-portfolio-procedures';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { it, expect, vi } from 'vitest';
import { TestSessionProvider } from '../../session';
import { TestResourceProvider } from '../../../shared/resource';
import Home from './index';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Catches: a late account read replacing the desktop layout and dismissing the open editor.
it('keeps the active Home customisation open when the portfolio finishes loading', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const asOf = Date.parse('2026-12-12T00:00:00Z');
  vi.setSystemTime(asOf);
  const div = document.body.appendChild(document.createElement('div'));
  const root = createRoot(div);
  const pending = () => new Promise<never>(() => {});
  let finishRead!: () => void;
  const account = new Promise<void>((resolve) => {
    finishRead = resolve;
  });
  const api = {
    rest: async (path: string) => (path === '/venue/status' ? { ok: true, data: { enabled: false } } : pending()),
    call: async (record: unknown) => {
      if (record !== BANK_PORTFOLIO_SUMMARY) return pending();
      await account;
      return {
        ok: true,
        data: {
          priced: [],
          unpriced: [],
          totalUsd: '0.00',
          cashUsd: '0.00',
          cryptoUsd: '0.00',
          change24hUsd: null,
          asOf,
          windowStart: null,
        },
      };
    },
    scopedRest: pending,
    plain: pending,
  };
  const render = () =>
    act(async () =>
      root.render(
        <TestResourceProvider>
          <TestSessionProvider value={{ userId: 'home-editor', api }}>
            <Home />
          </TestSessionProvider>
        </TestResourceProvider>,
      ),
    );
  const button = (name: string) => Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === name);
  try {
    await render();
    expect(div.querySelector('[data-portfolio-panel]')).not.toBeNull();
    await act(async () => div.querySelector<HTMLButtonElement>('[data-testid=home-label] button')!.click());
    await act(async () => button('Customise Home')!.click());
    expect(button('Done')).toBeDefined();
    await act(async () => finishRead());
    expect(div.querySelector('[data-testid=if-home]')?.getAttribute('data-new')).toBeTruthy();
    expect(button('Done'), 'lost Customise Home during account read').toBeDefined();
    await act(async () => button('Done')!.click());
    expect(button('Done')).toBeUndefined();
    expect(button('Customise Home')).toBeDefined();
  } finally {
    act(() => root.unmount());
    div.remove();
    vi.useRealTimers();
  }
});
