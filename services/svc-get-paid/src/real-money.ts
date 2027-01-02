/**
 * Real dollars wait behind one lock (packages/real-money-lock): two founders sign which build may let them move, for which sellers, how much at once and in
 * a day. It is asked before anybody is given anything to sign. Without their release it says no to every network whose money is worth something.
 *
 * Whoever has the words and signs them can send them past us. So the day counts what is handed out to be signed, not what we see go, and nothing that is
 * handed out can be paid after the release has ended. What was never paid gives its room back once the network can't take it any more.
 *
 * The day is any 24 hours by the network's own time, and a payment stands in it until 24 hours after it could last be paid. So no clock of ours that jumps,
 * and nobody who waits until the last second, fits two days' money into one.
 */
import { messageOf, Refusal } from '@intafaced/feature-kit';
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
import type { Head, Network } from './network.js';
import { oneAtATime } from './purse.js';
import { termsOf, type PaymentRow } from './rows.js';

/** How far our clock and the network's may be apart, in seconds. Beyond that nobody knows which one is wrong, and nothing goes. */
const CLOCKS_APART = 300n;
/** So many payments whose room may be free are asked about in one go, and a node that fails this often is left alone until the next. */
const [FREED, FAILS] = [50, 3];

/** One payment that somebody is about to sign or send. `id` is its own, the same on every try. */
export interface Pays {
  readonly id: string;
  readonly seller: Address;
  readonly units: bigint;
  /** From this second on the network takes it no more. */
  readonly before: bigint;
  /** The network that stands on its row, or on the row of what goes back. */
  readonly chainId: number | null;
}
/** A wallet and what it has. All that is handed out to it and not paid yet never counts for more, so nobody fills the founders' day with money they don't have. */
export interface Payer {
  readonly wallet: Address;
  readonly has: bigint;
}
export interface MoneyGate {
  /** Whether anything here is real money. */
  readonly isReal: boolean;
  /** The second at which the founders' release ends, or null where no money is real. */
  readonly ends: () => Promise<bigint | null>;
  /** Says no early, and counts nothing. Never the last word: whatever is handed out is taken. */
  readonly check: (pays: Omit<Pays, 'before'>) => Promise<void>;
  /**
   * Before its words are handed out to be signed, and again before they are taken back signed or sent: counted once, or refused. What is handed out together
   * is all named at once, so where one of them may not go none of them is counted.
   */
  readonly take: (pays: readonly Pays[], payer?: Payer) => Promise<void>;
  /**
   * What was handed out and can never be paid any more, by a block that nothing can take back, leaves its room to others. Where the node can't say so, the
   * room stays taken and the log says it.
   */
  readonly free: (network: Pick<Network, 'isUnused'>, final: Head['final']) => Promise<void>;
}
/** What the founders are asked about a payment: they name the seller, also for what goes back. */
export const paysOf = (p: PaymentRow): Pays => {
  const { from, to, units, validBefore } = termsOf(p);
  return { id: p.id, seller: p.kind === 'back' ? from : to, units, before: validBefore, chainId: p.chain_id };
};
const shut = () =>
  new Refusal('get_paid.real_money_shut', 'Payments with real money aren’t open here. Nothing was signed and nothing was sent.');

/** The founders would let it go, and this wallet doesn't hold it, or has all it holds open already. */
class HoldsLess extends RealMoneyRefusedError {
  constructor(readonly says: Refusal) {
    super('day_total_reached');
  }
}
const tooLittle = () => new Refusal('get_paid.not_enough', 'This wallet has less than it takes. Nothing was sent.');
const allOpen = () =>
  new Refusal(
    'get_paid.too_many',
    'This wallet has other payments open, for all it holds. Pay one of those, or try again in half an hour. Nothing was sent.',
  );

/** No later than the founders' release ends. */
export const atMost = (until: bigint, ends: bigint | null): bigint => (ends !== null && ends < until ? ends : until);

