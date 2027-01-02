import { isObj } from './account-feed.js';
import type { Json } from './core.js';
import { waitingRow } from './own-press.js';

/**
 * The list of somebody's waiting orders weighs 20 to read, and each order by itself 2. So once the list was read whole, a page gets it again by
 * asking for each order in it and for each that we sent since. Every order it shows was then read just now, one that was taken back on the
 * exchange's own page too. What was placed there is found when the list is read whole, every few minutes, and after a trade that no order of
 * ours explains.
 */

/** With more to ask for, the whole list costs hardly more. */
const MOST_ASKED = 6;
/** An order of ours that the exchange doesn't know so long after it went out was refused. */
const UNKNOWN_MS = 30_000;
/** How an order ends. Any other word (a stop that just fired) and the list is read whole. */
const ENDED = /^(filled|rejected|scheduledCancel|.*[cC]anceled|.*Rejected)$/;
const MOST_LISTS = 2_000;

interface List {
  rows: readonly Json[];
  readonly wholeMs: number;
  /** What we sent since, by our own name for it. */
  readonly sent: Map<string, number>;
}
type Row = { readonly [key: string]: Json };

export class WaitingOrders {
  private readonly lists = new Map<string, { readonly user: string; readonly list: List }>();

  /** The list as the exchange gave it. */
  whole(at: { readonly key: string; readonly user: string; readonly askedMs: number }, text: string): void {
    const { key, user, askedMs } = at;
    const rows: Json = JSON.parse(text);
    const before = this.lists.get(key)?.list;
    if (before !== undefined && before.wholeMs > askedMs) return;
    this.lists.delete(key);
    if (!Array.isArray(rows) || rows.length > MOST_ASKED) return;
    // The server that answered can be a little behind, so what went out last is still asked for.
    const sent = new Map([...(before?.sent ?? [])].filter(([, sentMs]) => askedMs - sentMs < UNKNOWN_MS));
    const [oldest] = this.lists.keys();
    if (oldest !== undefined && this.lists.size >= MOST_LISTS) this.lists.delete(oldest);
    this.lists.set(key, { user, list: { rows, wholeMs: askedMs, sent } });
  }

  /** An action of ours went out. Where it doesn't name its orders, nothing is known any more. */
  sent(user: string, action: unknown, atMs: number): void {
    const names = namesIn(action);
    for (const [key, one] of this.lists)
      if (one.user === user) {
        if (names === null) this.lists.delete(key);
        else for (const name of names) one.list.sent.set(name, atMs);
      }
  }

  forget(user: string): void {
    for (const [key, one] of this.lists) if (one.user === user) this.lists.delete(key);
  }

  /** When the list was last read whole, or null where it has to be now. */
  wholeMs(key: string): number | null {
    const list = this.lists.get(key)?.list;
    return list !== undefined && list.rows.length + list.sent.size <= MOST_ASKED ? list.wholeMs : null;
  }

  /** The list now, or null where it has to be read whole. `isHere`: whether a market belongs to this list. */
  async again(
    key: string,
    {
      room,
      ask,
      isHere,
      now,
    }: {
      /** Room for all of them at once: one that is refused alone would leave the others asked for nothing. */
      readonly room: (orders: readonly (string | number)[]) => Promise<void>;
      readonly ask: (order: string | number) => Promise<Json>;
      readonly isHere: (coin: string) => boolean;
      readonly now: () => number;
    },
  ): Promise<string | null> {
    const list = this.lists.get(key)?.list;
    if (list === undefined) return null;
    const before = list.rows;
    const sent = [...list.sent];
    await room([...before.flatMap((row) => (isObj(row) && typeof row.oid === 'number' ? [row.oid] : [])), ...sent.map(([name]) => name)]);
    const [kept, added] = await Promise.all([
      Promise.all(before.map(async (row) => (isObj(row) && typeof row.oid === 'number' ? stillWaits(row, await ask(row.oid)) : null))),
      Promise.all(sent.map(async ([name, sentMs]) => ({ name, sentMs, answer: await ask(name) }))),
    ]);
    const rows: Json[] = [];
    for (const row of kept) {
      if (row === null) return null;
      if (row !== 'gone') rows.push(row);
    }
    const ended: string[] = [];
    const isUnknown = ({ sentMs, answer }: (typeof added)[number]) =>
      isObj(answer) && answer.status === 'unknownOid' && now() - sentMs < UNKNOWN_MS;
    // The stop is there and its entry isn't yet: whether that stop protects anything only the list says.
    if (added.some(isUnknown) && !added.every(isUnknown)) return null;
    for (const one of added) {
      const { name, answer } = one;
      if (!isObj(answer)) return null;
      if (isUnknown(one)) continue;
      if (answer.status === 'unknownOid') ended.push(name);
      else if (isObj(answer.order) && typeof answer.order.status === 'string' && ENDED.test(answer.order.status)) ended.push(name);
      else {
        const row = waitingRow(answer);
        if (!isObj(row)) return null;
        const { oid, coin } = row;
        if (typeof coin === 'string' && isHere(coin) && !rows.some((one) => isObj(one) && one.oid === oid)) rows.unshift(row);
        ended.push(name);
      }
    }
    // Somebody else was faster, or something went out meanwhile.
    if (this.lists.get(key)?.list === list && list.rows === before) {
      list.rows = rows;
      for (const name of ended) list.sent.delete(name);
    }
    return JSON.stringify(rows);
  }
}

/** The row as it is now, `gone`, or null where that can't be told from this answer. */
function stillWaits(row: Row, answer: Json): Row | 'gone' | null {
  if (!isObj(answer) || !isObj(answer.order)) return null;
  const { order, status } = answer.order;
  if (typeof status !== 'string' || !isObj(order) || order.oid !== row.oid) return null;
  if (status !== 'open') return ENDED.test(status) ? 'gone' : null;
  // What is left of it, and where a trailing stop stands by now. Only the list says which exits wait for it.
  return { ...row, ...order, ...(row.children === undefined ? {} : { children: row.children }) };
}

/** Our names of the orders an action places. Null: one has none. */
function namesIn(action: unknown): readonly string[] | null {
  if (!isObj(action)) return null;
  const replaced = Array.isArray(action.modifies) ? action.modifies.map((one) => (isObj(one) ? (one.order ?? null) : null)) : [];
  const placed = [
    ...(Array.isArray(action.orders) ? action.orders : []),
    ...replaced,
    ...(action.order === undefined ? [] : [action.order]),
  ];
  const names = placed.map((one) => (isObj(one) && typeof one.c === 'string' ? one.c.toLowerCase() : null));
  return names.every((name) => name !== null) ? names : null;
}
