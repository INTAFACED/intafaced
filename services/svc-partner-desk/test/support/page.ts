import { lastOrder, type LastOrder } from '../../page/last-order.js';
import type { Person } from './client.js';

/** What all tabs of one browser share: what they keep, and that only one of them places at a time. */
export interface Browser {
  readonly kept: Map<string, LastOrder>;
  busy: boolean;
}
export const browser = (): Browser => ({ kept: new Map(), busy: false });

let keys = 0;
/** One tab of the page with its memory of the last order, against the real service. The answers to requests that match `lose` never arrive. */
export function pageOf(member: Person, shared: Browser = browser()) {
  const lose: RegExp[] = [];
  const page = lastOrder({
    entries: {
      all: () => [...shared.kept.values()],
      set: (key, entry) => shared.kept.set(key, entry),
      remove: (key) => shared.kept.delete(key),
    },
    alone: async (run) => {
      if (shared.busy) throw new Error('Another tab is placing an order just now.');
      shared.busy = true;
      try {
        return await run();
      } finally {
        shared.busy = false;
      }
    },
    api: async (method, path, body, headers) => {
      const lost = lose[0]?.test(path) ?? false;
      if (lost) lose.shift();
      const answer = await (method === 'GET' ? member.get(path) : member.post(path, body, headers)).catch((e: unknown) => {
        if (!lost) throw e;
      });
      if (lost) throw new TypeError('Failed to fetch');
      return answer;
    },
    newKey: () => `page-${(keys += 1)}`,
    sign: (prepared) => member.sign(prepared),
  });
  return { page, lose, kept: () => [...shared.kept.values()][0] ?? null };
}
