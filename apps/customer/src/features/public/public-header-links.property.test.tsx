import fc from 'fast-check';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Server rendering has no browser store to subscribe to, so the preferences hook answers with the stored defaults.
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

const state: { session: { userId: string } | null; restoreFailed: boolean } = { session: null, restoreFailed: false };
vi.mock('../session', async (original) => {
  const real = await original<typeof import('../session')>();
  return { ...real, useSession: () => ({ ...state }) };
});

import { findRoom } from '../../app/navigation';
import { PublicHeader } from './PublicRoutes';

afterEach(() => {
  vi.unstubAllGlobals();
  state.session = null;
  state.restoreFailed = false;
});

const PUBLIC_PATHS = ['/', '/help', '/helpdetail', '/notice', '/about-us', '/invite', '/app', '/partner', '/lab', '/fees'];
const AUTH_PATHS = ['/login', '/login/code', '/register'];
const segment = fc.stringMatching(/^[a-z0-9-]{1,12}$/);
const path = fc.oneof(
  fc.constantFrom(...PUBLIC_PATHS, ...AUTH_PATHS),
  fc.array(segment, { minLength: 1, maxLength: 3 }).map((parts) => '/' + parts.join('/')),
);
const search = fc.oneof(
  fc.constant(''),
  fc
    .record({ next: fc.constantFrom('/trade', '/money', '/home', '/trade/futures?symbol=ETH-PERP'), ref: segment }, { requiredKeys: [] })
    .map((query) => {
      const text = new URLSearchParams(query as Record<string, string>).toString();
      return text ? '?' + text : '';
    }),
);
const visitor = fc.constantFrom('signed-out', 'signed-in', 'restore-failed');

/** Every in-app address an anchor in the rendered markup points at, without its query, hash or trailing slash. */
function inAppAddresses(html: string): string[] {
  return [...html.matchAll(/<a\b[^>]*\bhref="([^"]*)"/g)]
    .map((match) => match[1]!.replace(/&amp;/g, '&'))
    .filter((href) => href.startsWith('/') && !href.startsWith('//'))
    .map((href) => new URL(href, 'https://intafaced.test').pathname.replace(/(.)\/$/, '$1'));
}

describe('the public header links only to rooms', () => {
  // Catches: a room renamed or moved in the route table (the Markets list leaving /trade/markets for /trade) while a
  // header link still names the old address, so a signed-out visitor's click opens "Page not found". Types and lint
  // cannot see it: an href is a plain string, and the route table is data. Example render tests pin the header's words
  // and sign-in links for a few fixed pages, never that each address it draws opens a room, for every page, query and
  // session state the header is shown with.
  it('every address the header draws opens a room of the route table, on any page, query and session', () => {
    fc.assert(
      fc.property(path, search, visitor, (page, query, who) => {
        vi.stubGlobal('location', { search: query, pathname: page, hash: '' });
        state.session = who === 'signed-in' ? { userId: '11111111-1111-4111-8111-111111111111' } : null;
        state.restoreFailed = who === 'restore-failed';
        const addresses = inAppAddresses(renderToString(<PublicHeader path={page} />));
        expect(addresses.length).toBeGreaterThan(0);
        const lost = addresses.filter((address) => findRoom(address) === undefined);
        expect(lost, `${page}${query} as ${who}`).toEqual([]);
      }),
      { includeErrorInReport: true, seed: Math.floor(Math.random() * 2 ** 31), numRuns: 60 },
    );
  });
});
