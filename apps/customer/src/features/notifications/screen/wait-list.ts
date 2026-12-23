import { z } from 'zod';

/**
 * Tries to send an order that waited. Our service gives the order to one try, and what it says about that can get lost on either side of
 * it. So each try is kept in the browser from before it is asked for until our service has the same: it outlives a reload, and every tab
 * reads the same.
 */
const trySchema = z.object({
  /** The order that waited. */
  id: z.string(),
  /** The name our service knows this try by. */
  by: z.string(),
  at: z.number(),
  /** `unsent`: nothing of it went out, and nothing will. `out`: it left. `lost`: it left, and no answer came. */
  is: z.enum(['unsent', 'out', 'lost']),
  /** Our service has heard that it sent nothing. A slow message of this try can still reach it after that. */
  told: z.boolean(),
  /** What the exchange shows of it if it arrived, in the words of whoever sent it. */
  proof: z.unknown(),
});
export type WaitTry = z.infer<typeof trySchema>;

const DAY_MS = 24 * 60 * 60_000;
/** A question nobody answered stays for a day, and what left is over for sure after three. */
const KEPT_MS = { unsent: DAY_MS, out: 4 * DAY_MS, lost: 4 * DAY_MS } as const;

/** What this browser won't keep, this page does. */
const inPage = new Map<string, string>();
const watchers = new Set<() => void>();
const changed = () => {
  for (const one of watchers) one();
};
const box = {
  names(): string[] {
    const names = new Set(inPage.keys());
    try {
      for (let i = 0; i < localStorage.length; i += 1) names.add(localStorage.key(i) ?? '');
    } catch {}
    return [...names];
  },
  get(name: string): string | null {
    try {
      return inPage.get(name) ?? localStorage.getItem(name);
    } catch {
      return null;
    }
  },
  set(name: string, value: string) {
    try {
      localStorage.setItem(name, value);
      inPage.delete(name);
    } catch {
      inPage.set(name, value);
    }
  },
  drop(name: string) {
    inPage.delete(name);
    try {
      localStorage.removeItem(name);
    } catch {}
  },
};

export function waitTries(userId: string) {
  const mine = `if.wait.try.${userId}.`;
  const read = (name: string): WaitTry | null => {
    try {
      const one = trySchema.safeParse(JSON.parse(box.get(name) ?? 'null')).data ?? null;
      return one && Date.now() - one.at < KEPT_MS[one.is] ? one : null;
    } catch {
      return null;
    }
  };
  const list = (): WaitTry[] =>
    box
      .names()
      .filter((name) => name.startsWith(mine))
      .flatMap((name) => {
        const one = read(name);
        if (!one) box.drop(name);
        return one ?? [];
      })
      .sort((a, b) => a.at - b.at);
  return {
    list,
    of: (by: string): WaitTry | null => read(`${mine}${by}`),
    put: (one: WaitTry) => {
      box.set(`${mine}${one.by}`, JSON.stringify(one));
      changed();
    },
    drop: (by: string) => {
      box.drop(`${mine}${by}`);
      changed();
    },
    /** The same text while nothing changed. */
    asText: (): string => JSON.stringify(list()),
  };
}

export function watchWaitTries(onChange: () => void): () => void {
  watchers.add(onChange);
  window.addEventListener('storage', onChange);
  return () => {
    watchers.delete(onChange);
    window.removeEventListener('storage', onChange);
  };
}
