/**
 * Real dollars wait behind one lock (packages/real-money-lock): two founders sign which build may let them move, for which sellers, how much at once and in
 * a day. It is asked before anybody is given anything to sign. Without their release it says no to every network whose money is worth something.
 */
import { Refusal } from '@intafaced/feature-kit';
import { TEST_NETWORKS } from '@intafaced/get-paid-contract';
import { add, compare, formatAmount, parseAmount, ZERO, type Amount } from '@intafaced/money-math';
import {
  countedBefore,
  type CountedBefore,
  RealMoneyLock,
  RealMoneyRefusedError,
  TALLY_WINDOW_MS,
  type RealMoneyLockOptions,
  type Tally,
} from '@intafaced/real-money-lock';
import type { Address } from 'viem';
import type { App } from './app.js';
import type { Db, Sql } from './db.js';
import { toAmount } from './money.js';
import { oneAtATime } from './purse.js';

/** One payment that somebody is about to sign or send. `id` is its own, the same on every try. */
export interface Pays {
  readonly id: string;
  readonly seller: Address;
  readonly units: bigint;
}
export interface MoneyGate {
  /** Before anything is given out to be signed: says no early, and counts nothing. */
  readonly check: (pays: Pays) => Promise<void>;
  /** Right before the wallet sends it: counted first, or refused. */
  readonly take: (pays: Pays) => Promise<void>;
}
const shut = () =>
  new Refusal('get_paid.real_money_shut', 'Payments with real money aren’t open here. Nothing was signed and nothing was sent.');

export function moneyGate(
  { sql, log }: Pick<App, 'sql' | 'log'>,
  chainId: number,
  lock: Omit<RealMoneyLockOptions, 'tally'> = {},
): MoneyGate {
  if (TEST_NETWORKS[chainId] !== undefined) return { check: async () => undefined, take: async () => undefined };
  const ask =
    (how: 'check' | 'take') =>
    async ({ id, seller, units }: Pays): Promise<void> => {
      try {
        const open = await RealMoneyLock.open({ ...lock, tally: new OurTally(sql) });
        // Whoever pays is anybody at all. The founders name the sellers.
        await open[how]({ purpose: 'send', key: `${chainId}:${id}`, account: seller, usd: parseAmount(toAmount(units)) });
      } catch (err) {
        if (!(err instanceof RealMoneyRefusedError)) throw err;
        log.warn({ reason: err.reason }, 'real money was refused');
        throw shut();
      }
    };
  return { check: ask('check'), take: ask('take') };
}

type Entry = Parameters<Tally['take']>[0];
/** In our database, so that a restart forgets nothing and two of our services never both take the last room. */
class OurTally implements Tally {
  constructor(private readonly sql: Sql) {}
  take(entry: Entry, atMost: Amount): Promise<boolean> {
    return this.inTurn(async (tx) => {
      const before = await this.before(tx, entry);
      if (before === 'counted') return false;
      await this.hasRoom(tx, entry, atMost);
      await tx`
        INSERT INTO real_money_taken (purpose, key, account, usd, at_ms)
        VALUES (${entry.purpose}, ${entry.key}, ${entry.account}, ${formatAmount(entry.usd)}, ${entry.atMs})
        ON CONFLICT (purpose, key) DO UPDATE SET at_ms = excluded.at_ms`;
      return before === 'never';
    });
  }
  async fits(entry: Entry, atMost: Amount): Promise<void> {
    await this.inTurn(async (tx) => {
      if ((await this.before(tx, entry)) !== 'counted') await this.hasRoom(tx, entry, atMost);
    });
  }
  async giveBack({ purpose, key }: Pick<Entry, 'purpose' | 'key'>): Promise<void> {
    await this.inTurn(async (tx) => void (await tx`DELETE FROM real_money_taken WHERE purpose = ${purpose} AND key = ${key}`));
  }
  counted({ purpose, key }: Pick<Entry, 'purpose' | 'key'>): Promise<boolean> {
    return this.inTurn(async (tx) => (await tx`SELECT 1 FROM real_money_taken WHERE purpose = ${purpose} AND key = ${key}`).length > 0);
  }

  private async before(tx: Db, entry: Entry): Promise<CountedBefore> {
    const [row] = await tx<{ account: string; usd: string; at_ms: string }[]>`
      SELECT account, usd::text, at_ms::text FROM real_money_taken WHERE purpose = ${entry.purpose} AND key = ${entry.key}`;
    return countedBefore(row ? { account: row.account, usd: parseAmount(row.usd), atMs: Number(row.at_ms) } : null, entry);
  }
  private async hasRoom(tx: Db, { purpose, usd, atMs }: Entry, atMost: Amount): Promise<void> {
    const rows = await tx<{ usd: string }[]>`
      SELECT usd::text FROM real_money_taken WHERE purpose = ${purpose} AND at_ms > ${atMs - TALLY_WINDOW_MS}`;
    const before = rows.reduce((sum, row) => add(sum, parseAmount(row.usd)), ZERO);
    if (compare(add(before, usd), atMost) > 0) throw new RealMoneyRefusedError('day_total_reached');
  }
  private async inTurn<T>(work: (tx: Db) => Promise<T>): Promise<T> {
    try {
      const said = await this.sql.begin(async (tx) => {
        await oneAtATime(tx, 'real money');
        const is = await work(tx);
        return () => is;
      });
      return said();
    } catch (err) {
      if (err instanceof RealMoneyRefusedError) throw err;
      throw new RealMoneyRefusedError('tally_unreadable');
    }
  }
}
