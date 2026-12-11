import type { FastifyInstance } from 'fastify';
import { vi } from 'vitest';
import { issueAccessToken, verifyAccessToken, type Principal } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { productionPostureIssues } from '@intafaced/config/production-posture';

export const BOOT_TIMEOUT_MS = 120_000;

const BOOT_SECRET = 'b'.repeat(32);
export const BOOT_INTERNAL_SECRET = 'i'.repeat(32);
const BOOT_JWT_SECRET = 'j'.repeat(32);

const BASE_ENV: Record<string, string> = {
  NODE_ENV: 'test',
  APP_ENV: 'test',
  DATABASE_URL: 'postgres://u:p@127.0.0.1:1/identity',
  DATABASE_POOL_MAX: '5',
  EDGE_PRINCIPAL_SECRET: BOOT_SECRET,
  INTERNAL_SERVICE_SECRET: BOOT_INTERNAL_SECRET,
  JWT_ACCESS_SECRET: BOOT_JWT_SECRET,
};

function stubIdentityEnv(env: Record<string, string | undefined>): void {
  vi.unstubAllEnvs();
  const given = { ...BASE_ENV, ...env };
  for (const [key, value] of Object.entries(process.env)) {
    if (key in given || value === undefined) continue;
    if (productionPostureIssues({ APP_ENV: 'prod', [key]: value }).length) vi.stubEnv(key, undefined);
  }
  for (const [key, value] of Object.entries(given)) vi.stubEnv(key, value);
}

const PROCESS_EVENTS = ['SIGTERM', 'SIGINT', 'uncaughtException', 'unhandledRejection', 'beforeExit', 'exit'] as const;

export interface SqlCall {
  readonly text: string;
  readonly values: readonly unknown[];
}

export type SqlAnswer = (call: SqlCall) => readonly unknown[] | undefined;

export interface IdentityBoot {
  readonly appRouter: (typeof import('./index.js'))['appRouter'];
  readonly app: FastifyInstance;
  readonly queries: SqlCall[];
}

const isFunction = (a: unknown): a is (tx: unknown) => unknown => typeof a === 'function';
const isListener = (a: unknown): a is (...args: unknown[]) => void => typeof a === 'function';

export function recordingSql(answer: SqlAnswer = () => undefined): { sql: unknown; queries: SqlCall[] } {
  const queries: SqlCall[] = [];
  const fragments = new WeakMap<object, { call: SqlCall; text: string }>();
  const record = (text: string, values: unknown[]) => {
    const call: SqlCall = { text, values };
    queries.push(call);
    const rows = [...(answer(call) ?? [])];
    const self = (): Promise<unknown[]> => query;
    const query = Object.assign(Promise.resolve(rows), { values: self, raw: self, execute: self, simple: self, describe: self });
    return { call, query };
  };
  const template = (strings: readonly unknown[], values: unknown[]) => {
    let text = String(strings[0] ?? '');
    const bound: unknown[] = [];
    values.forEach((value, i) => {
      const fragment = typeof value === 'object' && value !== null ? fragments.get(value) : undefined;
      if (fragment) {
        text += fragment.text;
        const at = queries.indexOf(fragment.call);
        if (at >= 0) queries.splice(at, 1);
      } else {
        text += '?';
        bound.push(value);
      }
      text += String(strings[i + 1] ?? '');
    });
    return record(text, bound).query;
  };
  const sql: unknown = new Proxy(function sql() {}, {
    apply: (_t, _this, args: unknown[]) => {
      const [strings, ...values] = args;
      return Array.isArray(strings) ? template(strings, values) : record(String(strings ?? ''), values).query;
    },
    get: (_t, key) => {
      if (key === 'then') return undefined;
      if (key === 'begin' || key === 'savepoint' || key === 'reserve')
        return async (...args: unknown[]) => {
          const fn = args.find(isFunction);
          return fn ? fn(sql) : sql;
        };
      if (key === 'unsafe')
        return (text: string, values: unknown[] = []) => {
          const { call, query } = record(text, values);
          fragments.set(query, { call, text });
          return query;
        };
      if (key === 'end' || key === 'close' || key === 'release') return async () => undefined;
      if (key === 'json' || key === 'array' || key === 'typed') return (v: unknown) => v;
      if (key === 'listen' || key === 'subscribe') return async () => ({ unlisten: async () => undefined });
      if (key === 'options') return { parsers: {}, serializers: {} };
      return (...args: unknown[]) => record(`sql.${String(key)}`, args).query;
    },
  });
  return { sql, queries };
}

