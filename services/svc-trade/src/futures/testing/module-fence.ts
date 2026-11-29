/**
 * Test-only: two questions a test asks the running code instead of reading its source.
 *
 * `loadsRefusing`: does a module load, fresh, while each refused module throws as it is loaded? Each module the
 * entry is allowed to reach the refused one through is stood in by name, so the answer is about the entry's own
 * imports. The refusal is shown in force too: each refused module, imported itself under the same mocks, fails.
 *
 * `envReadsDuring`: which module read each watched env key while `run` ran? Every read of a watched key is attributed
 * to the file of the frame that read it, so a test can say "only the mill reads TRADE_MAX_ORDER".
 *
 * Imported by tests only.
 */
import { vi } from 'vitest';

const SRC = new URL('../../', import.meta.url);

/** A path under `services/svc-trade/src/` (as `index.ts` imports it, `.js` or `.ts`) as the absolute file path vitest mocks. */
export function srcFile(path: string): string {
  return new URL(path.replace(/\.js$/, '.ts'), SRC).pathname;
}

const specifier = (path: string) => (path.startsWith('@') ? path : srcFile(path));

/** `@intafaced/ledger-client` at its root and at every subpath its package exports: refuse all of them to refuse it. */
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
  /** Each refused module that was asked for while the entry loaded. */
  reached: string[];
  /** The entry's own load error, when it did not load. */
  error: unknown;
  /** Each refused module that loaded anyway when imported itself: the refusal was not in force for it. */
  notInForce: string[];
}

/**
 * Import `entry` fresh with every `refused` module throwing when loaded and every `standIns` module replaced by an
 * empty stand-in. `reached` names each refused module the entry's load asked for.
 */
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
  /** The reading file: a path under `src/` (`futures/pretrade-limits.ts`), or the absolute path of a file outside it. */
  file: string;
}

const FRAME = /\(?((?:file:\/\/)?\/[^():]+):\d+:\d+\)?\s*$/;

function readerOf(stack: string | undefined): string {
  // Line 0 is "Error", line 1 the proxy's own get; the next frame is the code that read the key.
  const frame = (stack ?? '').split('\n')[2] ?? '';
  const path = FRAME.exec(frame)?.[1]?.replace(/^file:\/\//, '') ?? frame.trim();
  const src = SRC.pathname;
  return path.startsWith(src) ? path.slice(src.length) : path;
}

/**
 * Run `run` with `process.env` watched: every read and every write of one of `keys` is recorded with the file that
 * made it. The env's values are unchanged; `set` lays values over it (a key set to `undefined` is removed) for the run
 * only.
 */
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

/**
 * A base class for a layer (`withX(Base)`) that records every member the layer asks it for, in order. A member named
 * in `answers` answers with it; any other member is recorded and is undefined, so a layer that reached for a close, a
 * flatten or a cancel shows in `touched`.
 */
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
