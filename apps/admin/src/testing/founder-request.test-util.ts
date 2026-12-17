import { vi } from 'vitest';
import { founderCookie, sealFounderSession, type FounderSession } from '@/lib/founder-session';

const TEST_FOUNDER_ORIGIN = 'https://admin.example';
export const TEST_FOUNDER_USER = '11111111-1111-4111-8111-111111111111';
const TEST_FOUNDER_KEY = Buffer.alloc(32, 1);
const TEST_FOUNDER_SECRET = TEST_FOUNDER_KEY.toString('base64url');
const TEST_FOUNDER_CSRF = 'c'.repeat(43);

export function configureFounderEnv(edgeUrl = 'http://edge:4000'): void {
  vi.stubEnv('ADMIN_ORIGIN', TEST_FOUNDER_ORIGIN);
  vi.stubEnv('EDGE_URL', edgeUrl);
  vi.stubEnv('ADMIN_SESSION_SECRET', TEST_FOUNDER_SECRET);
  vi.stubEnv('APP_ENV', 'test');
}

export function founderRequest(
  path: string,
  init: RequestInit = {},
  options: { edgeUrl?: string; userId?: string; accessToken?: string; signedIn?: boolean; origin?: string } = {},
): Request {
  const edgeUrl = options.edgeUrl ?? process.env.EDGE_URL ?? 'http://edge:4000';
  const headers = new Headers(init.headers);
  const method = (init.method ?? 'GET').toUpperCase();
  if (options.signedIn !== false) {
    const now = new Date();
    const session: FounderSession = {
      userId: options.userId ?? TEST_FOUNDER_USER,
      accessToken: options.accessToken ?? 'founder-access-token',
      refreshToken: 'r',
      issuedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 3_600_000).toISOString(),
      csrf: TEST_FOUNDER_CSRF,
    };
    const token = sealFounderSession(session, { origin: TEST_FOUNDER_ORIGIN, edgeUrl, key: TEST_FOUNDER_KEY }, now);
    headers.set('cookie', founderCookie(token, 3600).split(';')[0]!);
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      headers.set('origin', options.origin ?? TEST_FOUNDER_ORIGIN);
      headers.set('x-intafaced-csrf', TEST_FOUNDER_CSRF);
    }
  }
  return new Request(`${TEST_FOUNDER_ORIGIN}${path}`, { ...init, headers });
}

export function stubFounderFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
  options: { userId?: string | (() => string) } = {},
): typeof fetch {
  const resolveUserId = () => (typeof options.userId === 'function' ? options.userId() : (options.userId ?? TEST_FOUNDER_USER));
  const wrapped: typeof fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('accountControls.operatorStatus')) {
      return Response.json({
        result: {
          data: {
            json: { status: 'enabled', userId: resolveUserId(), version: '1', changedAt: new Date().toISOString() },
          },
        },
      });
    }
    if (url.includes('consoleMode.get')) {
      return Response.json({
        result: {
          data: {
            json: {
              readOnly: false,
              reason: null,
              revision: 0,
              changedAt: null,
              requesterId: null,
              approverId: null,
              asOf: new Date().toISOString(),
            },
          },
        },
      });
    }
    return handler(url, init);
  }) as typeof fetch;
  vi.stubGlobal('fetch', wrapped);
  return wrapped;
}
