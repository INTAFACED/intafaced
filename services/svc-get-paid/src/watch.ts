import { setTimeout as sleep } from 'node:timers/promises';
import { feesFor, lowerHex, messageOf, Places, Refusal, type Noted, type NotedWaiting, type Pause } from '@intafaced/feature-kit';
import { keccak256, type Address, type Hex, type PrivateKeyAccount } from 'viem';
import { fund, letGo } from './address.js';
import { staleSeconds, type App } from './app.js';
import { ByHand } from './by-hand.js';
import type { Db } from './db.js';
import { Line } from './line.js';
import { saidNothing, type Head, type Network, type Trace } from './network.js';
import { inTheirAccount, isOverdue } from './people.js';
import { lies } from './purse.js';
import { paysOf } from './real-money.js';
import { dueAfter, isGone, termsOf, wholes, type PaymentRow } from './rows.js';
import { settle } from './settle.js';

/** The kill test stops the process here. Only a test sets it. */
export type StopPoint = 'written' | 'sent';
interface Call {
  readonly to: Address;
  readonly data: Hex;
}
/** How single payments are asked about: at which blocks, and with which time whatever nobody has used is written down. Null: none is confirmed yet. */
interface Look {
  readonly network: Network;
  readonly head: Head;
  readonly until: bigint | null;
}
/** Fails once this service doesn't have the turn to send any more. */
type Still = () => Promise<void>;
/** What is written down about it, before it goes out and afterwards. */
interface Steps {
  /** The same for each try of the same payment, and for nothing else. */
  readonly what: string;
  /** Where what waits for a block stands. */
  readonly places: Places;
  readonly still: Still;
  /** The last question before it goes, to whoever knows. False: it stays here. */
  readonly may: () => Promise<boolean>;
  /** False: it must not go out any more. */
  readonly write: (tx: Hex) => Promise<boolean>;
  /** It is with the network: it has just gone out, or it lies there already and offers enough. */
  readonly sent: () => PromiseLike<unknown>;
  /** It lies there already, so it isn't asked about again before its next turn. */
  readonly waits: () => PromiseLike<unknown>;
  readonly fail: (why: string) => Promise<void>;
}
class TurnLost extends Error {
  constructor() {
    super('another service of ours may be sending by now');
  }
}
/** Read side by side, so that one round stays short. */
const AT_ONCE = 100;
/** So many in one round, whoever waited longest first. Nobody can crowd out anybody by having a lot of them open. */
const A_ROUND = 1_000;
/** Of the addresses that money has still to come to, and of what nobody has signed. Anybody can open one for nothing, so they take no turn from whoever has paid. */
const EMPTY_A_ROUND = 200;
/** A round waits this long for what the node says about single payments, in milliseconds. What takes longer goes on beside it. */
const WAITS_MS = 4_000;

/**
 * Looks at the network again and again, writes down what it says, asks the judge, and sends what the judge lets go. Everything is read anew each time,
 * so a block that the network takes back takes with it what we said about it. Only what lies in a block that nothing can take back is for good.
 */
export class Watch {
  private going = true;
  private round: Promise<void> = Promise.resolve();
  private readonly stopAt: (point: StopPoint) => void;
  /** Whoever sends and isn't heard of for this long loses its turn, in milliseconds. */
  private readonly silence: number;
  /** What nothing can take back. */
  private readonly line: Line;
  private readonly byHand: ByHand;
  /** Payments are asked about together and shortly. One that got nothing is asked about alone, and then the node has its full time. */
  private readonly together: Network;
  private readonly alone: Network;
  constructor(
    private readonly app: App,
    private readonly relayer: PrivateKeyAccount | null,
    how: { stopAt?: ((point: StopPoint) => void) | undefined; silence?: number } = {},
  ) {
    this.stopAt = how.stopAt ?? (() => undefined);
    this.silence = how.silence ?? 120_000;
    this.line = new Line(app.network.headers);
    this.together = app.network.asking({ timeout: 3_000, retryCount: 0 });
    this.alone = app.network.asking({ together: false });
    this.byHand = new ByHand(app, this.alone);
  }

  start(): void {
    this.round = this.run();
  }
  async stop(): Promise<void> {
    this.going = false;
    await this.round;
    await Promise.all([...this.others.values(), ...this.late, this.following]);
  }
  private async run(): Promise<void> {
    const { app } = this;
    while (this.going) {
      try {
        await this.look();
      } catch (err) {
        app.log.warn({ err: messageOf(err) }, 'the network could not be read');
      }
      await sleep(app.settings.GET_PAID_POLL_MS);
    }
  }