export interface BootTrace {
  connections: number;
  servers: number;
  listens: number;
  readonly queries: SqlCall[];
}
let lastTrace: BootTrace | null = null;

export function lastBootTrace(): BootTrace | null {
  return lastTrace;
}

export async function bootIdentity(
  env: Record<string, string | undefined> = {},
  answer: SqlAnswer = () => undefined,
): Promise<IdentityBoot> {
  vi.resetModules();
  stubIdentityEnv(env);
  const { sql, queries } = recordingSql(answer);
  const listened: FastifyInstance[] = [];
  const trace: BootTrace = { connections: 0, servers: 0, listens: 0, queries };
  lastTrace = trace;
  vi.doMock('postgres', () => ({
    default: () => {
      trace.connections += 1;
      return sql;
    },
  }));
  vi.doMock('@intafaced/events', async (original) => {
    const real = await original<Record<string, unknown>>();
    class JetStreamEventBus {
      static async connect() {
        return new JetStreamEventBus();
      }
      async publish() {}
      async subscribe() {
        return { unsubscribe: async () => undefined };
      }
      async close() {}
    }
    return { ...real, JetStreamEventBus };
  });
  vi.doMock('fastify', async (original) => {
    const real = await original<{ default: (...args: unknown[]) => FastifyInstance }>();
    const factory = (...args: unknown[]) => {
      const app = real.default(...args);
      trace.servers += 1;
      return Object.assign(app, {
        listen: async () => {
          trace.listens += 1;
          await app.ready();
          listened.push(app);
          return '';
        },
      });
    };
    return { ...real, default: factory };
  });
  const emitter: NodeJS.EventEmitter = process;
  const before = new Map(PROCESS_EVENTS.map((event) => [event, new Set(emitter.listeners(event))]));
  try {
    const mod = await import('./index.js');
    const app = listened[0];
    if (!app) throw new Error('index.ts finished without listening');
    return { appRouter: mod.appRouter, app, queries };
  } finally {
    for (const [event, had] of before) {
      for (const listener of emitter.listeners(event))
        if (!had.has(listener) && isListener(listener)) emitter.removeListener(event, listener);
    }
    vi.doUnmock('postgres');
    vi.doUnmock('@intafaced/events');
    vi.doUnmock('fastify');
  }
}

export async function loadIdentityEnv(env: Record<string, string | undefined> = {}): Promise<(typeof import('./env.js'))['env']> {
  vi.resetModules();
  stubIdentityEnv(env);
  return (await import('./env.js')).env;
}

export async function principalWith(
  scopes: readonly string[],
  opts: { userId?: string; mfa?: boolean; apiKeyId?: string } = {},
): Promise<Principal> {
  const config = { secret: BOOT_JWT_SECRET, issuer: 'intafaced', audience: 'intafaced.api', accessTtlSeconds: 900 };
  const { token } = await issueAccessToken(
    {
      userId: opts.userId ?? '11111111-1111-4111-8111-111111111111',
      sessionId: '44444444-4444-4444-8444-444444444444',
      scopes: [...scopes],
      tier: 'full',
      mfa: opts.mfa ?? true,
      ...(opts.apiKeyId ? { apiKeyId: opts.apiKeyId } : {}),
    },
    config,
  );
  return verifyAccessToken(token, config);
}

export async function contextWith(
  scopes: readonly string[],
  opts: { userId?: string; mfa?: boolean; service?: string } = {},
): Promise<Context> {
  return {
    principal: scopes.length ? await principalWith(scopes, opts) : null,
    service: opts.service ?? null,
    region: 'DE',
    requestId: 'req-boot',
  };
}
