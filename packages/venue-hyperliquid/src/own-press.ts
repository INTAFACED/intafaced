import type { Json } from './core.js';
import { isObj } from './account-feed.js';

/**
 * What an order of ours did that traded nothing: one more waits at the exchange, or some no longer do. The exchange has confirmed it by then, so
 * the list of what waits is known without reading all of it again, which weighs 20, after every stop that is set and every order that is taken
 * back. Trades and funding are what they were.
 */
export type QuietPress = { readonly added: Json } | { readonly gone: readonly string[] };

/** The answer to `orderStatus` as a row of the list, if that order waits whole and alone. Null: the list has to be read. */
export function waitingRow(answer: Json | undefined): Json | null {
  if (!isObj(answer) || answer.status !== 'order' || !isObj(answer.order)) return null;
  const { order, status } = answer.order;
  if (status !== 'open' || !isObj(order)) return null;
  // One that traded in part moved a position too, and a stop that is signed with its entry stands in the list in a way of its own.
  const isWhole = typeof order.sz === 'string' && order.sz === order.origSz;
  return isWhole && isAlone(order) && typeof order.oid === 'number' && typeof order.coin === 'string' ? order : null;
}

/** The list of what waits after that press, newest first as the exchange has it. Null: it can't be told from here. */
export function afterQuietPress(rows: Json, press: QuietPress): Json | null {
  if (!Array.isArray(rows)) return null;
  if ('added' in press) {
    const { added } = press;
    return isObj(added) && !rows.some((row) => isObj(row) && row.oid === added.oid) ? [added, ...rows] : null;
  }
  const isGone = (row: Json) => isObj(row) && press.gone.some((name) => row.cloid === name || String(row.oid) === name);
  const gone = rows.filter(isGone);
  return gone.length === press.gone.length && gone.every(isAlone) ? rows.filter((row) => !isGone(row)) : null;
}

/** A stop or a take profit that only closes reserves no money while it waits, so setting one or taking it back changes none. Any other order may. */
export function sparesMoneyOf(lists: readonly Json[], press: QuietPress): boolean {
  const touched =
    'added' in press
      ? [press.added]
      : lists.flatMap((rows) => (Array.isArray(rows) ? rows.filter((row) => holdsAny([row], press.gone)) : []));
  return touched.length > 0 && touched.every((row) => isObj(row) && row.isTrigger === true && row.reduceOnly === true);
}

export const holdsAny = (rows: Json, names: readonly string[]): boolean =>
  Array.isArray(rows) && rows.some((row) => isObj(row) && names.some((name) => row.cloid === name || String(row.oid) === name));

const isAlone = (row: Json): boolean =>
  isObj(row) && (row.children === undefined || (Array.isArray(row.children) && row.children.length === 0)) && row.isPositionTpsl !== true;
