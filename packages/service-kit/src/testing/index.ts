import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, expect } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { TRPCError, type Context } from '@intafaced/contracts/trpc';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';

export function serviceDrizzleDir(from: string): string {
  let dir = dirname(from.startsWith('file:') ? fileURLToPath(from) : from);
  for (;;) {
    const candidate = join(dir, 'drizzle');
    if (existsSync(candidate) && existsSync(join(dir, 'package.json'))) return candidate;
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`serviceMigrations: no drizzle/ folder beside a package.json above ${from}`);
    dir = parent;
  }
}

export function serviceMigrations(from: string): string[] {
  const drizzle = serviceDrizzleDir(from);
  return readdirSync(drizzle)
    .filter((name) => name.endsWith('.sql') && !name.endsWith('.down.sql'))
    .sort()
    .map((name) => readFileSync(join(drizzle, name), 'utf8'));
}

export interface ServiceDbOptions {
  readonly service: string;
  readonly from: string;
  readonly extra?: readonly string[];
  readonly url?: string;
  readonly keepRows?: boolean;
}

export interface ServiceDb {
  readonly sql: TestDatabase['sql'];
  readonly db: TestDatabase;
}

export function testAdminUrl(raw = process.env.TEST_DATABASE_URL): string | undefined {
  if (!raw) return undefined;
  const url = new URL(raw);
  if (!url.pathname.replace(/^\//, '').endsWith('_test')) url.pathname = '/intafaced_test';
  return url.toString();
}

export function useServiceDb(options: ServiceDbOptions): ServiceDb {
  let db: TestDatabase | undefined;
  const ready = (): TestDatabase => {
    if (!db) throw new Error('useServiceDb: the database is ready only inside a test or a hook');
    return db;
  };
  beforeAll(async () => {
    const url = options.url ?? testAdminUrl();
    db = await createTestDatabase({
      service: options.service,
      ...(url !== undefined ? { url } : {}),
      migrations: [...serviceMigrations(options.from), ...(options.extra ?? [])],
    });
  }, 120_000);
  if (!options.keepRows) {
    beforeEach(async () => {
      await ready().truncateAll();
    });
  }
  afterAll(async () => {
    await db?.drop();
  }, 30_000);
  return {
    get sql() {
      return ready().sql;
    },
    get db() {
      return ready();
    },
  };
}

export interface EdgeCallerOptions {
  readonly serviceName: string;
  readonly scopes: readonly string[];
  readonly secret?: string;
  readonly region?: string;
}

export interface EdgeCallers {
  readonly secret: string;
  principal(overrides?: Partial<Principal>): Principal;
  signed(principal?: Principal | Partial<Principal>): Context;
  anonymous(): Context;
  forged(principal?: Principal | Partial<Principal>): Context;
  hmacSigned(principal?: Principal | Partial<Principal>, service?: string): Context;
}

export const TEST_USER = '11111111-1111-4111-8111-111111111111';
export const TEST_SESSION = '22222222-2222-4222-8222-222222222222';

export function edgeCallers(options: EdgeCallerOptions): EdgeCallers {
  const secret = options.secret ?? `${options.serviceName}-service-kit-test-edge-secret`;
  const region = options.region ?? 'DE';
  const context = createEdgeContext({ secret, serviceName: options.serviceName });
  let n = 0;
  const principal = (overrides: Partial<Principal> = {}): Principal =>
    ({
      sub: overrides.userId ?? TEST_USER,
      userId: TEST_USER,
      sid: TEST_SESSION,
      scopes: [...options.scopes],
      tier: 'none',
      mfa: false,
      expiresAt: new Date(Date.now() + 60_000),
      ...overrides,
    }) as Principal;
  const full = (p: Principal | Partial<Principal> | undefined): Principal => principal(p ?? {});
  const signed = (p?: Principal | Partial<Principal>): Context => {
    const raw = encodePrincipal(full(p));
    return context({
      headers: {
        'x-intafaced-principal': raw,
        'x-intafaced-principal-sig': signPrincipalHeader(raw, secret, region),
        'x-intafaced-region': region,
      },
      id: `req-signed-${++n}`,
    });
  };
  return {
    secret,
    principal,
    signed,
    hmacSigned: (p, service = options.serviceName) => ({ ...signed(p), service }),
    anonymous: () => context({ headers: { 'x-intafaced-region': region }, id: `req-anon-${++n}` }),
    forged: (p) =>
      context({ headers: { 'x-intafaced-principal': encodePrincipal(full(p)), 'x-intafaced-region': region }, id: `req-forged-${++n}` }),
  };
}

export function refusalCodeOf(err: unknown): string | undefined {
  const read = (e: unknown): string | undefined =>
    e && typeof e === 'object' && 'code' in e && typeof e.code === 'string' ? e.code : undefined;
  return err instanceof TRPCError ? read(err.cause) : read(err);
}

export async function expectRefusal(call: Promise<unknown> | (() => Promise<unknown>), code: string, status?: string): Promise<unknown> {
  let threw = false;
  let thrown: unknown;
  try {
    await (typeof call === 'function' ? call() : call);
  } catch (err) {
    threw = true;
    thrown = err;
  }
  expect(threw, `expected a refusal ${code}, but the call succeeded`).toBe(true);
  expect(refusalCodeOf(thrown)).toBe(code);
  if (status !== undefined) expect((thrown as { code?: unknown }).code).toBe(status);
  return thrown;
}

export function fakeSql<S = unknown>(rows: readonly unknown[] | ((query: string) => readonly unknown[]) = []): S {
  const fn: unknown = async (strings: TemplateStringsArray) => (typeof rows === 'function' ? rows(strings.join('?')) : rows);
  return fn as S;
}

export interface FakeFetchCall {
  readonly url: string;
  readonly init: RequestInit | undefined;
}

export function fakeFetch(answer: (call: FakeFetchCall, n: number) => Response | Promise<Response>): {
  readonly fetch: typeof fetch;
  readonly calls: FakeFetchCall[];
} {
  const calls: FakeFetchCall[] = [];
  const impl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const call: FakeFetchCall = { url: input instanceof Request ? input.url : String(input), init };
    calls.push(call);
    return answer(call, calls.length);
  };
  return { fetch: impl as typeof fetch, calls };
}

export function partial<T>(x: Partial<T>): T {
  return x as T;
}

export function tick(ms = 0): Promise<void> {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}
