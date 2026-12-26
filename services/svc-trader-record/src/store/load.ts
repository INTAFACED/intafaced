import { isFill, type Staked } from '../domain/evidence.js';
import type { Event, Fill } from '../domain/events.js';
import type { Markets } from '../venue/markets.js';
import type { Beginnings, ListOfTrades } from '../venue/read.js';
import type { Sql } from './db.js';
import type { Seen } from './readings.js';
import { toEvents } from './rows.js';
import { sure } from '@intafaced/feature-kit';

/** Everything that counts of what we hold about an address, in the order it happened. */
export async function loadEvents(db: Sql, address: string, markets: Markets): Promise<Event[]> {
  return toEvents(address, markets, {
    fills: await db`SELECT * FROM fills WHERE address = ${address} AND set_aside = false ORDER BY time_ms, ord`,
    funding: await db`SELECT * FROM funding WHERE address = ${address} AND set_aside = false ORDER BY time_ms, coin`,
    ledger: await db`SELECT * FROM ledger_updates WHERE address = ${address} AND set_aside = false ORDER BY time_ms, entry`,
  });
}

/**
 * With every new record all that was set aside gets another chance, and what an answer lacked before counts for nothing: the answers that
 * did not have it may have been the wrong ones.
 */
export async function takeBack(db: Sql, address: string): Promise<void> {
  await db`UPDATE fills SET set_aside = false, unlisted_since = NULL WHERE address = ${address} AND unlisted_since IS NOT NULL`;
  await db`UPDATE funding SET set_aside = false, unlisted_since = NULL WHERE address = ${address} AND unlisted_since IS NOT NULL`;
  await db`UPDATE ledger_updates SET set_aside = false, unlisted_since = NULL WHERE address = ${address} AND unlisted_since IS NOT NULL`;
}

/** Whether one answer lacked something, and no other one has said so yet. Nothing is signed then, and nobody is told that something is wrong. */
export const isUndecided = (events: readonly Event[]): boolean => events.some((e) => e.isOpen === true);

/**
 * Which trades the venue has forgotten: those from before the beginning of its list. Of several answers the one counts whose list begins
 * first. Null: we hold trades of a list of which one of the answers had no beginning. An answer that was empty bears nothing out.
 */
export function forgottenBy(answers: readonly Beginnings[], events: readonly Event[]): ((event: Event) => boolean) | null {
  const listOf = (f: Fill): ListOfTrades => (f.twapId === null ? 'fills' : 'twaps');
  const first = (list: ListOfTrades): NonNullable<Beginnings['fills']> | null => {
    const all = answers.flatMap((a) => a[list] ?? []);
    return all.length < answers.length ? null : all.reduce((a, b) => (a.at <= b.at ? a : b));
  };
  const begins = { fills: first('fills'), twaps: first('twaps') };
  if (events.some((e) => isFill(e) && begins[listOf(e)] === null)) return null;
  return (e) => {
    if (!isFill(e)) return false;
    const { at, keys } = sure(begins[listOf(e)]);
    return e.t < at || (e.t === at && !keys.has(`${e.tid} ${e.buy ? 'B' : 'A'} ${e.t} ${e.coin}`));
  };
}

/** The venue's history of staking, over all looks at one record. What one answer lacks that another one had is open until a later one says so too. */
export class Stakes {
  constructor(
    private readonly apartMs: number,
    private readonly clock: () => number,
    /** What answers before have said. */
    private rows: readonly Seen[] = [],
  ) {}

  take(answer: readonly Staked[]): void {
    const left = [...answer];
    const now = this.clock();
    const kept = this.rows.flatMap(({ row, lacked }): Seen[] => {
      const i = left.findIndex((x) => x.t === row.t && x.amount === row.amount && x.into === row.into);
      if (i >= 0) {
        left.splice(i, 1);
        return [{ row, lacked: null }];
      }
      return lacked !== null && now - lacked >= this.apartMs ? [] : [{ row, lacked: lacked ?? now }];
    });
    this.rows = [...kept, ...left.map((row): Seen => ({ row, lacked: null }))];
  }
  get seen(): readonly Seen[] {
    return this.rows;
  }
  get all(): readonly Staked[] {
    return this.rows.map(({ row }) => row);
  }
  get isOpen(): boolean {
    return this.rows.some(({ lacked }) => lacked !== null);
  }
}
