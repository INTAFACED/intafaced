import { messageOf } from '@intafaced/feature-kit';
import { allowCall, bringAllCall, bringBackCall, putInCall, stopCall } from '@intafaced/savings-pool';
import type { App } from './app.js';
import { count, countedTo } from './book.js';
import { movesWhere, planOf, type MoveRow, type PersonRow, type PlanRow } from './db.js';
import { heldFor } from './held.js';
import { carry, hold, letGo, level, promise, waitsAnew } from './moves.js';
import type { Head } from './network.js';
import type { Practice } from './practice.js';
import { inTurn, type Sender, type Still } from './sender.js';

/** Side by side, so that one round stays short, and few enough for our connections. */
const AT_ONCE = 8;
/** Two blocks may differ by a little in what time they say. */
const SLACK = 15n;
/** What went out so soon after it was decided went out for the first time. */
const FIRST_MS = 10_000;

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
    app.log.info('step count');
    await count(app);
    app.log.info('step counted');
    app.sawAt = asked;
    const head = await countedTo(app.sql);
    if (head === null) return;
    // Beside the rest: when nobody answers there, what comes out comes out all the same.
    await carry(app).catch((err: unknown) => app.log.warn({ err: messageOf(err) }, 'what we had promised could not be told'));
    app.log.info('step end');
    await this.end(head);
    app.log.info('step level');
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
    app.log.info('step send');
    await inTurn(app, 'sending', (still) => this.send(head, still));
    app.log.info('step sent');
    if (this.practice !== null) {
      const { practice } = this;
      this.tending ??= inTurn(app, 'practice', () => practice.tend())
        .catch((err: unknown) => app.log.warn({ err: messageOf(err) }, 'the practice pools could not be looked after'))
        .finally(() => (this.tending = undefined));
    }
  }

  /** `given up`: with those that we don't send any more, and that the network could still take. */
  private open = (which?: 'given up'): Promise<readonly MoveRow[]> => {
    const { sql } = this.app;
    return movesWhere(
      sql,
      sql`WHERE m.over IS NULL AND r.run IS NULL ${which === undefined ? sql`AND m.gave_up IS NULL` : sql``} ORDER BY m.way = 'in', m.created_at LIMIT 1000`,
    );
  };

  /** What can't happen any more is over, and what did happen gets its fee. */
  private async end(head: Head): Promise<void> {
    const { sql, network, log } = this.app;
    await sideBySide(await this.open('given up'), async (move) => {
      try {
        await (move.sent_tx === null ? this.endUnsent(move, head) : this.endSent(move, head));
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

  /** Nobody ever had it, so our own word that it is over is enough. */
  private async endUnsent(move: MoveRow, { newest }: Head): Promise<void> {
    const refused = move.problem === 'refused';
    if (!refused && newest.time < move.before + SLACK) return;
    const [over] = await this.app.sql`
      UPDATE moves SET over = ${refused && move.way === 'out' ? 'pool_short' : 'ran_out'}
      WHERE id = ${move.id} AND over IS NULL AND sent_tx IS NULL RETURNING id`;
    if (over !== undefined) await letGo(this.app, move);
  }
  /**
   * The network has had it. It is over once a block that nothing can take back is past its time and doesn't have it: the newest one can be wrong about the
   * time, and can be replaced. Whoever waits hears earlier that it won't come: then we give it up, and what comes out next takes its number.
   */
  private async endSent(move: MoveRow, { newest, final }: Head): Promise<void> {
    const { sql, network } = this.app;
    // Taken, and our books will show it: a node that leaves something out says nothing about what happened.
    if (await network.taken(move, newest)) return;
    const isShort = move.way === 'out' && move.problem === 'refused';
    const why = isShort ? 'pool_short' : 'ran_out';
    if (final.time >= move.before && !(await network.taken(move, final)))
      await sql`UPDATE moves SET over = COALESCE(gave_up, ${why}) WHERE id = ${move.id} AND over IS NULL`;
    else if (move.gave_up !== null) return;
    else if (isShort || newest.time >= move.before + SLACK)
      await sql`UPDATE moves SET gave_up = ${why} WHERE id = ${move.id} AND over IS NULL AND gave_up IS NULL AND sent_tx = ${move.sent_tx}`;
    // It failed in its block. The first time we look at once why, because somebody may be waiting for it.
    else if (
      move.sent_tx !== null &&
      move.sent_at !== null &&
      move.sent_at.getTime() - move.created_at.getTime() < FIRST_MS &&
      (await network.failed(move.sent_tx))
    )
      await sql`UPDATE moves SET sent_at = NULL WHERE id = ${move.id} AND over IS NULL AND sent_tx = ${move.sent_tx}`;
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
    const open = await this.open();
    // Asked in each round, so that what hangs while they are held doesn't go once they aren't.
    for (const move of open) if (!isDue(move)) await this.may(move);
    const [outs, ins] = (['out', 'in'] as const).map((way) => open.filter((move) => move.way === way && isDue(move)));
    // First what somebody may be waiting for.
    for (const move of outs ?? []) if (await this.may(move)) await this.sendMove(move, still);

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
      } else if (await this.isOpen(plan.user_id))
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
            last: async () => {
              if (await this.isOpen(plan.user_id)) return true;
              await sql`UPDATE plans SET allow_sent_at = ${plan.allow_sent_at} WHERE id = ${plan.id}`;
              return false;
            },
            fail: async () => undefined,
          },
        );
    }
    // Asked before anything is laid aside for it.
    for (const move of ins ?? []) if ((await this.may(move)) && (await promise(app, move))) await this.sendMove(move, still);
  }

  private async isOpen(userId: string): Promise<boolean> {
    const held = await heldFor(this.app, userId);
    if (held !== null) await waitsAnew(this.app.sql, userId);
    return held === null;
  }
  /** Whether it may go. One that is held now never goes, also not once they aren't held any more. */
  private async may(move: MoveRow): Promise<boolean> {
    if (move.because !== 'level') return true;
    const held = await heldFor(this.app, move.user_id);
    if (held !== null) await hold(this.app, move, held);
    return held === null;
  }

  private async sendMove(move: MoveRow, still: Still): Promise<void> {
    const { sql, network } = this.app;
    const [plan] = await sql<PlanRow[]>`SELECT * FROM plans WHERE id = ${move.plan_id}`;
    if (!plan || plan.signature === null) throw new Error('a move without a signed plan');
    const [units, least] = [BigInt(move.units), BigInt(move.least)];
    const words = { plan: planOf(plan), signature: plan.signature, run: move.run, amount: units, before: move.before };
    // What the pool has now can be less than when it was decided. The payment comes first, and what stays ready is what is left of it.
    const paysNow = async (): Promise<bigint> => (await network.position(plan.pool, plan.wallet, await network.newest())).pays;
    const amountNow = async (): Promise<bigint> => {
      const pays = await paysNow();
      return pays < units && pays >= least ? pays : units;
    };
    // Switched off, whatever the pool has is welcome.
    const data =
      move.way === 'in'
        ? putInCall(words)
        : move.everything
          ? bringAllCall({ ...words, amount: least })
          : bringBackCall({ ...words, amount: least < units ? await amountNow() : units });
    await this.runner.submit(
      { to: network.savings, data },
      {
        still,
        // Never into savings that were switched off a moment ago: this row says so before anything goes out.
        write: async (tx) =>
          (
            await sql`UPDATE moves m SET sent_tx = ${tx}, sent_at = now(), problem = NULL WHERE id = ${move.id} AND over IS NULL AND gave_up IS NULL
              AND (way = 'out' OR EXISTS (SELECT 1 FROM plans p WHERE p.id = m.plan_id AND p.off_at IS NULL)) RETURNING id`
          ).length === 1,
        // A freeze that comes later than this finds it handed to the network, or as good as: nothing lies between the answer and the sending.
        last: async () => {
          if (move.because !== 'level') return true;
          const held = await heldFor(this.app, move.user_id);
          if (held === null) return true;
          await sql`UPDATE moves SET sent_tx = ${move.sent_tx}, sent_at = ${move.sent_at} WHERE id = ${move.id}`;
          await hold(this.app, move, held);
          return false;
        },
        fail: async (why) => {
          // It has happened, and our books will show it. Or the pool has less than we asked for and enough for the payment: the next round asks for that.
          const isLater =
            why === 'refused' &&
            (await network
              .taken(move, await network.newest())
              .then(async (is) => is || (move.because === 'payment' && (await paysNow()) >= least))
              .catch(() => true));
          await sql`UPDATE moves SET problem = ${isLater ? 'network' : why} WHERE id = ${move.id} AND over IS NULL`;
        },
      },
    );
  }
}

async function sideBySide<T>(all: readonly T[], work: (one: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < all.length; i += AT_ONCE) await Promise.all(all.slice(i, i + AT_ONCE).map(work));
}
