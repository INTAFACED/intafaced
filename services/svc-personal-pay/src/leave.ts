import type { Outcome } from '@intafaced/personal-pay-contract';
import type { App } from './app.js';
import { transact } from './db.js';
import { givenId, outcomeOf } from './outcomes.js';
import type { Who } from './people.js';
import { dropped, linkKey, paymentKey } from './promises.js';
import { onePersonAtATime } from './purse.js';

interface Gone {
  readonly id: string;
  readonly promised_at: Date | null;
}
/** Those that svc-money was asked about. */
const asked = (rows: readonly Gone[]): string[] => rows.flatMap((row) => (row.promised_at === null ? [] : row.id));

/**
 * Somebody looked at a payment, a repeat or a link and went back without confirming it. Nobody signed it, so it is dropped as if it had never been made.
 * What has a signature stays as it is, whoever asks: signing takes the same turn, so it comes either before this or finds nothing any more. What somebody
 * was asked for isn't touched either: that belongs to whoever asked.
 */
export async function leave(app: App, who: Who, given: string): Promise<Outcome> {
  const id = givenId(given);
  await transact(app.sql, async (tx) => {
    await onePersonAtATime(tx, who.id);
    const untouched = tx`signature IS NULL AND seen IS NULL AND outcome IS NULL`;
    const payments = await tx<Gone[]>`
      DELETE FROM payments WHERE given = ${id} AND creator = ${who.id} AND kind = 'send' AND ${untouched} RETURNING id, promised_at`;
    const links = await tx<Gone[]>`DELETE FROM links WHERE given = ${id} AND owner = ${who.id} AND ${untouched} RETURNING id, promised_at`;
    await dropped(tx, [...asked(payments).map(paymentKey), ...asked(links).map(linkKey)]);
    const [repeat] = await tx<{ id: string }[]>`
      SELECT r.id FROM repeats r WHERE r.given = ${id} AND r.owner = ${who.id}
        AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.repeat_id = r.id AND NOT (${untouched}))`;
    if (repeat) {
      const times = await tx<Gone[]>`DELETE FROM payments WHERE repeat_id = ${repeat.id} RETURNING id, promised_at`;
      await dropped(tx, asked(times).map(paymentKey));
      await tx`DELETE FROM repeats WHERE id = ${repeat.id}`;
    }
  });
  return outcomeOf(app, who, id);
}
