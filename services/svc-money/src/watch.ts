import { setTimeout as sleep } from 'node:timers/promises';
import type { Address, Hex } from 'viem';
import type { App } from './app.js';
import { paymentOf, type PromiseRow } from './db.js';
import { proven, proveOn } from './network-state.js';
import { nameOf, type Block, type Head, type Numbered } from './network.js';

const AT_ONCE = 100;
interface HeldRow extends Numbered {
  readonly key: string;
  readonly dies_at: bigint;
}

/**
 * Asks the network again and again what became of each promise, and writes down what it says.
 *
 * THE NODES BEHIND ONE ADDRESS DON'T AGREE. One is behind, another sits on a branch that is gone, and each question can go to another of them. So nothing
 * is believed because of a height: every block that something is read from is proven to lie on the one branch we follow. That branch only grows. It ends in
 * the last final block that is written down, which each new one has to lie above. A promise ends only with what is read AT such a block, and everything
 * else is read anew in each round.
 */
export class Watch {
  private going = false;
  private round: Promise<void> = Promise.resolve();
  /** Called final by a node in the round before. It is believed once a later round's newest block lies above it. */
  private next: Block | null = null;
  constructor(
    private readonly app: App,
    private readonly everyMs: number,
  ) {}

  start(): void {
    this.going = true;
    this.round = this.run();
  }
  async stop(): Promise<void> {
    this.going = false;
    await this.round;
  }
  private async run(): Promise<void> {
    while (this.going) {
      await this.look().catch((err: unknown) => this.app.log.warn({ err }, 'the network could not be read'));
      await sleep(this.everyMs);
    }
  }

  /** One round. Says how many could not be read in it: they stay as they were, and hold up none of the others. */
  async look(): Promise<number> {
    const { app } = this;
    const asked = Date.now();
    let at = 'head';
    const slow = setInterval(() => app.log.warn({ at, ms: Date.now() - asked }, 'a slow round'), 3_000);
    try {
      return await this.whole(asked, (step) => (at = step));
    } finally {
      clearInterval(slow);
    }
  }
  private async whole(asked: number, says: (step: string) => void): Promise<number> {
    const { app } = this;
    const head = await this.head();
    // The first block that is called final since we began. Nothing is certain before the next round.
    if (head === null) return 1;
    says('open');
    const open = await app.sql<PromiseRow[]>`SELECT * FROM promises WHERE ended IS NULL ORDER BY id`;
    let missed = 0;
    for (let i = 0; i < open.length; i += AT_ONCE) {
      const some = open.slice(i, i + AT_ONCE);
      const taken = await app.network.taken(some, head.newest);
      const gone = some.filter((row) => taken.has(nameOf(row)));
      const certain = gone.length === 0 ? new Set<string>() : await app.network.taken(gone, head.final);
      await Promise.all(
        some.map(async (row) => {
          const name = nameOf(row);
          try {
            if (certain.has(name)) await this.ends(row, head.final);
            else if (taken.has(name)) await this.moved(row, head.newest);
            else await this.notGone(row, head);
          } catch (err) {
            missed++;
            app.log.warn({ err, promise: String(row.id) }, 'a promise could not be read');
          }
        }),
      );
    }
    says(`held after ${open.length}`);
    await this.held(head.final);
    says('signatures');
    missed += await this.signatures(head.final);
    says('sends');
    missed += await this.sends(head.final);
    [app.head, app.sawAt] = [head, asked];
    return missed;
  }

  /** The two blocks that this round reads at, the one proven to lie above the other. Null: there is no final one yet. */
  private async head(): Promise<Head | null> {
    const { sql, network } = this.app;
    const [known, said] = await Promise.all([proven(sql), network.head()]);
    const { newest } = said;
    const before = known?.final ?? null;
    if (before !== null && !(await network.under(before, newest)))
      throw new Error(
        `the newest block ${newest.number} ${newest.hash} doesn’t lie above the last final one ${before.number} ${before.hash}`,
      );
    const next = this.next;
    const above = async (block: Block) =>
      (before === null || (block.number > before.number && (await network.under(before, block)))) && (await network.under(block, newest));
    const final = next !== null && (await above(next)) ? next : before;
    this.next = final === null || said.final.number > final.number ? said.final : null;
    if (final === null) return null;
    if (!(await proveOn(sql, known, { final, newest })))
      throw new Error('another copy of this service has just written down a newer final block');
    return { newest, final };
  }

