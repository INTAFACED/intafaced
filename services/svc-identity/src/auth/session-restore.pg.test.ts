import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { createIdentityRouter } from '../router.js';
import { AuthService, AuthError } from './auth-service.js';
import { RankService } from '../rank/rank-service.js';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { cookiePathMatches, installRefreshCookieHooks, REFRESH_COOKIE_NAME, REFRESH_COOKIE_PATHS } from './refresh-cookie.js';
import { DEVICE_COOKIE_NAME, DEVICE_COOKIE_PATH } from './trusted-devices.js';
import { hashToken } from './passwords.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const PASSWORD = 'correct horse battery staple';
const tokenConfig = {
  secret: 'an-identity-test-signing-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};
const webauthnConfig = {
  rpID: 'localhost',
  rpName: 'INTAFACED',
  origin: 'http://localhost:3000',
};

const here = dirname(fileURLToPath(import.meta.url));
const migrations = readdirSync(join(here, '..', '..', 'drizzle'))
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(here, '..', '..', 'drizzle', f), 'utf8'));

function cookieLines(res: { headers: object }): string[] {
  const raw = (res.headers as { 'set-cookie'?: unknown })['set-cookie'];
  const all = Array.isArray(raw) ? raw.map(String) : typeof raw === 'string' ? [raw] : [];
  const device = all.filter((line) => line.startsWith(`${DEVICE_COOKIE_NAME}=`));
  expect(device.length).toBeLessThanOrEqual(1);
  for (const line of device) expect(line).toContain(`Path=${DEVICE_COOKIE_PATH}`);
  const lines = all.filter((line) => !line.startsWith(`${DEVICE_COOKIE_NAME}=`));
  expect(lines).toHaveLength(REFRESH_COOKIE_PATHS.length);
  return lines;
}

function cookieValue(lines: string[]): string {
  const values = lines.map((line) => {
    const first = line.split(';')[0] ?? '';
    expect(first.startsWith(`${REFRESH_COOKIE_NAME}=`)).toBe(true);
    return first.slice(REFRESH_COOKIE_NAME.length + 1);
  });
  expect(new Set(values).size).toBe(1);
  return values[0]!;
}

function expectCookiePaths(lines: string[]): void {
  for (const path of REFRESH_COOKIE_PATHS) {
    expect(lines.some((line) => line.includes(`Path=${path}`))).toBe(true);
    expect(cookiePathMatches(path, path)).toBe(true);
  }
  expect(cookiePathMatches('/trpc/auth.', '/trpc/auth.refresh')).toBe(false);
}

function wireData(res: { json: () => unknown }): Record<string, unknown> {
  const body = res.json() as { result?: { data?: Record<string, unknown> }; error?: unknown };
  if (!body.result?.data) throw new Error(`unexpected wire body ${JSON.stringify(body)}`);
  return body.result.data;
}

const available = await postgresAvailable(URL);

