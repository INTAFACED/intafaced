import type { Book, BookLine } from '@intafaced/get-paid-contract';
import { Refusal } from '@intafaced/feature-kit';
import type { App } from './app.js';
import { sumOf, toAmount } from './money.js';
import { cameUnits, isSaid, type PaymentRow } from './rows.js';
import { iso } from './views.js';

/** A year and a day, and more lines than a busy shop has in a month. */
const LONGEST = 367n * 86_400n,
  MOST_LINES = 50_000;
const invalid = (why: string) => new Refusal('get_paid.input_invalid', why);

/**
 * What moved, and nothing that was only asked for: links, web orders and the till in one list, because all of them are the same payments. Each line is a
 * row of its own, so nothing can stand in it twice, and the sums are made from the same rows.
 */
export async function bookOf({ sql }: App, me: string, asked: Record<string, string>): Promise<Book> {
  const [from, to] = [asked.from ?? '', asked.to ?? ''].map((at) => (/^\d{1,11}$/.test(at) ? BigInt(at) : null));
  if (from == null || to == null || to <= from) throw invalid('Say from when to when.');
  if (to - from > LONGEST) throw invalid('One file holds a year at most.');
  const rows = await sql<(PaymentRow & { title: string; shop: string | null; number: string | null; name: string })[]>`
    SELECT p.*, o.title, o.shop, o.number, m.name
    FROM payments p JOIN offers o ON o.id = p.offer_id JOIN members m ON m.id = p.member_id
    WHERE p.owner = ${me} AND p.kind IN ('pay', 'back') AND p.seen_at >= ${from} AND p.seen_at < ${to}
      AND (p.outcome = 'paid' OR (p.outcome IS NULL AND p.seen = 'paid'))
    ORDER BY p.seen_at, p.seen_block NULLS FIRST, p.id LIMIT ${MOST_LINES + 1}`;
  // A file that misses a line would add up to a wrong sum, so then there is none.
  if (rows.length > MOST_LINES) throw invalid('That is too much for one file. Pick a shorter time.');
  const lines = rows.map((p): BookLine => ({
    id: p.given !== null && p.kind === 'back' ? p.given : p.id,
    did: p.kind === 'back' ? 'refund' : isSaid(p) ? 'sale' : 'other',
    at: iso(p.seen_at ?? 0n),
    for: p.title,
    shop: p.shop,
    invoice: p.number,
    who: p.name,
    how: p.how,
    amount: toAmount(cameUnits(p)),
    of: p.back_of,
    final: p.outcome !== null,
    transaction: p.seen_tx,
  }));
  const all = (kind: PaymentRow['kind']): bigint => sumOf(rows.filter((p) => p.kind === kind).map(cameUnits));
  const [got, back] = [all('pay'), all('back')];
  const net = got - back;
  return {
    from: iso(from),
    to: iso(to),
    lines,
    got: toAmount(got),
    back: toAmount(back),
    net: net < 0n ? `-${toAmount(-net)}` : toAmount(net),
  };
}
