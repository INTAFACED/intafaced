// Issue 14896: an empty offer board was a dead end (no way to post, nowhere to fund), and Asset was a blank text box.
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
vi.mock('./p2p-view', () => ({
  useP2PView: () => ({ api: {}, userId: 'a0000000-0000-4000-8000-000000000001', epoch: 0, current: () => true }),
}));
const pending = () => new Promise<never>(() => {});
vi.mock('./pay-api', async (original) => {
  const real = await original<typeof import('./pay-api')>();
  return {
    ...real,
    createPersonalPayApi: () =>
      new Proxy({ guard: { status: () => undefined, restore: () => Promise.resolve() } } as Record<string, unknown>, {
        get: (target, key: string) => (key in target ? target[key] : pending),
      }),
  };
});
import { betaRoomList } from '../../app/beta-volt';
import { betaHidden } from '../../app/feature-registry';
import { rooms } from '../../app/navigation';
import betaScreens from '../../app/beta-screens.json';
import { EmptyBoard } from './P2POffers';
import { P2P } from './P2P';

const links = (html: string) => [...html.matchAll(/<a[^>]*href="([^"]+)"[^>]*>([^<]*)<\/a>/g)].map((m) => [m[1], m[2]]);

afterEach(() => vi.unstubAllGlobals());

describe('J-p2p empty offer board (issue 14896)', () => {
  it('tells the trader what to do next: post an offer, deposit, or convert', () => {
    const html = renderToStaticMarkup(<EmptyBoard />);
    expect(html).toContain('No offers match');
    expect(links(html)).toEqual([
      ['/uc/ad/create', 'Post your own offer'],
      ['/wallet/venue', 'Deposit from your wallet'],
      ['/trade/convert', 'Convert what you hold'],
    ]);
  });

  it('in the beta, where posting is off, names what posting waits for and keeps deposit and Convert, which the beta shows', () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
    const html = renderToStaticMarkup(<EmptyBoard />);
    expect(html).toContain('Posting your own offer waits for a provider that encrypts your payment details.');
    expect(links(html).map(([href]) => href)).toEqual(['/wallet/venue', '/trade/convert']);
    expect(betaHidden('/wallet/venue')).toBe(false);
    expect(betaHidden('/trade/convert')).toBe(false);
  });

  it('Asset offers USDT and USDC to pick, not a blank text box', () => {
    vi.stubGlobal('location', { pathname: '/p2p', search: '', hash: '', origin: 'https://app.test', href: 'https://app.test/p2p' });
    const html = renderToStaticMarkup(<P2P path="/p2p" />);
    const filters = html.slice(html.indexOf('data-testid="pay-filters"'));
    const asset = filters.slice(0, filters.indexOf('</select>'));
    expect(asset).toContain('<span');
    expect(asset).toMatch(/>Asset</);
    expect([...asset.matchAll(/<option[^>]*value="([^"]*)"/g)].map((m) => m[1])).toEqual(['', 'USDT', 'USDC']);
  });
});