export function moneyGate(
  /** `time`: the network's own, or null while we can't see it. */
  { sql, log, time }: Pick<App, 'sql' | 'log'> & { readonly time: () => bigint | null },
  chainId: number,
  lock: Omit<RealMoneyLockOptions, 'tally'> = {},
): MoneyGate {
  if (TEST_NETWORKS[chainId] !== undefined)
    return {
      isReal: false,
      ends: async () => null,
      check: async () => undefined,
      take: async () => undefined,
      free: async () => undefined,
    };
  const tally = new OurTally(sql, chainId);
  const keyOf = (id: string) => `${chainId}:${id}`;
  type Work<T> = (lockFor: (more: Pick<OurTime, 'before' | 'payer'>) => Promise<RealMoneyLock>, ends: bigint) => Promise<T>;
  const opened = async <T>(work: Work<T>): Promise<T> => {
    try {
      const now = time();
      const lockFor = (more: Pick<OurTime, 'before' | 'payer'>) =>
        RealMoneyLock.open({ ...lock, tally: new OurTally(sql, chainId, { now: now ?? 0n, ...more }) });
      const open = await lockFor({});
      const ends = BigInt((await open.release()).endsAt.getTime()) / 1000n;
      const ours = BigInt(Math.floor((lock.clock?.() ?? new Date()).getTime() / 1000));
      if (now === null || ours - now > CLOCKS_APART || now - ours > CLOCKS_APART) throw new RealMoneyRefusedError('clock_unsure');
      return await work(lockFor, ends);
    } catch (err) {
      if (!(err instanceof RealMoneyRefusedError)) throw err;
      if (err instanceof HoldsLess) throw err.says;
      log.warn({ reason: err.reason }, 'real money was refused');
      throw shut();
    }
  };
  // Whoever pays is anybody at all. The founders name the sellers.
  const move = ({ id, seller, units }: Omit<Pays, 'before'>) =>
    ({ purpose: 'send', key: keyOf(id), account: seller, usd: parseAmount(toAmount(units)) }) as const;
  const isHere = (on: number | null) => {
    if (on !== chainId) throw new RealMoneyRefusedError('other_network');
  };
  return {
    isReal: true,
    ends: () => opened(async (_, ends) => ends),
    check: (pays) =>
      opened(async (lockFor) => {
        isHere(pays.chainId);
        await (await lockFor({})).check(move(pays));
      }),
    take: (all, payer) =>
      opened(async (lockFor, ends) => {
        for (const pays of all) {
          isHere(pays.chainId);
          if (pays.before > ends) throw new RealMoneyRefusedError('release_ended');
        }
        const together = payer && { ...payer, ids: all.map((p) => p.id), units: all.reduce((sum, p) => sum + p.units, 0n) };
        for (const pays of all) await (await lockFor({ before: pays.before, payer: together })).take(move(pays));
      }),
    free: async (network, final) => {
      // A wallet card is paid by another contract, whose numbers aren't the token's.
      const gone = await sql<PaymentRow[]>`
        SELECT p.* FROM payments p JOIN real_money_taken t ON t.purpose = 'send' AND t.key = ${`${chainId}:`}::text || p.id::text
        WHERE p.seen IS NULL AND NOT p.wallet_card AND p.valid_before <= ${final.time} ORDER BY random() LIMIT ${FREED}`;
      let fails = 0;
      for (const p of gone)
        try {
          if (await network.isUnused(termsOf(p), final.hash)) await tally.over(p.id, final.time);
        } catch (err) {
          log.error(
            { err: messageOf(err), payment: p.id },
            'the node can’t say whether this was paid, so its room in the founders’ day stays taken',
          );
          if (++fails === FAILS) return;
        }
    },
  };
}

/**
 * One database belongs to one network for good where money is real on either side. Otherwise what was paid in play money could go back in real dollars: no
 * payment says by itself which network it was on.
 */
export async function keepsToItsNetwork(sql: Sql, { chainId, token }: { chainId: number; token: string }): Promise<void> {
  const isReal = (id: number) => TEST_NETWORKS[id] === undefined;
  await sql.begin(async (tx) => {
    await oneAtATime(tx, 'the network');
    const [was] = await tx<{ chain_id: number; token: string }[]>`SELECT chain_id, token FROM network`;
    if (was && was.chain_id === chainId && was.token === token.toLowerCase()) return;
    const [used] = await tx`SELECT 1 FROM people UNION ALL SELECT 1 FROM offers UNION ALL SELECT 1 FROM payments LIMIT 1`;
    if (was ? isReal(chainId) || isReal(was.chain_id) : isReal(chainId) && used !== undefined)
      throw new Error(
        `get_paid.other_network: this database belongs to network ${was?.chain_id ?? 'of test dollars'}. Start ${chainId} on an empty one.`,
      );
    await tx`
      INSERT INTO network (chain_id, token) VALUES (${chainId}, ${token.toLowerCase()})
      ON CONFLICT (one) DO UPDATE SET chain_id = excluded.chain_id, token = excluded.token`;
    // What is older than this note lies on the test network that it ran on.
    await tx`UPDATE payments SET chain_id = ${chainId} WHERE chain_id IS NULL`;
    await tx`UPDATE loose SET chain_id = ${chainId} WHERE chain_id IS NULL`;
  });
}

