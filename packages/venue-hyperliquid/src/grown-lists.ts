import type { Json } from './core.js';

/**
 * A list of what somebody did only grows at its end: what was traded stays traded. So once it was read whole, only its end is asked for again and
 * added. Hyperliquid weighs such a list by its length, 20 and up to 100 more, each time; its end weighs 20. A page that is as long as the exchange
 * answers at once never changes any more and is not asked for again at all.
 */

/** External: the clocks of the exchange and of this server differ by seconds, and a server of the exchange that is behind is behind by seconds. */
const OVERLAP_MS = 5 * 60_000;
const MOST_LISTS = 600;

interface Grown {
  readonly rows: readonly Json[];
  readonly text: string;
  readonly askedMs: number;
}
export interface GrowingList {
  readonly key: string;
  readonly startTime: number;
  /** So many rows the exchange answers at most, the oldest first. */
  readonly page: number;
  readonly timeOf: (row: Json) => number;
  /** Asks the exchange for everything from this moment on. `isEnd`: only for what was added. */
  readonly read: (startTime: number, isEnd: boolean) => Promise<string>;
}

export class GrownLists {
  private readonly lists = new Map<string, Grown>();

  /** The page that can't change any more, or undefined where there is none yet. */
  finished(key: string, page: number): string | undefined {
    const known = this.lists.get(key);
    return known !== undefined && known.rows.length >= page ? known.text : undefined;
  }

  async read(list: GrowingList, now: () => number): Promise<string> {
    const { key, startTime, page, timeOf, read } = list;
    const known = this.lists.get(key);
    const askedMs = now();
    const fromMs = known === undefined ? startTime : known.askedMs - OVERLAP_MS;
    if (known !== undefined && fromMs > startTime) {
      const end = rowsOf(await read(fromMs, true));
      // An end as long as a page may lack its newest rows: then the whole list is asked for, as if nothing was known.
      if (end !== null && end.length < page) {
        const rows = [...known.rows.filter((row) => timeOf(row) < fromMs), ...end].slice(0, page);
        return this.keep(key, { rows, text: JSON.stringify(rows), askedMs });
      }
    }
    const text = await read(startTime, false);
    const rows = rowsOf(text);
    return rows === null ? text : this.keep(key, { rows, text, askedMs });
  }

  private keep(key: string, grown: Grown): string {
    const known = this.lists.get(key);
    // Two that were asked for at once: the later question knows more.
    if (known === undefined || known.askedMs <= grown.askedMs) {
      this.lists.delete(key);
      const [oldest] = this.lists.keys();
      if (oldest !== undefined && this.lists.size >= MOST_LISTS) this.lists.delete(oldest);
      this.lists.set(key, grown);
    }
    return grown.text;
  }
}

function rowsOf(text: string): readonly Json[] | null {
  const said: Json = JSON.parse(text);
  return Array.isArray(said) ? said : null;
}
