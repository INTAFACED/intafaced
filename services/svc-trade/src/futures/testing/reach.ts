/**
 * Test-only: what svc-trade's parts reach, asked of the running code. Not imported by production modules.
 *
 * A futures mill (the margin-mode switch, the pre-trade credit check, the position-mode check) must run where it is
 * wired and nowhere else. These helpers let a test ask that of the code instead of its text:
 *
 * - `watchModules` replaces every function a module exports with a recorder that still runs the real one, so a test
 *   sees which of them another module called (and whether the module was loaded at all);
 * - `envReads` records every `process.env` key read while a function runs;
 * - `driveTradeRouter` calls every procedure the tRPC router mounts, signed in with every scope, over recording
 *   services, and returns what each answered or refused;
 * - `bootLive` boots the real entry (`index.ts`) and hands back the trade and position services it built, with the
 *   ledger client it made recording every call.
 */
import { vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { bootTrade, type BootedTrade } from '../../__tests__/entry.js';
import { parseAmount } from '@intafaced/ledger-client';
import type { PlaceOrderInput, TradeService } from '../../spot/trade-service.js';
import type { OpenPositionInput, PositionService } from '../position-service.js';

/** The file a module path names, from `src/futures/` (`./margin-mode.js`) or `src/` (`../router.js`). */
function futuresModulePath(path: string): string {
  return new URL(path.replace(/\.js$/, '.ts'), new URL('../', import.meta.url)).pathname;
}

const isClass = (fn: unknown): boolean => typeof fn === 'function' && /^class\b/.test(Function.prototype.toString.call(fn));

export interface ModuleWatch {
  /** Each watched module, as named, once it was loaded. */
  loaded: string[];
  /** `<module>#<export>` for each call another module made to a watched export. */
  called: string[];
  /** The arguments of each of those calls, by `<module>#<export>`. */
  args: Record<string, unknown[][]>;
  /** Stop watching (and drop every fresh module, so the next import is the real one). */
  release(): void;
}

/**
 * Replace every function export of each module (paths from `src/futures/`) with a recorder that runs the real one.
 * Takes effect on the next fresh import: call `vi.resetModules()` (done here) and import what is under test after.
 */
export function watchModules(paths: readonly string[]): ModuleWatch {
  const watch: ModuleWatch = {
    loaded: [],
    called: [],
    args: {},
    release: () => {
      for (const path of paths) vi.doUnmock(futuresModulePath(path));
      vi.resetModules();
    },
  };
  vi.resetModules();
  for (const path of paths) {
    vi.doMock(futuresModulePath(path), async (importOriginal) => {
      watch.loaded.push(path);
      const real = await importOriginal<Record<string, unknown>>();
      const out: Record<string, unknown> = { ...real };
      for (const [name, value] of Object.entries(real)) {
        if (typeof value !== 'function' || isClass(value)) continue;
        out[name] = (...args: unknown[]) => {
          watch.called.push(`${path}#${name}`);
          (watch.args[`${path}#${name}`] ??= []).push(args);
          return (value as (...a: unknown[]) => unknown)(...args);
        };
      }
      return out;
    });
  }
  return watch;
}

const SRC = new URL('../../', import.meta.url).pathname;

/** The svc-trade source file (from `src/`) that made the current call, skipping test support; `(outside)` if none. */
function callerFile(): string {
  for (const line of (new Error().stack ?? '').split('\n').slice(1)) {
    const at = line.match(/(\/[^\s():]+\.ts)/)?.[1];
    if (!at || !at.startsWith(SRC)) continue;
    const file = at.slice(SRC.length);
    if (file.startsWith('futures/testing/') || file.startsWith('__tests__/') || file.endsWith('.test.ts')) continue;
    return file;
  }
  return '(outside)';
}

export interface EnvReads<T> {
  answer: T;
  /** Every key read. */
  reads: Set<string>;
  /** For each key read, the svc-trade source files that read it (from `src/`), or `(outside)` (a package, the test). */
  readers: Map<string, Set<string>>;
}

/**
 * Run `fn` with every `process.env` read recorded, with the file that read it. A probe key is read through the
 * recorder first, so an empty list means none was read, not that the recorder saw nothing.
 */
export async function envReads<T>(fn: () => Promise<T> | T): Promise<EnvReads<T>> {
  const reads = new Set<string>();
  const readers = new Map<string, Set<string>>();
  const real = process.env;
  process.env = new Proxy(real, {
    get: (target, key) => {
      if (typeof key === 'string') {
        reads.add(key);
        let files = readers.get(key);
        if (!files) readers.set(key, (files = new Set()));
        files.add(callerFile());
      }
      return Reflect.get(target, key);
    },
  });
  try {
    void process.env.REACH_ENV_PROBE;
    if (!reads.has('REACH_ENV_PROBE')) throw new Error('the env recorder saw no read');
    reads.delete('REACH_ENV_PROBE');
    readers.delete('REACH_ENV_PROBE');
    return { answer: await fn(), reads, readers };
  } finally {
    process.env = real;
  }
}

/** The files that read any of `keys`, from `envReads`' readers. */
export function readersOf(readers: Map<string, Set<string>>, keys: readonly string[]): string[] {
  return [...new Set(keys.flatMap((k) => [...(readers.get(k) ?? [])]))].sort();
}

const ROUTER_SECRET = 'dev-only-futures-reach-router-edge-secret-0123456789';
const REACH_USER_ID = '11111111-1111-4111-8111-111111111111';
const REACH_MARKET_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

/** A principal with every scope the router checks, for calling the live services the entry built. */
export const REACH_PRINCIPAL = {
  sub: REACH_USER_ID,
  userId: REACH_USER_ID,
  sid: '22222222-2222-4222-8222-222222222222',
  scopes: ['trade:read', 'trade:write', 'admin:read', 'admin:write'],
  tier: 'basic',
  mfa: true,
  expiresAt: new Date(Date.now() + 3_600_000),
} as Principal;

/** A recording stand-in for a service the router is handed: each method answers undefined. */
function recordingService(calls: string[], name: string): never {
  return new Proxy(
    {},
    {
      get: (_t, key) => (typeof key === 'symbol' ? undefined : async () => void calls.push(`${name}.${String(key)}`)),
    },
  ) as never;
}

export interface RouterDrive {
  /** Every mounted procedure path. */
  paths: string[];
  /** `<service>.<method>` for each call a procedure made to a service it was handed. */
  services: string[];
  /** Every refusal: its code, its cause's code and its message. */
  codes: string[];
  /** Every answer a procedure gave. */
  answers: unknown[];
}

/**
 * Fresh-import the router (after any `watchModules`), hand it a recording service in every slot, and call every
 * procedure it mounts with no input and with `{}`, signed in with every scope.
 */
export async function driveTradeRouter(): Promise<RouterDrive> {
  const { createTradeRouter } = await import('../../router.js');
  const services: string[] = [];
  const slots = Array.from({ length: 30 }, (_, i) => recordingService(services, `slot${i}`));
  const router = (createTradeRouter as (...a: unknown[]) => ReturnType<typeof createTradeRouter>)(...slots);
  const context = createEdgeContext({ secret: ROUTER_SECRET, serviceName: 'svc-trade' });
  const encoded = encodePrincipal(REACH_PRINCIPAL);
  const headers = {
    'x-intafaced-principal': encoded,
    'x-intafaced-principal-sig': signPrincipalHeader(encoded, ROUTER_SECRET, 'DE'),
    'x-intafaced-region': 'DE',
  };
  const caller: unknown = router.createCaller(context({ headers, id: 'req-futures-reach' }));
  const paths = Object.keys(router._def.procedures as Record<string, unknown>).sort();
  const codes: string[] = [];
  const answers: unknown[] = [];
  for (const path of paths) {
    const fn = path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], caller) as (i?: unknown) => Promise<unknown>;
    for (const input of [undefined, {}]) {
      try {
        answers.push(await fn(input));
      } catch (err) {
        const e = err as { code?: unknown; cause?: { code?: unknown }; message?: unknown };
        codes.push(String(e.cause?.code ?? ''), String(e.code ?? ''), String(e.message ?? ''));
      }
    }
  }
  return { paths, services, codes, answers };
}

