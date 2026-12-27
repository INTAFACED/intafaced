/**
 * Where this browser keeps its account, and which of its tabs acts on it. One tab at a time does: the one somebody looks at or presses in. The others show
 * what it wrote. Otherwise two tabs would fill the same stop, and one would write over the order of the other.
 */

export interface Places {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
export interface Kept {
  read(): string | null;
  /** Throws in a tab that doesn't act on the account, and nothing is written. */
  write(text: string): void;
  /** Lays what stands here beside it, before something new is written in its place. */
  aside(): void;
  /** Whether this tab acts on it. */
  acts(): boolean;
  /** From here on this tab does. */
  take(): Promise<void>;
  /** The browser says that some tab wrote. */
  look(): void;
  stop(): void;
}

type Locks = Pick<LockManager, 'request'>;

/** `changed`: another tab wrote it, so what this one holds is from before. */
export function keptIn(
  places: Places,
  { key, locks, changed }: { readonly key: string; readonly locks: Locks | null | undefined; readonly changed: () => void },
): Kept {
  let last = places.getItem(key);
  let acts = !locks;
  let stopped = false;
  let release: (() => void) | null = null;
  let waits: AbortController | null = null;
  let taking: Promise<void> | null = null;

  const look = () => {
    const now = places.getItem(key);
    if (now === last) return;
    last = now;
    changed();
  };
  /** Held until another tab takes it, or this one goes. */
  const hold = (got?: () => void) => () => {
    if (stopped) return Promise.resolve();
    waits?.abort();
    waits = null;
    acts = true;
    look();
    got?.();
    return new Promise<void>((done) => void (release = done));
  };
  const lost = () => {
    acts = false;
    release = null;
    if (stopped || waits || !locks) return;
    // The tab that acts may be closed: then the next in line goes on with the stops.
    waits = new AbortController();
    locks.request(key, { signal: waits.signal }, hold()).catch(() => undefined);
  };

  return {
    read: () => last,
    write(text) {
      if (!acts || places.getItem(key) !== last) throw new Error('another tab acts on this account now');
      places.setItem(key, text);
      last = text;
    },
    aside() {
      if (last === null) return;
      try {
        places.setItem(`${key}.unread`, last);
      } catch {
        // There is no room for a second one.
      }
    },
    acts: () => acts,
    take() {
      if (acts || !locks || stopped) return Promise.resolve();
      return (taking ??= new Promise<void>((got) => {
        locks
          .request(key, { steal: true }, hold(got))
          .catch(() => undefined)
          .then(() => {
            got();
            lost();
          });
      }).finally(() => (taking = null)));
    },
    look,
    stop() {
      stopped = true;
      acts = false;
      waits?.abort();
      release?.();
    },
  };
}
