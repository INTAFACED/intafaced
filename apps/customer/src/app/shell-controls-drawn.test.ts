// @vitest-environment happy-dom
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { renderPart } from './render-record/harness';

vi.mock('./feature-registry', async (original) => {
  const real = await original<typeof import('./feature-registry')>();
  return {
    ...real,
    isFeatureLive: () => false,
    featureById: (id: string) => {
      const feature = real.featureById(id);
      return feature && { ...feature, status: 'blocked' as const };
    },
  };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeAll(() => void vi.useFakeTimers({ toFake: ['Date'] }));
afterAll(() => void vi.useRealTimers());

describe('the shell draws its controls whatever the feature registry says', () => {
  it(
    'draws the bell, the Trade key and the account menu, no switch in the bar, and Simple/Pro only in the account menu',
    { timeout: 120_000 },
    async () => {
      const page = document.createElement('div');
      const html = await renderPart({
        name: '/more',
        route: '/more',
        act: (root) => {
          page.innerHTML = root.innerHTML;
          root.querySelector<HTMLButtonElement>('.app-topbar-l button[aria-label="Account menu"]')!.click();
        },
      });
      const bar = page.querySelector('[data-system="app"] .app-topbar-l');
      expect(bar, 'the top bar is drawn').not.toBeNull();
      expect(bar!.querySelector('[data-testid="tb-bell"]'), 'the bell').not.toBeNull();
      expect(bar!.querySelector('a.app-key--lime')?.getAttribute('href'), 'the Trade key opens the desk').toBe('/trade/futures');
      expect(bar!.querySelector('button[aria-label="Account menu"]'), 'the account menu').not.toBeNull();
      expect(page.querySelector('[aria-label="Simple or Pro layout"]'), 'no Simple/Pro switch').toBeNull();
      expect(page.querySelector('.web3-switch'), 'no Exchange/Web3 switch').toBeNull();
      const opened = document.createElement('div');
      opened.innerHTML = html;
      const menu = opened.querySelector('.tb-account-menu');
      expect(menu, 'the account menu opens').not.toBeNull();
      expect(
        menu!.querySelector('[aria-label="Simple or Pro layout"]'),
        'Simple/Pro in the menu, while Home has both layouts',
      ).not.toBeNull();
      expect(menu!.querySelector('.web3-switch'), 'no Exchange/Web3 switch in the menu').toBeNull();
    },
  );
});