/** The class names of an instance's prototype chain, the instance's own class first. */
export function classChain(instance: object): string[] {
  const out: string[] = [];
  for (let p = Object.getPrototypeOf(instance); p && p !== Object.prototype; p = Object.getPrototypeOf(p)) {
    out.push((p as { constructor: { name: string } }).constructor.name);
  }
  return out;
}

export interface LiveTrade {
  booted: BootedTrade;
  /** The trade service the entry built and its routes use. */
  trade: TradeService;
  /** The position service the entry built and its routes use. */
  positions: PositionService;
  /** `<method>` for each call made on the ledger client the entry built (none reaches a ledger). */
  ledgerCalls: string[];
  close(): Promise<void>;
}

/** The modules `bootLive` always records, by the module that defines them. */
const LIVE_SPY = {
  './spot/trade-service.js': ['TradeService'],
  './futures/position-service.js': ['PositionService'],
  './ledger-client.js': ['createLedgerClient'],
} as const;

/**
 * Boot the real entry with `env` and hand back what it built. Each method of the ledger client it made is replaced by
 * a recorder that refuses, so a test sees any post a refused path would have made, and none reaches a ledger.
 */
export async function bootLive(
  env: Record<string, string | undefined> = {},
  spy: Readonly<Record<string, readonly string[]>> = {},
): Promise<LiveTrade> {
  const booted = await bootTrade(env, { spy: { ...LIVE_SPY, ...spy } });
  const [trade] = (booted.results.TradeService ?? []) as TradeService[];
  const [positions] = (booted.results.PositionService ?? []) as PositionService[];
  const [ledger] = (booted.results.createLedgerClient ?? []) as Array<Record<string, unknown>>;
  if (!trade || !positions || !ledger) {
    await booted.close();
    throw new Error('the entry built no trade service, position service or ledger client');
  }
  const ledgerCalls: string[] = [];
  for (const key of Object.keys(ledger)) {
    if (typeof ledger[key] !== 'function') continue;
    ledger[key] = async () => {
      ledgerCalls.push(key);
      throw new Error(`test: no ledger behind ${key}`);
    };
  }
  return { booted, trade, positions, ledgerCalls, close: () => booted.close() };
}

