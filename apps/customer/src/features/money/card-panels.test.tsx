import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
vi.mock('../session', async (original) => {
  const real = await original<typeof import('../session')>();
  return { ...real, useSession: () => ({ api: { canWrite: () => true, query: async () => ({ ok: false }) }, userId: 'user-1' }) as never };
});
import { OrderCard } from './CardPanels';

const open = () => undefined;

describe('card screens show every control and say why one is off', () => {
  it('ordering is disabled with the first reason that applies', () => {
    const none = renderToStaticMarkup(<OrderCard open={open} programme={null} assets={[{ assetId: 'USDT', available: '1' }]} />);
    expect(none).toContain('No card issuer is connected');
    expect(none).toMatch(/<button[^>]*disabled[^>]*>Order a card<\/button>/);
    const test = renderToStaticMarkup(
      <OrderCard open={open} programme={{ id: 'card-sim', simulated: true }} assets={[{ assetId: 'USDT', available: '1' }]} />,
    );
    expect(test).toContain('test card programme');
    const poor = renderToStaticMarkup(<OrderCard open={open} programme={{ id: 'issuer-x', simulated: false }} assets={[]} />);
    expect(poor).toContain('needs a balance');
    const ready = renderToStaticMarkup(
      <OrderCard open={open} programme={{ id: 'issuer-x', simulated: false }} assets={[{ assetId: 'USDT', available: '1' }]} />,
    );
    expect(ready).not.toMatch(/<button[^>]*disabled[^>]*>Order a card<\/button>/);
  });
});
