import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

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
import { P2P } from './P2P';

const render = (path: string) => {
  vi.stubGlobal('location', {
    pathname: path.split('?')[0],
    search: '',
    hash: '',
    origin: 'https://app.test',
    href: `https://app.test${path}`,
  });
  return renderToStaticMarkup(<P2P path={path} />);
};
const current = (html: string) =>
  [...html.matchAll(/<a[^>]*aria-current="page"[^>]*>(.*?)<\/a>/g)].map((match) => match[1]!.replace(/<[^>]*>/g, ''));

describe('person-to-person rooms with nothing chosen', () => {
  beforeEach(() => vi.unstubAllGlobals());

  it('/chat with no order asks which order, links to Your orders, and marks one tab only', () => {
    const html = render('/chat');
    expect(html).toContain('Choose an order');
    expect(html).toMatch(/<a[^>]*href="\/uc\/order"[^>]*>Go to Your orders<\/a>/);
    expect(html).not.toContain('The request was refused');
    expect(html).not.toContain('Try again');
    expect(current(html)).toEqual(['Your orders']);
  });

  // The old case held that the board marks one room tab, Offers. The drawn board has no room tabs; the one-tab rule is
  // checked where they are now, Trading access, with the board's way there.
  it('the board carries no rooms row, and its Verification row opens Trading access, which marks one tab only', () => {
    const board = render('/p2p');
    expect(current(board)).toEqual([]);
    expect(board).toContain('href="/p2p/access"');
    expect(current(render('/p2p/access'))).toEqual(['Trading access']);
  });

  it('/uc/ad/update with no offer is headed Edit offer, never Create an offer, and links to Your offers', () => {
    const html = render('/uc/ad/update');
    expect(html).toMatch(/<h1[^>]*>Edit offer<\/h1>/);
    expect(html).not.toContain('Create an offer');
    expect(html).toContain('Pick an offer to edit');
    expect(html).toMatch(/<a[^>]*href="\/uc\/ad"[^>]*>Go to Your offers<\/a>/);
    expect(html).not.toContain('<input');
    expect(html).not.toContain('Service readiness');
  });

  it('/uc/ad/create keeps its own heading', () => {
    expect(render('/uc/ad/create')).toMatch(/<h1[^>]*>Create an offer<\/h1>/);
  });

  it('the counterparty room explains what it is for and where to go, instead of one line', () => {
    const html = render('/checkuser');
    expect(html).toContain('Choose a counterparty');
    expect(html).toContain('the other person in a trade');
    expect(html).toMatch(/<a[^>]*href="\/p2p"[^>]*>Browse offers<\/a>/);
    expect(html).toMatch(/<a[^>]*href="\/uc\/order"[^>]*>Go to Your orders<\/a>/);
  });

  // The old case also held that the board offers a refresh and a specific offer by its ID. Refresh is checked on the
  // loaded board in p2p-empty-board.test.tsx, and the ID box on Trading access, where it is now.
  it('the offer board no longer talks about windows, references or responses', () => {
    const html = render('/p2p');
    expect(render('/p2p/access')).toContain('Open a specific offer');
    expect(html).not.toMatch(/known offer reference|offer window|per response|complete history/i);
  });
});
