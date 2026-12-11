import { vi } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { partial } from '@intafaced/service-kit/testing';
import { tradeEnvSchema } from '../env.js';
import { createTradeRouter } from '../router.js';
import type { TradeService } from '../spot/trade-service.js';

const REQUIRED_TRADE_ENV = {
  DATABASE_URL: 'postgres://svc_trade@127.0.0.1:5432/intafaced_trade_test',
  DATABASE_POOL_MAX: '2',
  EDGE_PRINCIPAL_SECRET: 'test-only-edge-principal-secret-0123456789',
  INTERNAL_SERVICE_SECRET: 'test-only-internal-service-secret-0123456789',
} as const;

export function tradeEnvOf(over: Record<string, string> = {}) {
  return tradeEnvSchema.parse({ ...REQUIRED_TRADE_ENV, ...over });
}

export interface BootedTrade {
  url: string;
  bus: MemoryEventBus;
  queries: string[];
  calls: Record<string, unknown[][]>;
  results: Record<string, unknown[]>;
  errorLogs: unknown[][];
  request(path: string, init?: RequestInit): Promise<Response>;
  close(): Promise<void>;
}

export interface BootRecord {
  poolsOpened: number;
  queries: string[];
  calls: Record<string, unknown[][]>;
  results: Record<string, unknown[]>;
}

export interface BootOptions {
  spy?: Readonly<Record<string, readonly string[]>>;
  record?: BootRecord;
  onQuery?: (text: string) => unknown[] | undefined;
}

export function tradeRouterPaths(): string[] {
  return Object.keys(createTradeRouter(partial<TradeService>({}))._def.procedures).sort();
}

function fakeSql(queries: string[], onQuery?: (text: string) => unknown[] | undefined) {
  const answer = (text: string) => {
    queries.push(text);
    let done: Promise<unknown[]>;
    try {
      const overridden = onQuery?.(text);
      const rows = overridden !== undefined ? overridden : Object.assign([] as unknown[], { count: 0 });
      done = Promise.resolve(rows);
    } catch (err) {
      done = Promise.reject(err);
    }
    return Object.assign(done, {
      values: () => Promise.resolve([]),
      raw: () => Promise.resolve([]),
      execute: () => done,
      cursor: async function* () {},
      forEach: async () => done,
      describe: async () => ({}),
    });
  };
  const sql = ((first: unknown, ...rest: unknown[]) => {
    if (Array.isArray(first) && 'raw' in first) return answer((first as string[]).join('?'));
    return { first, rest };
  }) as Record<string, unknown> & ((...a: unknown[]) => unknown);
  Object.assign(sql, {
    unsafe: (text: string) => answer(text),
    begin: async (...args: unknown[]) => (args.at(-1) as (tx: unknown) => unknown)(sql),
    savepoint: async (fn: (tx: unknown) => unknown) => fn(sql),
    reserve: async () => Object.assign(sql, { release: () => undefined }),
    end: async () => undefined,
    listen: async () => ({ unlisten: async () => undefined }),
    notify: async () => undefined,
    json: (v: unknown) => v,
    array: (v: unknown) => v,
    typed: (v: unknown) => v,
    options: { parsers: {}, serializers: {} },
  });
  return sql;
}

const isClass = (fn: unknown): fn is new (...args: unknown[]) => object =>
  typeof fn === 'function' && /^class\b/.test(Function.prototype.toString.call(fn));

export async function bootTrade(env: Record<string, string | undefined> = {}, options: BootOptions = {}): Promise<BootedTrade> {
  const record = options.record ?? { poolsOpened: 0, queries: [], calls: {}, results: {} };
  const bus = new MemoryEventBus('svc-trade');
  const saved = { ...process.env };
  const boot = { HTTP_HOST: '127.0.0.1', HTTP_PORT: '0', OTEL_ENABLED: 'false', LOG_LEVEL: 'fatal', ...env };
  for (const [key, value] of Object.entries(boot)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  const mocked: string[] = [];
  const mock = (path: string, factory: Parameters<typeof vi.doMock>[1]) => {
    vi.doMock(path, factory);
    mocked.push(path);
  };
  let listening: { url: string; close(): Promise<void> } | undefined;
  const errorLogs: unknown[][] = [];
  vi.resetModules();
  mock('postgres', () => ({
    default: () => {
      record.poolsOpened += 1;
      return fakeSql(record.queries, options.onQuery);
    },
  }));
  mock('@intafaced/events', async (importOriginal) => {
    const original = await importOriginal<typeof import('@intafaced/events')>();
    return { ...original, JetStreamEventBus: { connect: async () => bus } };
  });
  mock('fastify', async (importOriginal) => {
    const original = await importOriginal<{
      default: (...a: unknown[]) => {
        listen(o: unknown): Promise<string>;
        close(): Promise<void>;
        addHook(name: string, fn: (req: { log?: { error?: (...a: unknown[]) => unknown } }) => Promise<void>): void;
      };
    }>();
    return {
      ...original,
      default: (...args: unknown[]) => {
        const app = original.default(...args);
        app.addHook('onRequest', async (req) => {
          if (req.log && typeof req.log.error === 'function') {
            const origError = req.log.error.bind(req.log);
            req.log.error = (...logArgs: unknown[]) => {
              errorLogs.push(logArgs);
              return origError(...logArgs);
            };
          }
        });
        const listen = app.listen.bind(app);
        app.listen = async (opts: unknown) => {
          const url = await listen(opts);
          listening = { url, close: () => app.close() };
          return url;
        };
        return app;
      },
    };
  });
  for (const [from, names] of Object.entries(options.spy ?? {})) {
    const path = new URL(from.replace(/\.js$/, '.ts'), new URL('../', import.meta.url)).pathname;
    mock(path, async (importOriginal) => {
      const original = await importOriginal<Record<string, unknown>>();
      const out: Record<string, unknown> = { ...original };
      for (const name of names) {
        const real = original[name];
        if (typeof real !== 'function') throw new Error(`${from} exports no function ${name}`);
        const list = (record.calls[name] ??= []);
        const answers = (record.results[name] ??= []);
        out[name] = isClass(real)
          ? class extends real {
              constructor(...args: unknown[]) {
                super(...args);
                list.push(args);
                answers.push(this);
              }
            }
          : (...args: unknown[]) => {
              list.push(args);
              const answer = (real as (...a: unknown[]) => unknown)(...args);
              answers.push(answer);
              return answer;
            };
      }
      return out;
    });
  }
  const unmock = () => {
    for (const path of mocked) vi.doUnmock(path);
    vi.resetModules();
  };
  try {
    await import('../index.js');
  } catch (err) {
    unmock();
    throw err;
  } finally {
    process.env = saved;
  }
  if (!listening) {
    unmock();
    throw new Error('svc-trade entry loaded but never listened');
  }
  const { url, close } = listening;
  return {
    url,
    bus,
    queries: record.queries,
    calls: record.calls,
    results: record.results,
    errorLogs,
    request: (path, init) => fetch(new URL(path, url), { signal: AbortSignal.timeout(10_000), ...init }),
    close: async () => {
      await close();
      unmock();
    },
  };
}