if (!available) {
  describe.skip('session restore (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity',
    url: URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const bus = new MemoryEventBus('svc-identity');
  const rank = new RankService(db.sql, bus);
  const totpKey = randomBytes(32).toString('base64');
  const auth = new AuthService(db.sql, bus, rank, tokenConfig, webauthnConfig, totpKey, undefined, undefined, 25, 10);
  const recovering = new AuthService(db.sql, bus, rank, tokenConfig, webauthnConfig, totpKey, undefined, undefined, 25, 10, 600);
  await rank.seedTiers();
  let n = 0;
  const unique = () => `sr${process.pid}${++n}`;

  async function app(service: AuthService = auth, localStack = true): Promise<FastifyInstance> {
    const router = createIdentityRouter(service, rank, { registrationOpen: true, webauthnEnabled: true });
    const server = Fastify({ logger: false });
    const refreshCookieOf = installRefreshCookieHooks(server, { localStack });
    await server.register(fastifyTRPCPlugin, {
      prefix: '/trpc',
      trpcOptions: {
        router,
        createContext: ({ req }) => ({
          principal: null,
          service: null,
          region: 'DE',
          requestId: 'req-session-restore',
          refreshCookie: refreshCookieOf(req) ?? null,
        }),
      } satisfies FastifyTRPCPluginOptions<typeof router>['trpcOptions'],
    });
    await server.ready();
    return server;
  }

  beforeEach(async () => {
    await db.truncateAll();
    await rank.seedTiers();
  });
  afterAll(async () => {
    await db.drop();
  });

  async function registerUser() {
    const handle = unique();
    await auth.register({ handle, email: `${handle}@example.com`, password: PASSWORD, region: 'DE' });
    return handle;
  }

  it('password sign-in sets the cookie and omits refreshToken from a browser reply', async () => {
    const handle = await registerUser();
    const server = await app();
    try {
      const browser = await server.inject({
        method: 'POST',
        url: '/trpc/auth.login',
        headers: { host: 'localhost:4002', origin: 'http://localhost:3000' },
        payload: { identifier: handle, password: PASSWORD },
      });
      expect(browser.statusCode).toBe(200);
      const lines = cookieLines(browser);
      expect(lines.every((line) => line.includes('HttpOnly'))).toBe(true);
      expect(lines.every((line) => line.includes('SameSite=Strict'))).toBe(true);
      expectCookiePaths(lines);
      expect(lines.every((line) => line.includes('Max-Age=2592000'))).toBe(true);
      expect(lines.some((line) => line.includes('Secure'))).toBe(false);
      expect(lines.some((line) => line.toLowerCase().includes('domain='))).toBe(false);
      const token = cookieValue(lines);
      const body = wireData(browser);
      expect(lines.length).toBe(REFRESH_COOKIE_PATHS.length);
      expect(body).not.toHaveProperty('refreshToken');
      expect(token.length).toBeGreaterThan(0);
      expect(typeof body.accessToken).toBe('string');

      const secure = await server.inject({
        method: 'POST',
        url: '/trpc/auth.login',
        headers: { host: 'app.example.com', origin: 'https://app.example.com' },
        payload: { identifier: handle, password: PASSWORD },
      });
      expect(cookieLines(secure).every((line) => line.includes('Secure'))).toBe(true);

      const api = await server.inject({
        method: 'POST',
        url: '/trpc/auth.login',
        headers: { host: 'app.example.com' },
        payload: { identifier: handle, password: PASSWORD },
      });
      const apiBody = wireData(api);
      expect(apiBody.refreshToken).toBe(cookieValue(cookieLines(api)));
      expect(typeof apiBody.refreshToken).toBe('string');
    } finally {
      await server.close();
    }
  });

  // Catches: a 30-day sign-in and a 400-day device key that a browser would also send over a plain line, because a proxy on the same machine asked for
  // `localhost` and the cookie was made as for a developer.
  it('keeps every sign-in cookie to an encrypted line outside a developer’s own stack, whatever address the proxy asks for', async () => {
    const handle = await registerUser();
    const server = await app(auth, false);
    try {
      for (const host of ['localhost:4002', '127.0.0.1:4002', '[::1]:4002']) {
        const res = await server.inject({
          method: 'POST',
          url: '/trpc/auth.login',
          headers: { host, origin: 'http://localhost:3000' },
          payload: { identifier: handle, password: PASSWORD },
        });
        const lines = [res.headers['set-cookie']].flat().map(String);
        expect(lines.map((line) => line.split('=')[0])).toEqual([REFRESH_COOKIE_NAME, REFRESH_COOKIE_NAME, DEVICE_COOKIE_NAME]);
        expect(lines.every((line) => line.includes('; Secure'))).toBe(true);
      }
    } finally {
      await server.close();
    }
  });

  it('reuse outside the grace window revokes every live session, including another device', async () => {
    const handle = await registerUser();
    const phone = await auth.login({ identifier: handle, password: PASSWORD });
    const laptop = await auth.login({ identifier: handle, password: PASSWORD });
    const rotated = await auth.refresh(phone.refreshToken);
    await db.sql`UPDATE sessions SET rotated_at = now() - interval '2 minutes' WHERE refresh_hash = ${hashToken(phone.refreshToken)}`;
    await expect(auth.refresh(phone.refreshToken)).rejects.toMatchObject({ code: 'auth.session_reused' });
    await expect(auth.refresh(rotated.refreshToken)).rejects.toThrow(AuthError);
    await expect(auth.refresh(laptop.refreshToken)).rejects.toThrow(AuthError);
  });

  describe('a browser that never got the reply to its renewal (#16488)', () => {
    const browserHeaders = { host: 'localhost', origin: 'http://localhost:3000' };

    async function signIn(server: FastifyInstance, handle: string): Promise<{ refresh: string; device: string }> {
      const res = await server.inject({
        method: 'POST',
        url: '/trpc/auth.login',
        headers: browserHeaders,
        payload: { identifier: handle, password: PASSWORD },
      });
      const all = ([] as string[]).concat((res.headers['set-cookie'] as string | string[] | undefined) ?? []);
      const device = all.find((line) => line.startsWith(`${DEVICE_COOKIE_NAME}=`))?.split(';')[0];
      if (!device) throw new Error('sign-in set no device cookie');
      return { refresh: cookieValue(cookieLines(res)), device };
    }

    const renew = (server: FastifyInstance, refresh: string, device: string) =>
      server.inject({
        method: 'POST',
        url: '/trpc/auth.refresh',
        headers: { ...browserHeaders, cookie: `${REFRESH_COOKIE_NAME}=${refresh}; ${device}` },
        payload: {},
      });

    const replyLostFor = (refresh: string, seconds: number) =>
      db.sql`UPDATE sessions SET rotated_at = now() - (${seconds} * interval '1 second') WHERE refresh_hash = ${hashToken(refresh)}`;

    async function liveSessions(): Promise<number> {
      const rows = await db.sql<Array<{ n: number }>>`SELECT count(*)::int AS n FROM sessions WHERE revoked = false`;
      return Number(rows[0]?.n ?? 0);
    }

    // Catches: a tester with a short network gap signed out on every device, because the old cookie counts as theft (#16488).
    // Types and the service-level test pass while the door sends no device key, so only the cookies through HTTP show it.
    it('is still signed in when it comes back within 10 minutes, and so are its other devices', async () => {
      const handle = await registerUser();
      const server = await app(recovering);
      try {
        const phone = await signIn(server, handle);
        await signIn(server, handle);
        const waiting = cookieValue(cookieLines(await renew(server, phone.refresh, phone.device)));
        await replyLostFor(phone.refresh, 590);
        const live = await liveSessions();
        const back = await renew(server, phone.refresh, phone.device);
        expect(back.statusCode).toBe(200);
        expect(cookieValue(cookieLines(back))).toBe(waiting);
        expect(await liveSessions()).toBe(live);
        expect((await renew(server, waiting, phone.device)).statusCode).toBe(200);
      } finally {
        await server.close();
      }
    });

    // Catches: the 10-minute window letting a stolen old cookie back in after the real browser has moved on; nothing else
    // sends one through the door with the window open and the right device cookie beside it.
    it('ends every session when the replacement was already used', async () => {
      const handle = await registerUser();
      const server = await app(recovering);
      try {
        const phone = await signIn(server, handle);
        await signIn(server, handle);
        const next = cookieValue(cookieLines(await renew(server, phone.refresh, phone.device)));
        expect((await renew(server, next, phone.device)).statusCode).toBe(200);
        await replyLostFor(phone.refresh, 60);
        const replay = await renew(server, phone.refresh, phone.device);
        expect(replay.statusCode).toBe(401);
        expect(JSON.stringify(replay.json())).toContain('auth.session_reused');
        expect(await liveSessions()).toBe(0);
      } finally {
        await server.close();
      }
    });

    // Catches: the door dropping the device cookie, so a stolen old cookie is handed the waiting sign-in (#16488). It shipped
    // that way: the device option was optional, so types passed, and the service-level test passed its own value.
    it('gives the waiting sign-in to no other device', async () => {
      const handle = await registerUser();
      const server = await app(recovering);
      try {
        const phone = await signIn(server, handle);
        const laptop = await signIn(server, handle);
        expect(laptop.device).not.toBe(phone.device);
        await renew(server, phone.refresh, phone.device);
        await replyLostFor(phone.refresh, 60);
        const stolen = await renew(server, phone.refresh, laptop.device);
        expect(stolen.statusCode).toBe(401);
        expect(JSON.stringify(stolen.json())).toContain('auth.session_reused');
        expect(await liveSessions()).toBe(0);
      } finally {
        await server.close();
      }
    });
  });

  it('grace refresh refuses a frozen account and revokes the successor', async () => {
    const handle = await registerUser();
    const t0 = await auth.login({ identifier: handle, password: PASSWORD });
    const t1 = await auth.refresh(t0.refreshToken);
    await db.sql`UPDATE users SET status = 'frozen' WHERE id = ${t0.userId}`;
    await expect(auth.refresh(t0.refreshToken)).rejects.toMatchObject({ code: 'auth.account_frozen' });
    const successor = await db.sql<Array<{ revoked: boolean }>>`SELECT revoked FROM sessions WHERE id = ${t1.sessionId}`;
    expect(successor[0]?.revoked).toBe(true);
    await expect(auth.refresh(t1.refreshToken)).rejects.toThrow(AuthError);
  });
}