type Entry = Parameters<Tally['take']>[0];
/** By the network: what time it is, and from when on it takes this payment no more. The lock's own clock counts nothing here. */
interface OurTime {
  readonly now: bigint;
  readonly before?: bigint | undefined;
  /** Whoever gets these words, and all that they get at once. */
  readonly payer?: (Payer & { readonly ids: readonly string[]; readonly units: bigint }) | undefined;
}
/** In our database, so that a restart forgets nothing and two of our services never both take the last room. */
class OurTally implements Tally {
  constructor(
    private readonly sql: Sql,
    private readonly chainId: number,
    private readonly at: OurTime = { now: 0n },
  ) {}
  take(entry: Entry, atMost: Amount): Promise<boolean> {
    return this.inTurn(async (tx) => {
      await this.came(tx);
      const before = await this.before(tx, entry);
      const lasts = (this.at.before ?? this.at.now) * 1000n;
      if (before === 'counted') {
        // Opened again by the same wallet it can be paid for longer, under the same number. So it stands in the day for longer, and still once.
        await tx`UPDATE real_money_taken SET at_ms = ${lasts} WHERE purpose = ${entry.purpose} AND key = ${entry.key} AND at_ms < ${lasts}`;
        return false;
      }
      await this.hasRoom(tx, entry, atMost);
      await this.holdsAll(tx);
      await tx`
        INSERT INTO real_money_taken (purpose, key, account, usd, at_ms)
        VALUES (${entry.purpose}, ${entry.key}, ${entry.account}, ${formatAmount(entry.usd)}, ${lasts})
        ON CONFLICT (purpose, key) DO UPDATE SET at_ms = excluded.at_ms`;
      return before === 'never';
    });
  }
  async fits(entry: Entry, atMost: Amount): Promise<void> {
    await this.inTurn(async (tx) => {
      await this.came(tx);
      if ((await this.before(tx, entry)) !== 'counted') await this.hasRoom(tx, entry, atMost);
    });
  }
  async giveBack({ purpose, key }: Pick<Entry, 'purpose' | 'key'>): Promise<void> {
    await this.inTurn(async (tx) => void (await tx`DELETE FROM real_money_taken WHERE purpose = ${purpose} AND key = ${key}`));
  }
  /** Its time is over by a block that stays, and nobody has opened it again while the node was asked. */
  async over(id: string, final: bigint): Promise<void> {
    await this.inTurn(
      async (tx) =>
        void (await tx`
          DELETE FROM real_money_taken WHERE purpose = 'send' AND key = ${`${this.chainId}:${id}`}
            AND EXISTS (SELECT 1 FROM payments WHERE id = ${id} AND seen IS NULL AND valid_before <= ${final})`),
    );
  }
  counted({ purpose, key }: Pick<Entry, 'purpose' | 'key'>): Promise<boolean> {
    return this.inTurn(async (tx) => (await tx`SELECT 1 FROM real_money_taken WHERE purpose = ${purpose} AND key = ${key}`).length > 0);
  }

  /**
   * What came or went without having been counted takes its room too, such as a transfer that a seller says was for a sale. Right before anything else gets
   * some, so nothing that is known here is left out. In dollars with six places, which a multiplication keeps to the last one.
   */
  private async came(tx: Db): Promise<void> {
    await tx`
          INSERT INTO real_money_taken (purpose, key, account, usd, at_ms)
          SELECT 'send', ${`${this.chainId}:`}::text || id::text, CASE kind WHEN 'back' THEN from_wallet ELSE to_wallet END, units * 0.000001, seen_at * 1000
          FROM payments WHERE seen = 'paid' AND how = 'wallet' AND chain_id = ${this.chainId} AND seen_at > ${this.at.now - 86_400n}
          ON CONFLICT (purpose, key) DO NOTHING`;
  }

  private async before(tx: Db, entry: Entry): Promise<CountedBefore> {
    const [row] = await tx<{ account: string; usd: string; at_ms: string }[]>`
      SELECT account, usd::text, at_ms::text FROM real_money_taken WHERE purpose = ${entry.purpose} AND key = ${entry.key}`;
    return countedBefore(row ? { account: row.account, usd: parseAmount(row.usd), atMs: Number(row.at_ms) } : null, {
      ...entry,
      atMs: Number(this.at.now) * 1000,
    });
  }
  /** All that this wallet has open and nobody has paid, together with this. */
  private async holdsAll(tx: Db): Promise<void> {
    const { payer } = this.at;
    if (payer === undefined) return;
    if (payer.units > payer.has) throw new HoldsLess(tooLittle());
    const [row] = await tx<{ units: string }[]>`
      SELECT coalesce(sum(p.units), 0)::text AS units FROM payments p
      JOIN real_money_taken t ON t.purpose = 'send' AND t.key = ${`${this.chainId}:`}::text || p.id::text
      WHERE p.from_wallet = ${payer.wallet} AND p.kind = 'pay' AND p.seen IS NULL AND p.outcome IS NULL AND p.id::text <> ALL(${[...payer.ids]}::text[])`;
    if (BigInt(row?.units ?? '0') + payer.units > payer.has) throw new HoldsLess(allOpen());
  }
  private async hasRoom(tx: Db, { purpose, usd }: Entry, atMost: Amount): Promise<void> {
    const rows = await tx<{ usd: string }[]>`
      SELECT usd::text FROM real_money_taken WHERE purpose = ${purpose} AND at_ms > ${this.at.now * 1000n - BigInt(TALLY_WINDOW_MS)}`;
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
