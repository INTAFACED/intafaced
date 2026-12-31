import { messageOf } from '@intafaced/feature-kit';
import { allowCall, bringAllCall, bringBackCall, putInCall, stopCall } from '@intafaced/savings-pool';
import type { App } from './app.js';
import { count, countedTo } from './book.js';
import { movesWhere, planOf, type MoveRow, type PersonRow, type PlanRow } from './db.js';
import { heldFor } from './held.js';
import { carry, letGo, level, promise } from './moves.js';
import type { Head } from './network.js';
import type { Practice } from './practice.js';
import { inTurn, type Sender, type Still } from './sender.js';

/** Side by side, so that one round stays short, and few enough for our connections. */
const AT_ONCE = 8;
/** Two blocks may differ by a little in what time they say. */
const SLACK = 15n;

/**
 * Looks at the network again and again: writes down what it shows, decides what each person's money does next, and sends it. Nothing is remembered that the
 * network doesn't say, so a crash at any point costs a network fee at most.
 */
export class Watch {
  private going = true;
  private round: Promise<void> = Promise.resolve();
  private tending: Promise<void> | undefined;
  private wake: () => void = () => undefined;
  private isAsked = false;
  constructor(
    private readonly app: App,
    private readonly runner: Sender,
    private readonly practice: Practice | null,
  ) {}

  start(): void {
    this.round = this.run();
  }
  async stop(): Promise<void> {
    this.going = false;
    this.wake();
    await this.round;
    await this.tending;
  }
  /** Somebody waits for it. */
  readonly hurry = (): void => {
    this.isAsked = true;
    this.wake();
  };
  private async run(): Promise<void> {
    const { app } = this;
    while (this.going) {
      this.isAsked = false;
      try {
        await this.look();
      } catch (err) {
        app.log.warn({ err: messageOf(err) }, 'a round could not be ended');
      }
      if (this.isAsked || !this.going) continue;
      await new Promise<void>((ready) => {
        const timer = setTimeout(ready, app.settings.env.SAVINGS_POLL_MS);
        this.wake = () => {
          clearTimeout(timer);
          ready();
        };
      });
    }
  }

  /** One round. */
  async look(): Promise<void> {
    const { app } = this;
    const asked = Date.now();
    await count(app, await app.network.head());
    app.sawAt = asked;
    const head = await countedTo(app.sql);
    if (head === null) return;
    // Beside the rest: when nobody answers there, what comes out comes out all the same.
    await carry(app).catch((err: unknown) => app.log.warn({ err: messageOf(err) }, 'what we had promised could not be told'));
    await this.end(head);
    const people = await app.sql<
      PersonRow[]
    >`SELECT * FROM people p WHERE EXISTS (SELECT 1 FROM plans WHERE user_id = p.user_id AND signature IS NOT NULL)`;
    await sideBySide(people, async (person) => {
      try {
        await level(app, person);
      } catch (err) {
        // The others go on.
        app.log.warn({ err: messageOf(err), person: person.user_id }, 'somebody’s savings could not be looked at');
      }
    });
    await inTurn(app, 'sending', (still) => this.send(head, still));
    if (this.practice !== null) {
      const { practice } = this;
      this.tending ??= inTurn(app, 'practice', () => practice.tend())
        .catch((err: unknown) => app.log.warn({ err: messageOf(err) }, 'the practice pools could not be looked after'))
        .finally(() => (this.tending = undefined));
    }
  }

  private open = (): Promise<readonly MoveRow[]> =>
    movesWhere(this.app.sql, this.app.sql`WHERE m.over IS NULL AND r.run IS NULL ORDER BY m.way = 'in', m.created_at LIMIT 1000`);

  /** What can't happen any more is over, and what did happen gets its fee. */
  private async end({ newest }: Head): Promise<void> {
    const { sql, network, log } = this.app;
    await sideBySide(await this.open(), async (move) => {
      try {
        const never = move.sent_tx === null;
        // It would have failed, so it was never sent, and it never will be.
        const refused = never && move.problem === 'refused';
        if (!refused && newest.time < move.before + SLACK) return;
        // Taken, and our books will show it: a node that leaves something out says nothing about what happened.
        if (!never && (await network.taken(move, newest))) return;
        const [over] = await sql`
          UPDATE moves SET over = ${refused && move.way === 'out' ? 'pool_short' : 'ran_out'}
          WHERE id = ${move.id} AND over IS NULL AND (sent_tx IS NULL) = ${never} RETURNING id`;
        if (over !== undefined && never) await letGo(this.app, move);
      } catch (err) {
        log.warn({ err: messageOf(err), move: move.id }, 'a move could not be read');
      }
    });
    const paid = await movesWhere(sql, sql`WHERE r.tx IS NOT NULL AND m.fee_wei IS NULL LIMIT 50`);
    await sideBySide(paid, async ({ id, run_tx: tx }) => {
      const fee = tx === null ? null : await network.fee(tx).catch(() => null);
      if (fee !== null) await sql`UPDATE moves SET fee_wei = ${fee.toString()} WHERE id = ${id}`;
    });
  }

