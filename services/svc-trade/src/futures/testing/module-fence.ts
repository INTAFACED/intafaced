import { vi } from 'vitest';

const SRC = new URL('../../', import.meta.url);

function srcFile(path: string): string {
  return new URL(path.replace(/\.js$/, '.ts'), SRC).pathname;
}

const specifier = (path: string) => (path.startsWith('@') ? path : srcFile(path));

export const LEDGER_CLIENT_ENTRIES = [
  '@intafaced/ledger-client',
  '@intafaced/ledger-client/money',
  '@intafaced/ledger-client/recipes',
  '@intafaced/ledger-client/testing',
  '@intafaced/ledger-client/testing/ledger-door',
  '@intafaced/ledger-client/testing/saga',
  '@intafaced/ledger-client/history-page',
  '@intafaced/ledger-client/post-recipe',
  '@intafaced/ledger-client/operator-reverse',
  '@intafaced/ledger-client/gate',
] as const;

export interface FenceAnswer {
  reached: string[];
  error: unknown;
  notInForce: string[];
}

export async function loadsRefusing(entry: string, refused: readonly string[], standIns: readonly string[] = []): Promise<FenceAnswer> {
  const reached: string[] = [];
  const mocked: string[] = [];
  vi.resetModules();
  for (const path of refused) {
    vi.doMock(specifier(path), () => {
      reached.push(path);
      throw new Error(`refused: ${entry} must not load ${path}`);
    });
    mocked.push(specifier(path));
  }
  for (const path of standIns) {
    vi.doMock(specifier(path), () => ({ standIn: path }));
    mocked.push(specifier(path));
  }
  let error: unknown = null;
  try {
    await import(/* @vite-ignore */ specifier(entry));
  } catch (err) {
    error = err;
  }
  const loadedReached = [...reached];
  const notInForce: string[] = [];
  for (const path of refused) {
    vi.resetModules();
    const loaded = await import(/* @vite-ignore */ specifier(path)).then(
      () => true,
      () => false,
    );
    if (loaded) notInForce.push(path);
  }
  for (const path of mocked) vi.doUnmock(path);
  vi.resetModules();
  return { reached: loadedReached, error, notInForce };
}

export interface EnvRead {
  key: string;
  file: string;
}

const FRAME = /\(?((?:file:\/\/)?\/[^():]+):\d+:\d+\)?\s*$/;

function readerOf(stack: string | undefined): string {
  const frame = (stack ?? '').split('\n')[2] ?? '';
  const path = FRAME.exec(frame)?.[1]?.replace(/^file:\/\//, '') ?? frame.trim();
  const src = SRC.pathname;
  return path.startsWith(src) ? path.slice(src.length) : path;
}

export async function envReadsDuring<T>(
  keys: readonly string[],
  run: () => Promise<T> | T,
  set: Record<string, string | undefined> = {},
): Promise<{ result: T; reads: EnvRead[]; writes: EnvRead[] }> {
  const saved = process.env;
  const copy: Record<string, string | undefined> = { ...saved };
  for (const [key, value] of Object.entries(set)) {
    if (value === undefined) delete copy[key];
    else copy[key] = value;
  }
  const reads: EnvRead[] = [];
  const writes: EnvRead[] = [];
  const watched = new Set(keys);
  process.env = new Proxy(copy, {
    get(target, key, receiver) {
      if (typeof key === 'string' && watched.has(key)) reads.push({ key, file: readerOf(new Error().stack) });
      return Reflect.get(target, key, receiver);
    },
    has(target, key) {
      if (typeof key === 'string' && watched.has(key)) reads.push({ key, file: readerOf(new Error().stack) });
      return Reflect.has(target, key);
    },
    set(target, key, value) {
      if (typeof key === 'string' && watched.has(key)) writes.push({ key, file: readerOf(new Error().stack) });
      return Reflect.set(target, key, value);
    },
    defineProperty(target, key, descriptor) {
      if (typeof key === 'string' && watched.has(key)) writes.push({ key, file: readerOf(new Error().stack) });
      return Reflect.defineProperty(target, key, descriptor);
    },
  }) as NodeJS.ProcessEnv;
  try {
    const result = await run();
    return { result, reads, writes };
  } finally {
    process.env = saved;
  }
}

export function recordingBase(answers: Record<string, (...args: unknown[]) => unknown>) {
  const touched: string[] = [];
  class Base {}
  Object.setPrototypeOf(
    Base.prototype,
    new Proxy(
      {},
      {
        get(_target, key) {
          if (typeof key !== 'string' || key === 'constructor') return undefined;
          touched.push(key);
          return answers[key];
        },
      },
    ),
  );
  return { Base, touched };
}
