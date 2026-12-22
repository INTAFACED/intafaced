import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { founderCookie, sealFounderSession, type FounderSession } from '@/lib/founder-session';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

let incoming = new Headers();
vi.mock('next/headers', () => ({ headers: async () => incoming }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ push: () => undefined }),
}));

import MerchantsHome from './page';
import AllMerchants from './all/page';
import MerchantDetail from './[id]/page';
import RegistriesIndex from './registries/page';
import RegistryList from './registries/[kind]/page';
import RegistryNew from './registries/[kind]/new/page';
import RegistryEntry from './registries/[kind]/[key]/page';
import Treasury from './treasury/page';
import Approvals from './approvals/page';
import MerchantsLayout from './layout';

const ORIGINAL_ENV = { ...process.env };
const ORIGIN = 'https://admin.example';
const EDGE = 'http://edge:4000';
const KEY = Buffer.alloc(32, 4);
const USER = '11111111-1111-4111-8111-111111111111';
const MID = '22222222-2222-4222-8222-222222222222';
const NOW = new Date(TEST_NOW_MS);

function configure(extra: Record<string, string> = {}) {
  vi.stubEnv('ADMIN_ORIGIN', ORIGIN);
  vi.stubEnv('EDGE_URL', EDGE);
  vi.stubEnv('ADMIN_SESSION_SECRET', KEY.toString('base64url'));
  vi.stubEnv('APP_ENV', 'test');
  for (const [k, v] of Object.entries(extra)) vi.stubEnv(k, v);
}
function signIn() {
  const s: FounderSession = {
    userId: USER,
    accessToken: 'founder-access-token',
    refreshToken: 'r',
    issuedAt: NOW.toISOString(),
    expiresAt: new Date(NOW.getTime() + 3_600_000).toISOString(),
    csrf: Buffer.alloc(32, 5).toString('base64url'),
  };
  incoming = new Headers({
    host: 'admin.example',
    cookie: founderCookie(sealFounderSession(s, { origin: ORIGIN, edgeUrl: EDGE, key: KEY }, NOW), 3600).split(';')[0]!,
  });
}
const signedOut = () => {
  incoming = new Headers({ host: 'admin.example' });
};

const sp = (v: Record<string, string> = {}) => Promise.resolve(v);

beforeEach(() => {
  configure();
});
afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function outcome(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
    return 'rendered';
  } catch (e) {
    const digest = String((e as { digest?: string }).digest ?? '');
    if (digest.startsWith('NEXT_REDIRECT')) return `redirect:${digest.split(';')[2]}`;
    if (digest === 'NEXT_HTTP_ERROR_FALLBACK;404' || digest === 'NEXT_NOT_FOUND') return 'not-found';
    throw e;
  }
}

const PAGES: [string, () => Promise<unknown>][] = [
  ['/merchants', () => MerchantsHome({ searchParams: sp() })],
  ['/merchants/all', () => AllMerchants({ searchParams: sp() })],
  ['/merchants/[id]', () => MerchantDetail({ params: Promise.resolve({ id: MID }), searchParams: sp() })],
  ['/merchants/registries', () => RegistriesIndex()],
  ['/merchants/registries/[kind]', () => RegistryList({ params: Promise.resolve({ kind: 'venues' }) })],
  ['/merchants/registries/[kind]/new', () => RegistryNew({ params: Promise.resolve({ kind: 'venues' }) })],
  ['/merchants/registries/[kind]/[key]', () => RegistryEntry({ params: Promise.resolve({ kind: 'venues', key: 'binance-testnet' }) })],
  ['/merchants/treasury', () => Treasury()],
  ['/merchants/approvals', () => Approvals({ searchParams: sp() })],
  ['layout', () => MerchantsLayout({ children: null })],
];

describe('G6: every Merchants page is founder-gated before it reads anything', () => {
  it.each(PAGES)('%s with no founder cookie redirects to /login and calls no service', async (_n, run) => {
    signedOut();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(await outcome(run)).toBe('redirect:/login');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(PAGES)('%s with a forged cookie redirects to /login', async (_n, run) => {
    incoming = new Headers({ host: 'admin.example', cookie: '__Host-intafaced-admin=forged' });
    vi.stubGlobal('fetch', vi.fn());
    expect(await outcome(run)).toBe('redirect:/login');
  });

  it.each(PAGES)('%s for a signed-in user who is not a founder redirects to /login and reads no merchant data', async (_n, run) => {
    signIn();
    const seen: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        seen.push(url);
        return Response.json({ result: { data: { json: { status: 'not_operator', userId: USER } } } });
      }),
    );
    expect(await outcome(run)).toBe('redirect:/login');
    expect(seen.length).toBeGreaterThan(0);
    expect(
      seen.every((u) => u.includes('/identity/') && (u.includes('accountControls.operatorStatus') || u.includes('staffTestStatus'))),
    ).toBe(true);
  });

  it.each(PAGES)('%s with the merchants module switched off redirects away without touching a service', async (_n, run) => {
    signIn();
    configure({ ADMIN_MODULES: 'accounts' });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(await outcome(run)).toBe('redirect:/accounts');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a request that arrives on the wrong host is not served', async () => {
    signIn();
    incoming.set('host', 'evil.example');
    vi.stubGlobal('fetch', vi.fn());
    expect(await outcome(PAGES[0]![1])).toBe('redirect:/login');
  });
});