  private readonly others = new Map<string, Promise<void>>();
  /** Beside the rounds and never in their way, one of each at a time: a node or a service that doesn't answer keeps nobody else from seeing the network. */
  private beside(wrong: string, work: () => Promise<void>): void {
    if (this.others.has(wrong)) return;
    const one = work().catch((err: unknown) => this.app.log.warn({ err: messageOf(err) }, wrong));
    this.others.set(
      wrong,
      one.finally(() => this.others.delete(wrong)),
    );
  }

  /** Raw network time from the last successful round, before taking the earlier reading. */
  private previousTime: bigint | null = null;

  /** One round. */
  async look(): Promise<void> {
    const { app } = this;
    app.promises?.round();
    this.beside('what became of the card payments could not be read', () => this.hearNoes());
    if (app.practice !== null) await this.keepTime();
    const newest = notBehind(app.head, await app.network.head());
    const asked = Date.now();
    if (app.practice === null && newest.time > BigInt(Math.floor(asked / 1000) + 120)) throw new Error('the network clock is ahead');
    // Receipts belong to their actual blocks. A deadline needs two readings,
    // including on startup. Keep the raw time so a later round can advance.
    const previous = this.previousTime;
    const time = previous !== null && newest.time > previous ? previous : newest.time;
    const read = await this.lookAtPayments(newest, previous === null ? null : time);
    const head = { ...read, time };
    this.beside('the founders’ day could not be read', () => app.gate.free(this.alone, read.final));
    this.previousTime = read.time;
    if (previous === null) return;
    app.head = head;
    app.sawAt = asked;
    // Right after our own payments up to this block are known, so none of them looks like somebody's own transfer.
    this.beside('what came by hand could not be read', () => this.byHand.look(read));
    await this.send(head);
  }

  /**
   * The owner of a shared card says no over there, and the till would say that somebody is paying until the time is over. What can't be asked stays as it
   * was: only an answer makes it a no.
   */
  private async hearNoes(): Promise<void> {
    const { sql, spends } = this.app;
    if (!spends) return;
    const open = await sql<{ id: string }[]>`
      SELECT id FROM payments WHERE wallet_card AND kind = 'pay' AND declined_at IS NULL AND outcome IS NULL AND seen IS NULL AND dead_at IS NULL
      ORDER BY created_at DESC LIMIT 50`;
    const said = await Promise.all(
      open.map(async ({ id }) => ((await spends.seen({ id }).catch(() => null))?.spend.state === 'missed' ? [id] : [])),
    );
    const noes = said.flat();
    if (noes.length > 0) await sql`UPDATE payments SET declined_at = now() WHERE id IN ${sql(noes)} AND outcome IS NULL AND seen IS NULL`;
  }