/**
 * A new futures open as the live service takes it (BTC perp, 1 contract, 10x, a named haircut), with `over` laid on:
 * a test may name fields the type does not (a mode, a side, a refused value) to see what the layers answer.
 */
export function liveOpenInput(over: Record<string, unknown> = {}): OpenPositionInput {
  const input: OpenPositionInput = {
    clientOpenId: 'reach-open',
    userId: REACH_USER_ID,
    symbol: 'BTC/USDT-PERP',
    side: 'long',
    size: parseAmount('1'),
    leverage: parseAmount('10'),
  };
  return Object.assign(input, { haircutBps: '1000' }, over);
}

/** A new spot limit order as the live service takes it, with `over` laid on (as `liveOpenInput`). */
export function livePlaceInput(over: Record<string, unknown> = {}): PlaceOrderInput {
  const input: PlaceOrderInput = {
    symbol: 'BTC/USDT',
    side: 'buy',
    type: 'limit',
    qty: parseAmount('1'),
    price: parseAmount('1'),
    clientOrderId: 'reach-place',
  };
  return Object.assign(input, over);
}

/** What a call answered: its refusal's code, or `admitted`. */
export async function codeOf(call: () => Promise<unknown>): Promise<string> {
  try {
    await call();
    return 'admitted';
  } catch (err) {
    return String((err as { code?: unknown }).code ?? (err as Error).message);
  }
}

/**
 * Fresh-import the futures jobs (after any `watchModules`), start them with every job on (liquidation and funding)
 * over a pool that answers no rows, and run each scheduled job once through the host's own interval callback.
 */
export async function runFuturesJobsOnce(): Promise<{ jobs: string[]; queries: string[]; errors: string[] }> {
  const { startFuturesJobs } = await import('../futures-jobs.js');
  const callbacks: Array<() => unknown> = [];
  const queries: string[] = [];
  const errors: string[] = [];
  const sql = Object.assign(
    (strings: TemplateStringsArray) => {
      queries.push(strings.join('?'));
      return Promise.resolve([]);
    },
    { unsafe: () => Promise.resolve([]) },
  );
  const handle = startFuturesJobs({
    sql: sql as never,
    ledger: {
      post: async () => Promise.reject(new Error('test: no ledger')),
      balance: async () => Promise.reject(new Error('test: no ledger')),
    } as never,
    matching: { depth: async () => ({ bids: [], asks: [], sequence: 0 }) } as never,
    bus: null,
    setIntervalFn: ((fn: () => unknown) => {
      callbacks.push(fn);
      return callbacks.length;
    }) as never,
    clearIntervalFn: (() => undefined) as never,
    onError: (name: string, err: unknown) => void errors.push(`${name}: ${String(err)}`),
    config: { enabled: true, liqIntervalMs: 1000, fundingIntervalMs: 1000, fundingMarketIds: [REACH_MARKET_ID], fundingMaxAbsRate: '0.01' },
  } as never);
  const jobs = handle.host.list();
  for (const fn of callbacks) await fn();
  await new Promise((resolve) => setTimeout(resolve, 100));
  handle.stop();
  return { jobs, queries, errors };
}

/**
 * Build the private REST door fresh with the published `setMarginMode` refuse arm replaced by `arm` (undefined: no
 * arm published). Answers the door, or the error its start-up threw.
 */
export async function privateRestWithMarginModeArm(arm: Record<string, unknown> | undefined): Promise<unknown> {
  const matrix = futuresModulePath('../ccxt-capability-matrix.js');
  vi.resetModules();
  vi.doMock(matrix, async (importOriginal) => {
    const real = await importOriginal<typeof import('../../ccxt-capability-matrix.js')>();
    return {
      ...real,
      refuseArmById: (id: string) => (id === 'setMarginMode' ? arm : real.refuseArmById(id)),
    };
  });
  try {
    const { privateRestDoor } = await import('./doors.js');
    return await privateRestDoor();
  } catch (err) {
    return err;
  } finally {
    vi.doUnmock(matrix);
    vi.resetModules();
  }
}
