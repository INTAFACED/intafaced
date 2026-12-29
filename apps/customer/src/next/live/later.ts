/** A part of the engine that no page needs to stand. It comes in a file of its own, and everybody who asks for it shares that one. */
import type { Live } from '../plug';
import { lazyLive } from './store';

export interface Later<T> {
  /** Null until its file is here. Asking fetches nothing. */
  here(): T | null;
  /** Fetches it. One that didn't come is asked for again by the next one who wants it. */
  get(): Promise<T>;
  /** One of its answers. Whoever watches it fetches the file; until then it is loading. Once the file is here it answers at once. */
  live<U>(pick: (part: T) => Live<U>): Live<U>;
}

export function later<T>(load: () => Promise<T>): Later<T> {
  let part: { readonly is: T } | null = null;
  let coming: Promise<T> | null = null;
  const get = (): Promise<T> => {
    if (part) return Promise.resolve(part.is);
    coming ??= load().then(
      (is) => {
        part = { is };
        return is;
      },
      (error: unknown) => {
        coming = null;
        throw error;
      },
    );
    return coming;
  };
  return {
    here: () => part?.is ?? null,
    get,
    live<U>(pick: (part: T) => Live<U>): Live<U> {
      let real: Live<U> | null = null;
      const now = (): Live<U> | null => (real ??= part && pick(part.is));
      const until = lazyLive<U>(async () => {
        await get();
        return now()!;
      });
      return {
        read: () => (now() ?? until).read(),
        watch: (onChange) => (now() ?? until).watch(onChange),
      };
    },
  };
}