  /** What is signed and decided, one after the other. Sending twice is harmless: our contract takes each number once. */
  private async send({ newest, final }: Head, still: Still): Promise<void> {
    const { app, runner } = this;
    const { sql, network } = app;
    const due = sql`now() - ${app.settings.env.SAVINGS_RETRY_SECONDS} * interval '1 second'`;
    // Only one address proves how it was made, and anybody may put it there.
    if (!(await network.isThere(network.savings)))
      await runner.submit(network.making(network.savingsPlace), { still, write: async () => true, fail: async () => undefined });

    const isDue = (move: MoveRow) =>
      move.before > newest.time &&
      (move.sent_at === null || Date.now() - move.sent_at.getTime() > app.settings.env.SAVINGS_RETRY_SECONDS * 1_000);
    const [outs, ins] = [
      (await this.open()).filter((m) => m.way === 'out' && isDue(m)),
      (await this.open()).filter((m) => m.way === 'in' && isDue(m)),
    ];
    // First what somebody may be waiting for.
    for (const move of outs) if (await this.may(move)) await this.sendMove(move, still);

    const plans = await sql<PlanRow[]>`SELECT * FROM plans WHERE signature IS NOT NULL AND (
        (stop_signature IS NOT NULL AND (stop_sent_at IS NULL OR stop_sent_at < ${due}))
        OR (off_at IS NULL AND for_dollars IS NOT NULL AND permit_until > ${newest.time} AND (allow_sent_at IS NULL OR allow_sent_at < ${due})))`;
    for (const plan of plans) {
      if (plan.stop_signature !== null) {
        const holds = async (at: Head['newest']) => (await network.lowest(plan.wallet, at)) > plan.number;
        if (await holds(newest)) {
          // Only once nothing can take it back. Until then the next rounds look again.
          if (await network.isThere(network.savings, final).then((there) => there && holds(final)))
            await sql`UPDATE plans SET stop_sent_at = 'infinity' WHERE id = ${plan.id}`;
        } else
          await runner.submit(
            { to: network.savings, data: stopCall(plan.wallet, plan.number, plan.stop_signature) },
            {
              still,
              write: async () => (await sql`UPDATE plans SET stop_sent_at = now() WHERE id = ${plan.id} RETURNING id`).length === 1,
              fail: async () => undefined,
            },
          );
        continue;
      }
      if (plan.for_dollars === null || plan.for_shares === null || !(await network.isThere(plan.pool))) continue;
      const holds = async (at: Head['newest']) =>
        (await network.isThere(plan.pool, at)) &&
        (await network.position(plan.pool, plan.wallet, at)).allowed &&
        (await network.mayTake(plan.wallet, at));
      if (await holds(newest)) {
        if (await holds(final)) await sql`UPDATE plans SET allow_sent_at = 'infinity' WHERE id = ${plan.id}`;
      } else if ((await heldFor(app, plan.user_id)) === null)
        await runner.submit(
          {
            to: network.savings,
            data: allowCall({
              person: plan.wallet,
              pool: plan.pool,
              deadline: plan.permit_until,
              forDollars: plan.for_dollars,
              forShares: plan.for_shares,
            }),
          },
          {
            still,
            write: async () => (await sql`UPDATE plans SET allow_sent_at = now() WHERE id = ${plan.id} RETURNING id`).length === 1,
            fail: async () => undefined,
          },
        );
    }
    for (const move of ins) if ((await promise(app, move)) && (await this.may(move))) await this.sendMove(move, still);
  }

  /** The last question before it goes out. One that somebody froze before that never happens; what the network has already nobody can call back. */
  private async may(move: MoveRow): Promise<boolean> {
    if (move.because !== 'level') return true;
    const held = await heldFor(this.app, move.user_id);
    if (held === 'frozen' && move.sent_tx === null) {
      const { sql } = this.app;
      const [over] = await sql`UPDATE moves SET over = 'frozen' WHERE id = ${move.id} AND over IS NULL AND sent_tx IS NULL RETURNING id`;
      if (over !== undefined) await letGo(this.app, move);
      if (move.way === 'in') await sql`UPDATE people SET over_since = NULL WHERE user_id = ${move.user_id}`;
    }
    return held === null;
  }

  private async sendMove(move: MoveRow, still: Still): Promise<void> {
    const { sql, network } = this.app;
    const [plan] = await sql<PlanRow[]>`SELECT * FROM plans WHERE id = ${move.plan_id}`;
    if (!plan || plan.signature === null) throw new Error('a move without a signed plan');
    const words = { plan: planOf(plan), signature: plan.signature, run: move.run, amount: BigInt(move.units), before: move.before };
    // Switched off, whatever the pool has is welcome. For a payment it is all that was asked for, or nothing.
    const all = { ...words, amount: move.because === 'off' ? 0n : words.amount };
    const data = move.way === 'in' ? putInCall(words) : move.everything ? bringAllCall(all) : bringBackCall(words);
    await this.runner.submit(
      { to: network.savings, data },
      {
        still,
        // Never into savings that were switched off a moment ago: this row says so before anything goes out.
        write: async (tx) =>
          (
            await sql`UPDATE moves m SET sent_tx = ${tx}, sent_at = now(), problem = NULL WHERE id = ${move.id} AND over IS NULL
              AND (way = 'out' OR EXISTS (SELECT 1 FROM plans p WHERE p.id = m.plan_id AND p.off_at IS NULL)) RETURNING id`
          ).length === 1,
        fail: (why) => sql`UPDATE moves SET problem = ${why} WHERE id = ${move.id} AND over IS NULL`,
      },
    );
  }
}

async function sideBySide<T>(all: readonly T[], work: (one: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < all.length; i += AT_ONCE) await Promise.all(all.slice(i, i + AT_ONCE).map(work));
}
