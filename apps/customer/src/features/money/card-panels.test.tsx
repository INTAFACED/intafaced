import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TestSessionProvider } from '../session';
import { OrderCard } from './CardPanels';

const session = { api: { canWrite: () => true, query: async () => ({ ok: false }) }, userId: 'user-1' };
const draw = (node: React.ReactElement) => renderToStaticMarkup(<TestSessionProvider value={session}>{node}</TestSessionProvider>);

const open = () => undefined;

describe('card screens show every control and say why one is off', () => {
  it('ordering is disabled with the first reason that applies', () => {
    const none = draw(<OrderCard open={open} programme={null} assets={[{ assetId: 'USDT', available: '1' }]} />);
    expect(none).toContain('No card issuer is connected');
    expect(none).toMatch(/<button[^>]*disabled[^>]*>Order a card<\/button>/);
    const test = draw(
      <OrderCard open={open} programme={{ id: 'card-sim', simulated: true }} assets={[{ assetId: 'USDT', available: '1' }]} />,
    );
    expect(test).toContain('test card programme');
    const poor = draw(<OrderCard open={open} programme={{ id: 'issuer-x', simulated: false }} assets={[]} />);
    expect(poor).toContain('needs a balance');
    const ready = draw(
      <OrderCard open={open} programme={{ id: 'issuer-x', simulated: false }} assets={[{ assetId: 'USDT', available: '1' }]} />,
    );
    expect(ready).not.toMatch(/<button[^>]*disabled[^>]*>Order a card<\/button>/);
  });
});