  /** Its number is taken as of a block that nothing can take back. So what became of it is written down once, in one go, and for good. */
  private async ends(row: PromiseRow, final: Block): Promise<void> {
    const fate = await this.app.network.fate(paymentOf(row), final);
    await this.write(row, fate, fate.is === 'moved' ? 'final' : 'stopped');
  }
  /** Taken as of the newest block, which can still be taken back. */
  private async moved(row: PromiseRow, newest: Block): Promise<void> {
    const { network } = this.app;
    const stands =
      row.seen_block !== null &&
      row.seen_block_hash !== null &&
      (await network.under({ number: row.seen_block, hash: row.seen_block_hash }, newest));
    if (!stands) await this.write(row, await network.fate(paymentOf(row), newest), null);
  }
  private async write(
    row: PromiseRow,
    fate: Awaited<ReturnType<App['network']['fate']>>,
    ended: 'final' | 'stopped' | null,
  ): Promise<void> {
    const moved = fate.is === 'moved' ? fate : null;
    // Whoever is paid hears of it once nobody can take it back, together with the end itself. An old one that is only written down now is no news.
    await this.app.sql`
      WITH its AS (
      UPDATE promises SET seen = ${fate.is}, seen_tx = ${moved?.tx ?? null}, seen_log = ${moved?.log ?? null}, seen_units = ${moved?.units.toString() ?? null}, seen_block = ${fate.block.number},
        seen_block_hash = ${fate.block.hash}, seen_at = ${moved === null ? null : fate.block.time}, ended = ${ended}
      WHERE id = ${row.id} AND ended IS NULL RETURNING *)
      INSERT INTO notices (key, user_id, kind, units)
      SELECT 'got:' || room || ':' || key, to_user, CASE WHEN refunds IS NULL THEN 'got' ELSE 'came_back' END, seen_units FROM its
      WHERE ended = 'final' AND to_user IS NOT NULL AND to_user <> user_id AND seen_at > extract(epoch FROM now()) - 86400
      ON CONFLICT (key) DO NOTHING`;
  }

  /** Not taken as of the newest block, so not as of the final one below it either. */
  private async notGone(row: PromiseRow, { newest, final }: Head): Promise<void> {
    const late = row.dies_at <= final.time;
    // A node that is behind the block where it moved says nothing about it.
    if (!late && (row.seen_block === null || newest.number < row.seen_block)) return;
    await this.app.sql`
      UPDATE promises SET seen = NULL, seen_tx = NULL, seen_log = NULL, seen_units = NULL, seen_block = NULL, seen_block_hash = NULL, seen_at = NULL, ended = ${late ? 'ran_out' : null}
      WHERE id = ${row.id} AND ended IS NULL`;
  }

  /** What became of a wallet's own transactions: once its number is gone for good, exactly what left under it counts, from when it left. */
  private async sends(final: Block): Promise<number> {
    const { sql, network, log } = this.app;
    const open = await sql<{ wallet: Address; number: bigint; after_block: bigint }[]>`
      SELECT wallet, number, after_block FROM sends WHERE went IS NULL ORDER BY at`;
    let missed = 0;
    // All of them in each round: one that never goes out holds up nobody else's.
    for (let i = 0; i < open.length; i += AT_ONCE)
      await Promise.all(
        open.slice(i, i + AT_ONCE).map(async ({ wallet, number, after_block }) => {
          try {
            const went = await network.wentUnder({ wallet, number }, after_block, final);
            if (went !== null)
              await sql`UPDATE sends SET went = ${went.units.toString()}, went_at = ${went.at} WHERE wallet = ${wallet} AND number = ${number} AND went IS NULL`;
          } catch (err) {
            missed++;
            log.warn({ err }, 'what a wallet sent could not be read');
          }
        }),
      );
    return missed;
  }

  /** What a wallet signed for others to hand in: what really left under its number and when, or that nobody handed it in while it was good. */
  private async signatures(final: Block): Promise<number> {
    const { sql, network, log } = this.app;
    const open = await sql<{ wallet: Address; nonce: Hex; dies_at: bigint }[]>`
      SELECT wallet, nonce, dies_at FROM signatures WHERE over_at IS NULL AND went IS NULL ORDER BY dies_at`;
    let missed = 0;
    for (let i = 0; i < open.length; i += AT_ONCE) {
      const some = open.slice(i, i + AT_ONCE).map((one) => ({ ...one, room: 'people-pay' as const }));
      const taken = await network.taken(some, final);
      await Promise.all(
        some.map(async (one) => {
          const it = sql`wallet = ${one.wallet} AND nonce = ${one.nonce} AND over_at IS NULL AND went IS NULL`;
          if (!taken.has(nameOf(one))) {
            if (one.dies_at <= final.time) await sql`UPDATE signatures SET over_at = now() WHERE ${it} AND dies_at = ${one.dies_at}`;
            return;
          }
          try {
            const { units, at } = await network.wentWith(one, final);
            await sql`UPDATE signatures SET went = ${units.toString()}, went_at = ${at} WHERE ${it}`;
          } catch (err) {
            missed++;
            log.warn({ err }, 'what a wallet signed could not be read');
          }
        }),
      );
    }
    return missed;
  }

  /** What contradicts something here holds up its wallet for as long as it can still go. */
  private async held(final: Block): Promise<void> {
    const { sql, network } = this.app;
    const rows = await sql<
      HeldRow[]
    >`SELECT room, key, wallet, nonce, dies_at FROM held WHERE over_at IS NULL ORDER BY at LIMIT ${AT_ONCE}`;
    if (rows.length === 0) return;
    const taken = await network.taken(rows, final);
    for (const row of rows)
      if (row.dies_at <= final.time || taken.has(nameOf(row)))
        await sql`UPDATE held SET over_at = now() WHERE room = ${row.room} AND key = ${row.key} AND over_at IS NULL`;
  }
}
