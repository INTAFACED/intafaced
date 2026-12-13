import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
vi.mock('../session', async (original) => {
  const real = await original<typeof import('../session')>();
  return { ...real, useSession: () => ({ api: { canWrite: () => true }, userId: 'user-1' }) as never };
});
vi.mock('./components', async (original) => {
  const real = await original<typeof import('./components')>();
  return {
    ...real,
    useBankRecord: () => ({
      resource: { status: 'failed', failure: { ok: false, reason: 'unreachable', message: 'The bank did not answer.' } },
      reload: () => undefined,
    }),
  };
});
vi.mock('./holdings', async (original) => {
  const real = await original<typeof import('./holdings')>();
  return { ...real, useHoldings: () => ({ resource: { status: 'loading' }, reload: () => undefined }) };
});
import { CardOrderRoom } from './CardOrder';

describe('the card order room when the catalogue cannot be read', () => {
  it("offers 'Try again' as the kit's button, not bare text", () => {
    const html = renderToStaticMarkup(<CardOrderRoom />);
    const retry = html.match(/<button[^>]*>Try again<\/button>/)?.[0];
    expect(retry).toBeDefined();
    expect(retry).toContain('lit-button');
    expect(retry).toContain('data-tone="secondary"');
  });
});
