import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { query, mutate, call, draft } = vi.hoisted(() => ({
  query: vi.fn(() => new Promise(() => undefined)),
  mutate: vi.fn(() => new Promise(() => undefined)),
  call: vi.fn(() => new Promise(() => undefined)),
  draft: { current: null as null | { name: string; cash: string; blocks: unknown[]; drawdown: string; notional: string; kill: string } },
}));

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
vi.mock('../session', async (original) => {
  const real = await original<typeof import('../session')>();
  const api = { query, mutate, call, canWrite: () => true };
  const session = { api, userId: 'a0000000-0000-4000-8000-000000000001', session: null };
  return { ...real, useSession: () => session as unknown as ReturnType<typeof real.useSession>, useApi: () => api as never };
});
vi.mock('./quant-draft', async (original) => {
  const real = await original<typeof import('./quant-draft')>();
  return { ...real, readDraft: () => draft.current };
});
import { Quant } from './Quant';

const render = () => {
  vi.stubGlobal('location', {
    pathname: '/quant/backtest',
    search: '',
    hash: '',
    origin: 'https://app.test',
    href: 'https://app.test/quant/backtest',
  });
  const html = renderToStaticMarkup(<Quant mode="backtest" />);
  vi.unstubAllGlobals();
  return html;
};

describe('Quant Backtest form', () => {
  beforeEach(() => {
    draft.current = null;
  });

  it('with no local draft it points to Studio instead of a free-text Strategy ID', () => {
    const html = render();
    expect(html).toContain('Create a strategy in Studio first');
    expect(html).toContain('href="/quant/studio"');
    expect(html).not.toContain('Strategy ID');
    expect(html).toMatch(/<button[^>]*disabled[^>]*>.*?Review historical analysis/);
    expect(html).toContain('Choose a strategy draft');
    expect(html).not.toContain('whole strategy');
    expect(html).toContain('It does not run your strategy.');
  });
});
