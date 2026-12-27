import { afterEach, describe, expect, it, vi } from 'vitest';

const nav = vi.hoisted(() => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`REDIRECT:${to}`);
  }),
  notFound: vi.fn(() => {
    throw new Error('NOT_FOUND');
  }),
}));
vi.mock('next/navigation', () => nav);

const guarded = vi.hoisted(() => ({ ids: [] as string[] }));
vi.mock('./module-page-guard', async (actual) => {
  const real = await actual<typeof import('./module-page-guard')>();
  return {
    requireModulePage: (...args: Parameters<typeof real.requireModulePage>) => {
      guarded.ids.push(args[0]);
      return real.requireModulePage(...args);
    },
  };
});
const founder = vi.hoisted(() => ({
  requireFounderPage: vi.fn(async () => {
    throw new Error('FOUNDER_CHECK_REACHED');
  }),
}));
vi.mock('@/lib/founder-page', () => founder);

// What the pages draw and read only once their module is on. The pages themselves are real. A page that calls one of these
// before its guard fails here; a page's import that isn't listed is loaded for real, which is only slower.
const behindTheGuard = (path: string) =>
  new Proxy(
    {},
    {
      has: (_target, name) => name !== 'then',
      get: (_target, name) =>
        typeof name === 'symbol' || name === 'then'
          ? undefined
          : () => {
              throw new Error(`USED_BEFORE_THE_GUARD:${path}#${name}`);
            },
    },
  );
for (const path of [
  'next/link',
  '@/components/account-controls',
  '@/components/account-search',
  '@/components/customer-record-finder',
  '@/components/kill-switch-board',
  '@/components/ledger-desk',
  '@/components/ledger-lookup',
  '@/components/ledger-ops',
  '@/components/operator-tools-board',
  '@/components/ops-desk',
  '@/components/reconciliation-controls',
  '@/components/support-desk',
  '@/components/trade-ops/blocker-panel',
  '@/components/trade-ops/copy-bots-pause-desk',
  '@/components/trade-ops/desk-page',
  '@/components/trade-ops/kill-switch-audit',
  '@/components/trade-ops/kill-switch-desk',
  '@/components/trade-ops/kill-switch-explainer',
  '@/components/trade-ops/kill-switch-tabs',
  '@/components/trade-ops/kit',
  '@/components/trade-ops/quant-halt-desk',
  '@/lib/console-status',
  '@/lib/control-plane-client',
  '@/lib/desk/module-kill-model',
  '@/lib/ledger/reconciliation-server',
  '@/lib/operator-edge-client',
  '@/lib/operator-env',
  '@/lib/operator-tools-catalog',
  '@/lib/ops-desk/catalog',
  '@/lib/ops-desk/server',
  '@/lib/search/cross-search',
  '@/lib/support/server',
  '@/lib/trade-ops/copy-bots-pauses-calls',
  '@/lib/trade-ops/kill-switch-model',
  '@/lib/trade-ops/quant-halts-calls',
]) {
  vi.doMock(path, () => behindTheGuard(path));
}

import { requireModulePage } from './module-page-guard';
import { MODULE_ROUTES, type ModuleId } from './modules';

type Page = (props: { searchParams: Promise<Record<string, string>>; params: Promise<Record<string, string>> }) => unknown;
const PAGES: Record<ModuleId, () => Promise<{ default: Page }>> = {
  accounts: () => import('@/app/(console)/accounts/page'),
  killswitches: () => import('@/app/(console)/page'),
  ledger: () => import('@/app/(console)/ledger/page'),
  tools: () => import('@/app/(console)/tools/page'),
  support: () => import('@/app/(console)/support/page'),
  'bank-ops': () => import('@/app/(console)/bank-ops/page'),
  tradeops: () => import('@/app/(console)/trade-ops/kill-switch/page'),
  'identity-ops': () => import('@/app/(console)/identity-ops/page'),
} as never;
const props = { searchParams: Promise.resolve({}), params: Promise.resolve({}) };
const render = async (page: Page) => page(props);

afterEach(() => {
  vi.unstubAllEnvs();
  guarded.ids.length = 0;
  founder.requireFounderPage.mockClear();
});

describe('page-level module guard', () => {
  it('lets an enabled module render, and everything when no gate is set', () => {
    expect(() => requireModulePage('accounts', { ADMIN_MODULES: 'accounts' })).not.toThrow();
    expect(() => requireModulePage('tools', {})).not.toThrow();
  });

  it('404s when no module is enabled', () => {
    expect(() => requireModulePage('accounts', { ADMIN_MODULES: 'bogus' })).toThrow('NOT_FOUND');
  });

  it.each(MODULE_ROUTES.map((route) => [route.href, route] as const))(
    'the console page at %s asks for its own module first, and does not render while it is off',
    async (_href, route) => {
      expect(Object.keys(PAGES).sort()).toEqual(MODULE_ROUTES.map((r) => r.id).sort());
      const other = MODULE_ROUTES.find((r) => r.id !== route.id)!;
      const { default: page } = await PAGES[route.id]();
      vi.stubEnv('ADMIN_MODULES', other.id);
      await expect(render(page)).rejects.toThrow(`REDIRECT:${other.href}`);
      expect(guarded.ids).toEqual([route.id]);
      expect(founder.requireFounderPage).not.toHaveBeenCalled();
    },
  );

  it('guards every trade desk room through its layout', async () => {
    const { default: TradeOpsLayout } = await import('@/app/(console)/trade-ops/layout');
    vi.stubEnv('ADMIN_MODULES', 'accounts');
    expect(() => TradeOpsLayout({ children: null })).toThrow('REDIRECT:/accounts');
    expect(guarded.ids).toEqual(['tradeops']);
    vi.stubEnv('ADMIN_MODULES', 'tradeops');
    expect(TradeOpsLayout({ children: 'room' })).toMatchObject({ props: { children: 'room' } });
    expect(() => requireModulePage('tradeops', { ADMIN_MODULES: 'accounts' })).toThrow('REDIRECT:/accounts');
  });
});
// before, run 2
// after, run 1
