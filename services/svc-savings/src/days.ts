import { toAmount, toInstant } from '@intafaced/money-contract';
import { Refusal } from '@intafaced/feature-kit';
import { dayOnlySchema, type DayPoint, type SavingsDay } from '@intafaced/savings-contract';
import type { App } from './app.js';
import { sees } from './app.js';
import { countedTo, flowsOf } from './book.js';
import type { PersonRow } from './db.js';
import { earned } from './holding.js';
import { DAY, hadAt } from './midnights.js';
import { nobodyThere, type Block, type Head } from './network.js';
import { gain } from './views.js';

/** The last blocks before a midnight that nothing can take back. They are the same for everybody. */
const known = new WeakMap<App, Map<bigint, Block>>();

/**
 * The last block before this second. A network that began later is read at its first one: what stood there is what it began with. Null: the newest block we
 * know is older, and we haven't looked since.
 */
export async function lastBefore(app: App, second: bigint, head: Head): Promise<Block | null> {
  const { network } = app;
  const isOver = BigInt(Date.now()) >= second * 1_000n;
  if (head.newest.time < second) return (isOver ? BigInt(app.sawAt) >= second * 1_000n : sees(app)) ? head.newest : null;
  const mine = known.get(app) ?? new Map<bigint, Block>();
  known.set(app, mine);
  const found = mine.get(second);
  if (found !== undefined) return found;
  let [low, high] = [await network.blockAt(0n), head.newest.number];
  while (high - low.number > 1n) {
    const middle = await network.blockAt((low.number + high) / 2n);
    if (middle.time < second) low = middle;
    else high = middle.number;
  }
  if (high <= head.final.number) mine.set(second, low);
  return low;
}

async function pointAt(app: App, person: PersonRow, at: Block): Promise<DayPoint & { readonly gained: bigint | null }> {
  const [{ has, position }, flows] = await Promise.all([hadAt(app, person, at), flowsOf(app.sql, person, at.number)]);
  const gained = earned({ position, flows });
  return {
    block: at.number.toString(),
    at: toInstant(at.time),
    wallet: toAmount(has),
    worth: toAmount(position.worth),
    putIn: toAmount(flows.putIn),
    takenOut: toAmount(flows.takenOut),
    earned: gained === null ? null : gain(gained),
    gained,
  };
}

export async function dayOf(app: App, person: PersonRow | null, day: string): Promise<SavingsDay> {
  if (!dayOnlySchema.safeParse(day).success) throw new Refusal('savings.input_invalid', 'That isn’t a day. Write it like 2026-12-31.');
  const from = BigInt(Date.parse(day) / 1_000);
  if (person === null) return { day, opens: null, closes: null, earned: null };
  const read = async (second: bigint) => {
    try {
      for (let left = 2; ; left--) {
        const head = await countedTo(app.sql);
        // Nothing is known of a day that hasn't begun, neither by our clock nor by the network's.
        if (head === null || (head.newest.time < from && BigInt(Date.now()) < from * 1_000n)) return null;
        const at = await lastBefore(app, second, head);
        const before = await app.network.newestNumber();
        const ask = at === null ? null : app.network.exactlyAt(at, before, () => pointAt(app, person, at));
        const point = await ask?.catch((err: unknown) => {
          // A pool that is made in this moment can be there for one question and not yet for the next. Once more, then both are of one moment.
          if (left > 0 && nobodyThere(err)) return undefined;
          throw err;
        });
        if (ask !== null && point === undefined) continue;
        // Our own books moved on while the network was asked. Once more, so that what is told of one block is of that block.
        if (left === 0 || (await countedTo(app.sql))?.newest.hash === head.newest.hash) return point ?? null;
      }
    } catch (err) {
      app.log.warn({ err, day }, 'what somebody had on a day could not be read');
      return null;
    }
  };
  const [opens, closes] = await Promise.all([read(from), read(from + DAY)]);
  const isKnown = opens !== null && opens.gained !== null && closes !== null && closes.gained !== null;
  const told = (point: typeof opens): DayPoint | null => {
    if (point === null) return null;
    const { gained: _, ...rest } = point;
    return rest;
  };
  return { day, opens: told(opens), closes: told(closes), earned: isKnown ? gain(closes.gained - opens.gained) : null };
}
