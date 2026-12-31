import { setTimeout as sleep } from 'node:timers/promises';
import type { App } from './app.js';
import { paymentOf, type PromiseRow } from './db.js';
import { nameOf, type Head } from './network.js';

const AT_ONCE = 100;

/**
 * Asks the network again and again what became of each promise, and writes down what it says. Everything that isn't certain is read anew each time, so a
 * block that the network takes back takes with it what we said about it. A promise ends only with what lies in a block that nothing can take back.
 */
export class Watch {
  private going = false;
  private round: Promise<void> = Promise.resolve();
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

  /** One round. Says how many promises could not be read in it: they stay as they were, and hold up none of the others. */
  async look(): Promise<number> {
    const { app } = this;
    const asked = Date.now();
    const head = await app.network.head();
    const open = await app.sql<PromiseRow[]>`SELECT * FROM promises WHERE ended IS NULL ORDER BY id`;
    let missed = 0;
    for (let i = 0; i < open.length; i += AT_ONCE) {
      const some = open.slice(i, i + AT_ONCE);
      const taken = await app.network.taken(some, head.newest);
      await Promise.all(
        some.map(async (row) => {
          try {
            await (taken.has(nameOf(row)) ? this.gone(row, head) : this.notGone(row, head));
          } catch (err) {
            missed++;
            app.log.warn({ err, promise: String(row.id) }, 'a promise could not be read');
          }
        }),
      );
    }
    [app.head, app.sawAt] = [head, asked];
    return missed;
  }

  private async notGone(row: PromiseRow, { final }: Head): Promise<void> {
    // Not taken as of the newest block, and too late for any block that could still come.
    const late = row.dies_at <= final.time;
    // The two blocks can come from two nodes, and the newest of one that is behind says nothing about the end of the other.
    if (late && (await this.app.network.taken([row], final)).size > 0) return;
    const ended = late ? 'ran_out' : null;
    if (row.seen === null && ended === null) return;
    await this.app.sql`
      UPDATE promises SET seen = NULL, seen_tx = NULL, seen_log = NULL, seen_units = NULL, seen_block = NULL, seen_block_hash = NULL, seen_at = NULL, ended = ${ended}
      WHERE id = ${row.id} AND ended IS NULL`;
  }

  private async gone(row: PromiseRow, { newest, final }: Head): Promise<void> {
    const { sql, network } = this.app;
    if (row.seen_block !== null && row.seen_block_hash !== null && (await network.stands(row.seen_block, row.seen_block_hash))) {
      // Seen in an earlier round too, in a block that nothing can take back.
      if (row.seen_block <= final.number && (await network.taken([row], final)).size > 0)
        await sql`
          UPDATE promises SET ended = CASE seen WHEN 'moved' THEN 'final' ELSE 'stopped' END
          WHERE id = ${row.id} AND ended IS NULL AND seen_block_hash = ${row.seen_block_hash}`;
      return;
    }
    const fate = await network.fate(paymentOf(row), newest);
    const moved = fate.is === 'moved' ? fate : null;
    await sql`
      UPDATE promises SET seen = ${fate.is}, seen_tx = ${moved?.tx ?? null}, seen_log = ${moved?.log ?? null}, seen_units = ${moved?.units.toString() ?? null}, seen_block = ${fate.block.number},
        seen_block_hash = ${fate.block.hash}, seen_at = ${moved === null ? null : fate.block.time}
      WHERE id = ${row.id} AND ended IS NULL`;
  }
}
