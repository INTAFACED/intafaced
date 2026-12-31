import { div, formatAmount, mul, parseAmount, type Amount } from '@intafaced/money-math';
import type { z } from 'zod';
import type { marketReplySchema } from '@intafaced/strategy-lab-contract';
import { BPS, iso } from '../fx.js';
import type { Look } from '../market/history.js';
import type { Sql } from '../store/db.js';

/** In hundredths of a percent. A difference this small costs next to nothing beside the fees. */
const SMALL = parseAmount('2');
function isOther(a: Amount, b: Amount): boolean {
  const [less, more] = a < b ? [a, b] : [b, a];
  return more - less > SMALL && more > 2n * less;
}

/** How far the best buyer and seller stand apart now, with four digits after the point. */
function spreadOf({ bid, ask }: Pick<Look, 'bid' | 'ask'>): Amount | null {
  if (bid === null || ask === null || ask <= bid) return null;
  return (mul(div(ask - bid, (ask + bid) / 2n), BPS) / 10n ** 14n) * 10n ** 14n;
}

const inWords = (day: string): string =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/**
 * The spread a test counts with. It moves with every price, so an idea said twice would show other cents and count as two tries. The first look
 * of a day holds all day, for everybody. And whoever has tested this coin gets the spread of that test again, on any later day, so that only
 * their own changes change a result, until the market has become quite another one.
 */
export async function spreadFor(
  sql: Sql,
  accountId: string,
  look: Pick<Look, 'network' | 'coin' | 'time' | 'bid' | 'ask'>,
): Promise<Pick<z.infer<typeof marketReplySchema>, 'spreadBps' | 'spreadFrom'>> {
  const { network, coin } = look;
  const day = iso(look.time).slice(0, 10);
  const now = spreadOf(look);
  if (now !== null)
    await sql`INSERT INTO spreads_seen (network, coin, day, bps) VALUES (${network}, ${coin}, ${day}::date, ${formatAmount(now)}) ON CONFLICT DO NOTHING`;
  const [seen] = await sql<{ bps: string }[]>`
    SELECT bps::text AS bps FROM spreads_seen WHERE network = ${network} AND coin = ${coin} AND day = ${day}::date`;
  // Only one the lab itself had said: a number somebody typed is no look at the market.
  const [own] = await sql<{ bps: string; day: string }[]>`
    SELECT s.bps::text AS bps, s.day::text AS day FROM tests t JOIN spreads_seen s ON s.coin = t.coin AND s.bps = t.spread_bps AND s.network = ${network}
     WHERE t.account_id = ${accountId} AND t.coin = ${coin} ORDER BY t.started_at DESC, s.day DESC LIMIT 1`;
  const today = seen === undefined ? null : parseAmount(seen.bps);
  if (own !== undefined && (today === null || !isOther(parseAmount(own.bps), today)))
    return {
      spreadBps: formatAmount(parseAmount(own.bps)),
      spreadFrom: `one look at the order book on ${inWords(own.day)}, the same as in your last test on ${coin}, so that the two can be compared. It is often wider when prices move fast`,
    };
  if (today === null) return { spreadBps: null, spreadFrom: 'the order book cannot be read just now, so the spread is not known' };
  return {
    spreadBps: formatAmount(today),
    spreadFrom: `one look at the order book on ${inWords(day)}, the same all day so that an idea said twice gives the same result. It is often wider when prices move fast`,
  };
}
