import { sleep } from '@intafaced/contracts/sleep';

export interface Patience {
  /** Only ends a test that hangs. How long something takes says nothing: that is the computer. */
  readonly seconds?: number;
  readonly everyMs?: number;
  /** What to say besides, when it never came: the log of a server, for example. */
  readonly told?: () => string;
}

type Good<T, Is extends T> = ((value: T) => value is Is) | ((value: T) => boolean);

/** Asks until the answer is good, and gives that one. An error of `read` ends it. `how`: what is good, and whatever else has to be said. */
export async function until<T, Is extends T = T>(
  what: string,
  read: () => T | Promise<T>,
  how: Good<T, Is> | (Patience & { readonly good: Good<T, Is> }),
): Promise<Is> {
  const { good, seconds = 240, everyMs = 50, told }: Patience & { good: Good<T, Is> } = typeof how === 'function' ? { good: how } : how;
  const isGood = (value: T): value is Is => good(value);
  for (const end = Date.now() + seconds * 1_000; ; await sleep(everyMs)) {
    const value = await read();
    if (isGood(value)) return value;
    if (Date.now() > end) {
      const last = JSON.stringify(value, (_, item) => (typeof item === 'bigint' ? String(item) : item));
      throw new Error(`${what} did not happen in ${seconds} s; last seen: ${last?.slice(0, 1_500)}\n${told?.() ?? ''}`);
    }
  }
}

/** Reads again and again for this long, and once more at the end: for what must stay as it is, and for a load that goes on. */
export async function throughout<T>(ms: number, read: () => T | Promise<T>, everyMs = 100): Promise<T[]> {
  const seen: T[] = [];
  for (const end = Date.now() + ms; Date.now() < end; await sleep(everyMs)) seen.push(await read());
  seen.push(await read());
  return seen;
}
