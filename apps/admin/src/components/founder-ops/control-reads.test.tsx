import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { founderCookie, sealFounderSession, type FounderSession } from '@/lib/founder-session';
import { founderReadService } from '@/testing/founder-read-fixtures';

let incoming = new Headers();
vi.mock('next/headers', () => ({ headers: async () => incoming }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
import FounderOpsPage from '@/app/(console)/[...founderPath]/page';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const KEY = Buffer.alloc(32, 9);
const now = new Date(TEST_NOW_MS);
const session: FounderSession = {
  userId: '00000000-0000-4000-8000-000000000100',
  accessToken: 'TEST-token',
  refreshToken: 'TEST-refresh',
  issuedAt: now.toISOString(),
  expiresAt: new Date(now.getTime() + 3_600_000).toISOString(),
  csrf: Buffer.alloc(32, 3).toString('base64url'),
};

beforeEach(() => {
  vi.stubEnv('APP_ENV', 'test');
  vi.stubEnv('ADMIN_ORIGIN', 'https://admin.example');
  vi.stubEnv('ADMIN_SESSION_SECRET', KEY.toString('base64url'));
  vi.stubEnv('EDGE_URL', 'http://edge');
  vi.stubEnv('ADMIN_MODULES', 'merchants');
  incoming = new Headers({
    host: 'admin.example',
    cookie: founderCookie(
      sealFounderSession(session, { origin: 'https://admin.example', edgeUrl: 'http://edge', key: KEY }, now),
      3600,
    ).split(';')[0]!,
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function serve(overrides: Record<string, unknown> = {}) {
  const service = founderReadService(overrides);
  vi.stubGlobal('fetch', vi.fn(service.fetchImpl));
  return service.seen;
}
const founder = (path: string, query: Record<string, string> = {}) =>
  FounderOpsPage({ params: Promise.resolve({ founderPath: path.slice(1).split('/') }), searchParams: Promise.resolve(query) }).then((el) =>
    renderToStaticMarkup(el as never),
  );
const calls = (seen: ReturnType<typeof serve>, procedure: string) => seen.filter((s) => s.procedure === procedure);

describe('F54 merchant tiers', () => {
  it('shows every tier with exact caps, reserve, thresholds, lifetime and the merchant count', async () => {
    const seen = serve();
    const out = await founder('/pricing/tiers');
    expect(out).toContain('TEST DATA Standard');
    expect(out).toContain('standard_test');
    expect(out).toContain('9,007,199,254,740,993.000000000000000001 USDT');
    expect(out).toContain('New payout destinations per day: 20');
    expect(out).toContain('5.00% (500 bps) held 7 days');
    expect(out).toContain('No rolling reserve');
    expect(out).toContain('10,000.00 USDT or more');
    expect(out).toContain('1 day');
    expect(out).toContain('1 hour');
    expect(out).toContain('>12<');
    expect(out).toContain('Export CSV (2)');
    expect(out).not.toContain('founderAdmin.');
    expect(out).not.toContain("aren't available");
    expect(calls(seen, 'founderAdmin.control.tiers.list')).toHaveLength(1);
  });
});