  /** On the practice network time stands still while nothing happens. So whoever waits for a time or for a block that is final makes one. */
  private async keepTime(): Promise<void> {
    const { app } = this;
    const now = Math.floor(Date.now() / 1000);
    if (app.head !== null && app.head.time >= BigInt(now)) return;
    const [row] = await app.sql<{ due: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM payments WHERE outcome IS NULL AND (seen IS NOT NULL OR stop_signature IS NOT NULL
          OR ((signature IS NOT NULL OR agreed) AND NOT waits AND (was_sent OR wallet_card OR (dead_at IS NULL AND stop_asked_at IS NULL)) AND valid_after < ${now})))
        OR EXISTS (SELECT 1 FROM members m JOIN offers o ON o.id = m.offer_id WHERE o.every = 'minute' AND m.seat IN ('asked', 'in')) AS due`;
    if (row?.due || app.head === null) await app.network.makeBlock();
  }

  /** `until`: the time that whatever nobody has used by now is written down with. Null: no second reading has confirmed one yet. */
  private async lookAtPayments(newest: Head, until: bigint | null): Promise<Head> {
    const { sql } = this.app;
    // `yes`: somebody has signed it or it was seen. The others are looked at too: whoever opened it has the words, and can send the payment without us.
    const openOnes = (yes: boolean, most: number) => sql<PaymentRow[]>`
      UPDATE payments SET looked_at = now() WHERE id IN (
        SELECT id FROM payments WHERE outcome IS NULL AND how = 'wallet' AND hand_tx IS NULL AND NOT waits AND (valid_after < ${newest.time} OR stop_signature IS NOT NULL OR seen IS NOT NULL)
          AND (signature IS NOT NULL OR agreed OR seen IS NOT NULL OR undone_at IS NOT NULL) = ${yes}
        ORDER BY looked_at NULLS FIRST, id LIMIT ${most}) AND outcome IS NULL RETURNING *`;
    const open = [...(await openOnes(true, A_ROUND)), ...(await openOnes(false, EMPTY_A_ROUND))];
    // What nobody signed here is looked at once more, when its time is over: then it is written down as gone.
    const empty = await sql<PaymentRow[]>`
      UPDATE payments SET looked_at = now() WHERE id IN (
        SELECT id FROM payments WHERE waits AND n = 1 AND outcome IS NULL AND (signature IS NOT NULL OR valid_before <= ${newest.final.time})
        ORDER BY looked_at NULLS FIRST, id LIMIT ${EMPTY_A_ROUND}) AND outcome IS NULL RETURNING *`;
    // The months after it go only once its money has come. Without that each ends when its own time is over, stopped or not.
    const later = await sql<PaymentRow[]>`
      UPDATE payments SET looked_at = now() WHERE id IN (
        SELECT id FROM payments WHERE waits AND n > 1 AND signature IS NOT NULL AND outcome IS NULL AND valid_before <= ${newest.final.time}
        ORDER BY looked_at NULLS FIRST, id LIMIT ${EMPTY_A_ROUND}) AND outcome IS NULL RETURNING *`;
    // What the seller took from their wallet has no number at the token: the transfer itself is looked for.
    const hands = await sql<PaymentRow[]>`
      UPDATE payments SET looked_at = now() WHERE id IN (
        SELECT id FROM payments WHERE outcome IS NULL AND hand_tx IS NOT NULL ORDER BY looked_at NULLS FIRST, id LIMIT ${EMPTY_A_ROUND}) AND outcome IS NULL RETURNING *`;
    const all = [...open, ...empty, ...later];
    const head = await this.prove([...all, ...hands], newest);
    const rows = [...hands, ...all].filter((p) => !this.asked.has(p.id));
    const byId = new Map(rows.map((p) => [p.id, p]));
    for (const id of this.quiet) if (!byId.has(id) && !this.asked.has(id)) this.quiet.delete(id);
    const places = AT_ONCE - [...this.quiet].filter((id) => this.asked.has(id)).length;
    const quiet = [...this.quiet].flatMap((id) => byId.get(id) ?? []).slice(0, places);
    for (const p of quiet) void this.ask([p], { network: this.alone, head, until });
    const company = rows.filter((p) => !this.quiet.has(p.id));
    const isOver = new AbortController();
    const waits = sleep(WAITS_MS, undefined, { signal: isOver.signal }).catch(() => undefined);
    await Promise.race([this.ask(company, { network: this.together, head, until }), waits]);
    isOver.abort();
    return head;
  }
  /** Being asked about right now. Nobody asks a second time meanwhile: of two answers the older one could come last. */
  private readonly asked = new Set<string>();
  /** These got nothing the last time, whoever waited longest first. Perhaps only because of another one in the same request. */
  private readonly quiet = new Set<string>();
  /** What is still on its way, also of earlier rounds. */
  private readonly late = new Set<Promise<void>>();
  private ask(rows: readonly PaymentRow[], look: Look): Promise<void> {
    for (const p of rows) this.asked.add(p.id);
    const work = (async () => {
      for (let i = 0; i < rows.length && this.going; i += AT_ONCE) await this.askSome(rows.slice(i, i + AT_ONCE), look);
    })().finally(() => this.late.delete(work));
    this.late.add(work);
    return work;
  }
  private async askSome(some: readonly PaymentRow[], look: Look): Promise<void> {
    const { sql, log } = this.app;
    const { until } = look;
    const unused: string[] = [];
    const one = async (p: PaymentRow) => {
      try {
        if (p.hand_tx !== null) await this.lookAtHand(p, look);
        else await this.lookAt(p, look, () => unused.push(p.id));
        this.quiet.delete(p.id);
      } catch (err) {
        // The others go on. This one stays as it was, and nothing about it is said to be over.
        log.warn({ err: messageOf(err), payment: p.id }, 'a payment could not be read');
        this.quiet.delete(p.id);
        if (saidNothing(err)) this.quiet.add(p.id);
      }
    };
    try {
      await Promise.all(some.map(one));
      if (until !== null && unused.length > 0)
        await sql`UPDATE payments SET unused_at = ${until} WHERE id IN ${sql(unused)} AND outcome IS NULL`;
    } catch (err) {
      log.warn({ err: messageOf(err) }, 'what the network said could not be written down');
    } finally {
      for (const p of some) this.asked.delete(p.id);
    }
  }
  /** Writes down what the network says about one payment. `isUnused`: nobody had used it up to this block, whatever can't be said about it after that. */
  private async lookAt(p: PaymentRow, { network, head }: Look, isUnused: () => void): Promise<void> {
    const { sql } = this.app;
    const now = await network.paymentAt(termsOf(p), head);
    if (p.waits && p.n === 1 && p.signature !== null) await this.lookForMoney(p, { head, came: now?.is === 'paid' });
    if (now === null) {
      // Seen, and its block still stands: whoever says this is behind.
      if (p.seen_block !== null && (await network.headers(p.seen_block, p.seen_block))[0]?.hash === p.seen_block_hash) return;
      isUnused();
      // Unused in a block that nothing can take back, and too late for any that comes after it.
      // One that was signed waits for the judge's word on whose fault it is that it never went (`dueNow`), and only then is it gone.
      const isJudged = p.kind !== 'pay' || p.signature === null || (p.dead_at ?? p.stop_asked_at) !== null;
      const never = isJudged && p.valid_before <= head.final.time && (await network.isUnused(termsOf(p), head.final.hash));
      const outcome = never ? (p.stop_asked_at === null ? 'missed' : 'stopped') : null;
      if (p.seen !== null || outcome !== null)
        await sql`
          UPDATE payments SET seen = NULL, seen_units = NULL, seen_at = NULL, seen_tx = NULL, seen_block = NULL, seen_block_hash = NULL, sent_at = NULL,
            was_sent = was_sent OR coalesce(seen = 'paid', false), undone_at = CASE WHEN seen = 'paid' THEN now() ELSE undone_at END,
            outcome = ${outcome} WHERE id = ${p.id} AND outcome IS NULL`;
      if (outcome !== null) await this.neverCame(p, outcome);
      return;
    }
    const { is, trace, units, time, owner } = now;
    const outcome = p.seen === is && this.forGood(p, trace) ? is : null;
    if (p.seen !== is || p.seen_block_hash !== trace.blockHash || outcome !== null)
      await sql`
        UPDATE payments SET seen = ${is}, seen_units = ${units === null ? null : units.toString()}, seen_at = ${time}, seen_tx = ${trace.tx},
          seen_block = ${trace.block}, seen_block_hash = ${trace.blockHash}, problem = NULL, short_since = NULL, outcome = ${outcome},
          back_to = ${owner === undefined ? sql`back_to` : owner},
          undone_at = CASE WHEN ${is === 'paid'} THEN NULL WHEN seen = 'paid' THEN now() ELSE undone_at END
        WHERE id = ${p.id} AND outcome IS NULL`;
    if (outcome !== null) await this.neverCame(p, outcome);
  }
  private async lookAtHand(p: PaymentRow, { network, head }: Look): Promise<void> {
    const { sql } = this.app;
    if (p.hand_tx === null) return;
    const { from, to } = termsOf(p);
    const now = await network.transferAt(p.hand_tx, { from, to, units: BigInt(p.units) });
    if (now !== null) {
      const outcome = p.seen === 'paid' && this.forGood(p, now) ? 'paid' : null;
      if (p.seen !== 'paid' || p.seen_block_hash !== now.blockHash || outcome !== null)
        await sql`
          UPDATE payments SET seen = 'paid', seen_units = units, seen_at = ${now.time}, seen_tx = ${now.tx}, seen_block = ${now.block},
            seen_block_hash = ${now.blockHash}, outcome = ${outcome}, undone_at = NULL WHERE id = ${p.id} AND outcome IS NULL`;
      return;
    }
    // Its block still stands: whoever says this is behind.
    if (p.seen_block !== null && p.seen_block > head.block) return;
    if (p.seen_block !== null && (await network.headers(p.seen_block, p.seen_block))[0]?.hash === p.seen_block_hash) return;
    // The network took it back. Once final blocks have gone past it, it is over: if it comes again, it is a new transfer to say something about.
    const isOver = p.undone_at !== null && p.undone_at.getTime() / 1000 < Number(head.final.time);
    await sql`
      UPDATE payments SET seen = NULL, seen_units = NULL, seen_at = NULL, seen_tx = NULL, seen_block = NULL, seen_block_hash = NULL,
        undone_at = coalesce(undone_at, now()), outcome = ${isOver ? 'missed' : null} WHERE id = ${p.id} AND outcome IS NULL`;
    if (isOver) await this.neverCame(p, 'missed');
  }
  /** What was to go back of it never will, so the seller's own money isn't kept for it any more. */
  private async neverCame(p: PaymentRow, outcome: NonNullable<PaymentRow['outcome']>): Promise<void> {
    if (p.kind !== 'pay' || !isGone({ outcome })) return;
    await this.app
      .sql`UPDATE payments SET dead_at = now() WHERE back_of = ${p.id} AND kind = 'back' AND outcome IS NULL AND seen IS NULL AND dead_at IS NULL`;
  }
  /** The first payment of a purchase whose money comes from an exchange. */
  private async lookForMoney(p: PaymentRow, { head, came }: { head: Head; came: boolean }): Promise<void> {
    const { from } = termsOf(p);
    if (came || (await this.app.network.balanceAt(from, head.hash)) >= BigInt(p.units))
      await fund(this.app, p.member_id, { at: await lies(this.app, from, head), came });
    if (!came && p.dead_at === null) await letGo(this.app, p.member_id);
  }
  /** Being followed right now: one way at a time, however many rounds it takes. */
  private following: Promise<unknown> | null = null;
  /**
   * Back to the oldest block that one of these waits for. Each final block is held to the one before it, whether or not anybody waits. Where they contradict
   * each other the round ends here. Where the node only keeps silent about one of them, the round goes on with the last final block that is proven: what came
   * is seen, and nothing new is said to be there for good.
   */
  private async prove(open: readonly PaymentRow[], head: Head): Promise<Head> {
    const { final } = head;
    const waits = open.flatMap((p) => (p.seen_block !== null && p.seen_block <= final.number ? [p.seen_block] : []));
    this.following ??= this.line
      .follow(
        final,
        waits.reduce((a, b) => (b < a ? b : a), final.number),
      )
      .then(
        () => null,
        (err: unknown) => err,
      )
      .finally(() => (this.following = null));
    const isOver = new AbortController();
    const wrong = await Promise.race([this.following, sleep(WAITS_MS, null, { signal: isOver.signal }).catch(() => null)]);
    isOver.abort();
    if (wrong !== null && !saidNothing(wrong)) throw wrong;
    if (this.line.at(final.number) === final.hash) return head;
    if (this.app.head === null) throw new Error('no final block could be read yet');
    return { ...head, final: this.app.head.final };
  }
  /** Seen the same way in an earlier round too, in a block that nothing can take back. */
  private forGood(was: { readonly seen_block_hash: Hex | null }, { block, blockHash }: Trace): boolean {
    return was.seen_block_hash === blockHash && this.line.at(block) === blockHash;
  }

  /**
   * One service at a time, whoever is first in this round. The lock goes with its connection, so one that dies lets go of it. Whoever has it says so on
   * that connection for as long as it sends, however slow the network is, and one that can't say it any more sends nothing: another one may have begun.
   */
  private async send(head: Head): Promise<void> {
    const { app, relayer } = this;
    // Whoever signed and never sent it loses the sale, whether or not anything here can send. It is free for the next one once that is final (`taken.ts`).
    await this.judgeLate(head);
    if (relayer === null) return;
    await this.takeOver(head);
    let work: Promise<void> | undefined;
    try {
      await app.sql.begin(async (tx) => {
        // The number is ours, from the settings.
        await tx.unsafe(`SET LOCAL idle_in_transaction_session_timeout = '${this.silence}ms'`);
        const [lock] = await tx<{ mine: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtextextended('get-paid:sending', 0)) AS mine`;
        if (lock?.mine) await (work = this.inTurn(tx, (still) => this.sendAll(head, relayer, still)));
      });
    } finally {
      // The lock can be gone before the work has noticed. The next round waits for it, so that one service never sends side by side with itself.
      await work?.catch(() => undefined);
    }
    app.sends = await this.howItGoes();
  }
  private tookOver = false;
  /**
   * What sellers signed while nobody here could send is ours to send from now on. It names its amount and its wallet, and the token takes its number once,
   * so one that the seller's own wallet has sent after all isn't paid twice.
   */
  private async takeOver(head: Head): Promise<void> {
    if (this.tookOver) return;
    await this.app.sql`
      UPDATE payments SET own_send = false
      WHERE kind = 'back' AND own_send AND signature IS NOT NULL AND outcome IS NULL AND seen IS NULL AND dead_at IS NULL AND valid_before > ${head.time}`;
    this.tookOver = true;
  }
  private async inTurn(tx: Db, work: (still: () => Promise<void>) => Promise<void>): Promise<void> {
    let lost = false;
    const still = async () => {
      if (!lost) await tx`SELECT 1`.catch(() => (lost = true));
      if (lost) throw new TurnLost();
    };
    const beat = setInterval(() => void still().catch(() => undefined), this.silence / 6);
    try {
      await work(still);
    } finally {
      clearInterval(beat);
    }
  }
  /** Whether what is signed goes out, as the last try of any of our services found it. A try that is long over says nothing about now. */
  private async howItGoes(): Promise<'on' | 'waiting'> {
    const { sql, settings } = this.app;
    const [last] = await sql<{ problem: string | null }[]>`
      SELECT problem FROM payments WHERE outcome IS NULL AND NOT own_send AND sent_at > now() - ${settings.GET_PAID_RETRY_SECONDS * 3 + 30} * interval '1 second'
        AND (problem IS NULL OR problem NOT IN ('paused', 'unasked'))
      ORDER BY sent_at DESC LIMIT 1`;
    return last?.problem === 'network' ? 'waiting' : 'on';
  }

  private async judgeLate(head: Head): Promise<void> {
    const { app } = this;
    const { sql } = app;
    // Whoever signed and wasn't charged in time is judged once, also where there is no group whose doorman would do it. Not before it was read since.
    const late = await sql<{ member_id: string }[]>`
      SELECT DISTINCT member_id FROM payments WHERE kind = 'pay' AND how = 'wallet' AND NOT waits AND (signature IS NOT NULL OR agreed) AND outcome IS NULL AND seen IS NULL
        AND dead_at IS NULL AND stop_asked_at IS NULL AND valid_before <= ${head.time} AND unused_at >= valid_before LIMIT 200`;
    if (late.length > 0) for (const whole of await wholes(sql, sql`m.id IN ${sql(late.map((w) => w.member_id))}`)) await settle(app, whole);
  }
  /** What the judge lets go now, and what somebody stopped. */
  private async dueNow(head: Head): Promise<PaymentRow[]> {
    const { app } = this;
    const { sql } = app;
    const due = sql`(p.sent_at IS NULL OR p.sent_at < now() - ${app.settings.GET_PAID_RETRY_SECONDS} * interval '1 second')`;
    const open = sql`p.outcome IS NULL AND p.seen IS NULL AND p.signature IS NOT NULL AND p.valid_before > ${head.time} AND ${due}`;
    const [stops, backs, rests, waiting] = await Promise.all([
      sql<PaymentRow[]>`SELECT p.* FROM payments p WHERE ${open} AND p.stop_signature IS NOT NULL ORDER BY p.signed_at LIMIT 50`,
      // Money goes back once the payment it came with can't be undone any more.
      sql<PaymentRow[]>`
        SELECT p.* FROM payments p JOIN payments pay ON pay.id = p.back_of
        WHERE ${open} AND p.kind = 'back' AND NOT p.own_send AND NOT p.asks AND p.stop_asked_at IS NULL AND p.dead_at IS NULL AND pay.outcome = 'paid' ORDER BY p.signed_at LIMIT 50`,
      sql<PaymentRow[]>`SELECT p.* FROM payments p WHERE ${open} AND p.kind = 'rest' AND p.dead_at IS NULL ORDER BY p.signed_at LIMIT 50`,
      sql<{ member_id: string }[]>`
        SELECT p.member_id FROM payments p WHERE ${open} AND p.kind = 'pay' AND NOT p.own_send AND NOT p.waits AND NOT p.asks AND p.skipped_at IS NULL AND p.stop_asked_at IS NULL AND p.dead_at IS NULL AND p.valid_after < ${head.time}
        GROUP BY p.member_id ORDER BY min(p.looked_at) NULLS FIRST, p.member_id LIMIT 200`,
    ]);
    const pays: PaymentRow[] = [];
    if (waiting.length > 0) {
      const ids = new Set(
        (
          await sql<
            { id: string }[]
          >`SELECT p.id FROM payments p WHERE ${open} AND NOT p.asks AND NOT p.own_send AND p.member_id IN ${sql(waiting.map((w) => w.member_id))}`
        ).map((r) => r.id),
      );
      for (const whole of await wholes(sql, sql`m.id IN ${sql(waiting.map((w) => w.member_id))}`)) {
        const { send } = await settle(app, whole);
        pays.push(...whole.payments.filter((p) => send.has(p.id) && ids.has(p.id)));
      }
    }
    return [...stops, ...backs, ...pays, ...rests];
  }

  /**
   * Sends what is due, one after the other. Sending twice is harmless: the token takes each number once, so the worst that a crash at any point costs is
   * a fee.
   */
  private async sendAll(head: Head, relayer: PrivateKeyAccount, still: Still): Promise<void> {
    const { sql, network } = this.app;
    const free = this.asksOnce(head);
    const us = lowerHex(relayer.address);
    const done = await network.client
      .getTransactionCount({ address: relayer.address, blockHash: head.final.hash, requireCanonical: true })
      .catch(() => null);
    // Nothing is forgotten while nobody can say how many of ours stand in blocks that nothing can take back.
    if (done !== null) await sql`DELETE FROM handed WHERE relayer = ${us} AND nonce < ${done}`;
    const places = new Places(
      network.client,
      relayer.address,
      () => sql<Noted[]>`SELECT tx, nonce::int AS number, what, asked_at AS at FROM handed WHERE relayer = ${us}`,
    );
    for (const p of await this.dueNow(head)) {
      const stops = p.stop_signature;
      const data =
        stops !== null ? network.stopCall(termsOf(p), stops) : p.signature === null ? null : network.payCall(termsOf(p), p.signature);
      if (data === null) continue;
      const known = p.short_since;
      await this.submit(
        relayer,
        { to: network.at.token, data },
        {
          // Whoever stops it stops this one: its place goes to the stop.
          what: `payment:${p.id}`,
          places,
          still,
          // What somebody takes back goes in any case: it keeps their money where it is.
          may: async () => stops !== null || ((await free(p)) && (await this.isOpen(p))),
          /**
           * This row has the last word before anything goes out: never one that was stopped a moment ago, never at a price that has just been signed
           * anew, and never for somebody who went out of the group since the judge looked, or of whom the chat hasn't said for a while that they are in it.
           */
          write: async (tx) =>
            (
              await sql`
                UPDATE payments SET sent_tx = ${tx}, sent_at = now(), was_sent = was_sent OR ${stops === null} WHERE id = ${p.id} AND outcome IS NULL AND (stop_asked_at IS NOT NULL) = ${stops !== null}
                  AND (${stops !== null} OR (dead_at IS NULL AND skipped_at IS NULL AND NOT waits AND NOT asks AND units = ${p.units} AND (kind <> 'pay' OR EXISTS (
                    SELECT 1 FROM members m JOIN offers o ON o.id = m.offer_id
                    WHERE m.id = member_id AND m.stop_asked_at IS NULL AND o.state <> 'ended' AND (o.group_id IS NULL
                        OR (m.seat = 'in' AND m.chat_asked_at > now() - ${2 * staleSeconds(this.app)} * interval '1 second'))))))
                RETURNING id`
            ).length === 1,
          waits: () => sql`UPDATE payments SET sent_at = now() WHERE id = ${p.id} AND outcome IS NULL`,
          sent: () => sql`UPDATE payments SET problem = NULL, short_since = NULL WHERE id = ${p.id} AND outcome IS NULL`,
          fail: async (why) => {
            // Written down first: the network that didn't take it may not say either what there is.
            await sql`UPDATE payments SET sent_at = now(), problem = ${why} WHERE id = ${p.id} AND outcome IS NULL`;
            if (stops !== null || why !== 'refused') return;
            // Their money can be gone because this very payment took it. Then they aren't short, and nobody asks them for more.
            const isTaken = async () => !(await network.isUnused(termsOf(p), (await network.newest()).hash).catch(() => true));
            const short = (await network.balance(termsOf(p).from)) < BigInt(p.units) && !(await isTaken());
            await sql`
              UPDATE payments SET problem = ${short ? 'money' : why}, short_since = ${short ? (known ?? head.time) : null} WHERE id = ${p.id} AND outcome IS NULL`;
          },
        },
      );
    }
    /**
     * One that was stopped, skipped or came too late, and offers less than the network asks for: nobody will raise it, and every payment of ours waits behind
     * it. So its place goes to something that does nothing. Twice as long as between two tries: then nobody tries it any more.
     */
    for (const one of await places.forsaken(new Date(Date.now() - this.app.settings.GET_PAID_RETRY_SECONDS * 2_000)))
      await this.submit(
        relayer,
        { to: us, data: '0x' },
        {
          what: `nothing:${one.number}`,
          places,
          still,
          may: async () => true,
          write: async () => true,
          waits: async () => undefined,
          sent: async () => undefined,
          fail: async () => undefined,
        },
        one,
      );
  }

  /**
   * Nothing leaves somebody while their account is frozen, and nothing that was due by then goes by itself once it is open again: whoever got in may have
   * signed it. They are asked for right before it goes, each time. When nobody can say it, it waits, and so do the others of this round (`unasked`): that is
   * never called a wallet that is short. What comes to them comes all the same.
   */
  private asksOnce(head: Head): (p: PaymentRow) => Promise<boolean> {
    const { sql, freeze, stop, log } = this.app;
    let silent = false;
    let halted = false;
    return async (p) => {
      let pauses: readonly Pause[] | null = null;
      if (!silent)
        pauses = await this.payersOf(p)
          .then((all) => Promise.all(all.map((id) => freeze.paused(id))))
          .catch((err: unknown) => {
            silent = true;
            log.warn({ err: messageOf(err) }, 'nobody says whether an account is frozen');
            return null;
          });
      const due = sinceWhen(p, head);
      if (pauses?.some((pause) => isOverdue(pause, due))) {
        await this.skip(p);
        return false;
      }
      // What is left at an address goes back to whoever sent it there. That pays nobody, so a stop for everybody doesn't hold it.
      if (pauses !== null && (p.kind === 'rest' || !(halted ||= await stop.stopped()))) return true;
      await sql`UPDATE payments SET sent_at = now(), problem = 'unasked' WHERE id = ${p.id} AND outcome IS NULL AND seen IS NULL`;
      return false;
    };
  }
  /** With real money the founders have the last word, whatever it is that leaves. It is counted right before. On Base there is no sender of ours (`env.ts`). */
  private async isOpen(p: PaymentRow): Promise<boolean> {
    try {
      await this.app.gate.take(paysOf(p));
      return true;
    } catch (err) {
      if (!(err instanceof Refusal)) throw err;
      await this.app.sql`UPDATE payments SET sent_at = now(), problem = 'paused' WHERE id = ${p.id} AND outcome IS NULL AND seen IS NULL`;
      return false;
    }
  }
  /**
   * A month waits for a new yes, and what was signed for it stays written down, because the token would still take it. What was to go back, or on from an
   * address, is given up: it is asked for again as something new.
   */
  private async skip(p: PaymentRow): Promise<void> {
    const { sql } = this.app;
    // They may have said yes to it again since we looked. The database keeps that moment finer than what was read of it.
    const same = sql`id = ${p.id} AND date_trunc('milliseconds', signed_at) IS NOT DISTINCT FROM ${p.signed_at} AND outcome IS NULL AND seen IS NULL AND stop_asked_at IS NULL`;
    if (p.kind === 'pay') await sql`UPDATE payments SET skipped_at = now(), problem = NULL, short_since = NULL WHERE ${same}`;
    else
      await sql`
        UPDATE payments SET dead_at = now(), no_code = 'money.frozen', problem = NULL, short_since = NULL,
          signature = CASE WHEN was_sent THEN signature END WHERE ${same}`;
  }
  /** The accounts whose money it is. Somebody who didn't sign in can have one all the same, by their wallet. None: only the wallet itself can say no. */
  private async payersOf(p: PaymentRow): Promise<readonly string[]> {
    if (p.kind === 'back') return [p.owner];
    const [row] = await this.app.sql<{ user_id: string | null }[]>`SELECT user_id FROM members WHERE id = ${p.member_id}`;
    if (row?.user_id != null) return [row.user_id];
    const { from } = termsOf(p);
    const owners = await this.app.wallets.ownersOf(from);
    await inTheirAccount(this.app, from, owners);
    return owners;
  }

  /**
   * Written down before it goes out. Whatever becomes of it, the next rounds ask the network and not our memory. What lies there already isn't sent again
   * behind itself: it waits, or takes its own place once more with a higher fee. Of the two the network can only ever take one.
   */
  private async submit(
    relayer: PrivateKeyAccount,
    call: Call,
    { what, places, still, may, write, waits, sent, fail }: Steps,
    instead?: NotedWaiting,
  ): Promise<void> {
    const { app } = this;
    const { client, at } = app.network;
    await still();
    try {
      const its = instead === undefined ? await places.of(what, call) : { one: instead, gives: true };
      const there = its?.one ?? null;
      const [gas, fees, nonce] = await Promise.all([
        // By the last block, for one that waits: what the network would do next has that very payment in it already, and would refuse it a second time.
        client.estimateGas({ account: relayer.address, ...call, ...(there === null ? {} : { blockTag: 'latest' as const }) }),
        client.estimateFeesPerGas(),
        there?.number ?? client.getTransactionCount({ address: relayer.address, blockTag: 'pending' }),
      ]);
      const raw = await relayer.signTransaction({
        type: 'eip1559',
        chainId: at.chainId,
        to: call.to,
        data: call.data,
        nonce,
        gas: (gas * 3n) / 2n,
        ...feesFor(fees, there),
      });
      if (!(await may())) return;
      if (its?.gives === false) {
        await app.sql`UPDATE handed SET asked_at = now() WHERE tx = ${its.one.tx}`;
        await waits();
        await sent();
        return;
      }
      // The network may have been slow to answer, and whoever has the turn by now takes the same number.
      await still();
      const tx = keccak256(raw);
      await app.sql`INSERT INTO handed (tx, relayer, nonce, what) VALUES (${tx}, ${lowerHex(relayer.address)}, ${nonce}, ${what})
        ON CONFLICT (tx) DO UPDATE SET asked_at = now()`;
      if (!(await write(tx))) return;
      this.stopAt('written');
      await client.sendRawTransaction({ serializedTransaction: raw });
      this.stopAt('sent');
      // Only now is a trouble of before over.
      await sent();
    } catch (err) {
      if (err instanceof TurnLost) throw err;
      const refused = /revert/i.test(messageOf(err));
      if (refused) places.letGo(what);
      // It is tried again soon, so its place stays its own.
      else await app.sql`UPDATE handed SET asked_at = now() WHERE what = ${what}`.catch(() => undefined);
      app.log.warn({ err: messageOf(err).slice(0, 300) }, 'something could not be sent yet');
      await fail(refused ? 'refused' : 'network').catch(() => undefined);
    }
  }
}

/**
 * When it was due, by our clock: on its day, or when they said yes to it if that was later. A network whose clock runs ahead was there earlier than it says.
 * For what goes back, or on, it is the yes.
 */
function sinceWhen(p: PaymentRow, head: Head): Date {
  const due = dueAfter(p);
  const day = due === 0n ? 0 : Math.min(Number(due) * 1000, Date.now() - Number(head.time - due) * 1000);
  return new Date(Math.max(p.signed_at?.getTime() ?? 0, day));
}
/**
 * Another node can answer this time, and be behind. Then it says nothing about now: whoever's next payment is due stays due, and what is there stays there.
 * The network itself is never behind for long. A branch that takes another one's place is as long, and brings its own time.
 */
export function notBehind(was: Head | null, now: Head): Head {
  if (was === null) return now;
  if (now.block < was.block) throw new Error('the node that answered is behind');
  return now.final.number < was.final.number ? { ...now, final: was.final } : now;
}
