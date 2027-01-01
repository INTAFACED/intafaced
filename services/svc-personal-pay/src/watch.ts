import { setTimeout as sleep } from 'node:timers/promises';
import { lowerHex, messageOf, type Pause } from '@intafaced/feature-kit';
import { claimCall, giveBackCall, openCall, takeBackCall } from '@intafaced/personal-pay-vault';
import type { PendingQuery, Row } from 'postgres';
import { keccak256, TransactionNotFoundError, type Address, type Hex, type PrivateKeyAccount } from 'viem';
import type { App } from './app.js';
import type { Db } from './db.js';
import { FROZEN, isOverdue, pauseNow, UNASKED } from './freeze.js';
import type { Head, Network, Terms, Trace } from './network.js';
import { FEE, linkTermsOf, termsOf, type LinkRow, type PaymentRow } from './rows.js';

/** The kill test stops the process here. Only a test sets it. */
export type StopPoint = 'written' | 'sent';
interface Call {
  readonly to: Address;
  readonly data: Hex;
}
/** `leaves`: with it somebody's money goes to somebody else, or on its way there. What stops that or brings it back doesn't. */
type LinkCall = Call & { readonly leaves: boolean };
/** Fails once this service doesn't have the turn to send any more. */
type Still = () => Promise<void>;
/** One of ours that the network has and that is in no block yet. All of ours stand in one line there, and nothing passes the one in front of it. */
interface Waiting extends Call {
  readonly tx: Hex;
  /** Its place: the network takes one for each number, and never a second. */
  readonly number: number;
  readonly most: bigint;
  readonly tip: bigint;
  /** It offers less than the network asks for now. */
  readonly tooLow: boolean;
  /** It or one in front of it is too low, so it doesn't get in. */
  readonly stuck: boolean;
  /** We know all that stand in front of it. */
  readonly known: boolean;
}
type Line = ReadonlyMap<Hex, Waiting>;
type Handed = Pick<PaymentRow, 'sent_tx' | 'before_tx'>;
/** The place that this very call has in the line, by either of the two that may hold it. Another call is never put there. */
const placeOf = (line: Line, { sent_tx, before_tx }: Handed, { to, data }: Call): Waiting | null =>
  [sent_tx, before_tx]
    .flatMap((tx) => (tx === null ? [] : (line.get(tx) ?? [])))
    .find((one) => one.data === data.toLowerCase() && one.to === to.toLowerCase()) ?? null;
/** What is written down about it, before it goes out and afterwards. */
interface Steps {
  /** Where it waits on the network already. Then it doesn't go out a second time behind itself. */
  readonly place: () => Promise<Waiting | null>;
  /** Somebody asked for a higher fee, for it or for one behind it. */
  readonly raise: boolean;
  /** It stays where it is. */
  readonly waits: (one: Waiting) => PromiseLike<unknown>;
  readonly still: Still;
  /** Whether it may go out at this very moment. If not, it has written down why. */
  readonly may: () => Promise<boolean>;
  /** False: it must not go out any more. */
  readonly write: (tx: Hex, before: Hex | null) => Promise<boolean>;
  /** The last question, once it is written down. It writes nothing. */
  readonly goes: () => Promise<boolean>;
  /** It never went out, so what `write` wrote is as it was before. */
  readonly unwrite: (tx: Hex) => PromiseLike<unknown>;
  readonly sent: () => PromiseLike<unknown>;
  readonly fail: (why: string) => Promise<void>;
}
/** Something that takes somebody's money out, for the moment before it goes. */
interface Leaving {
  /** Since when it could have gone. */
  readonly due: Date;
  /** What we handed in for it last. From then on anybody can hand it in too, until its time is over, so no node that doesn't know it proves anything. */
  readonly tx: Hex | null;
  /** We go on with what we had handed in once they are back. Only for what can't be told from here any more in another way. */
  readonly goesOn?: boolean;
  readonly say: (problem: string) => PromiseLike<unknown>;
  /** Drops the signature, so that nothing goes without a new yes. Nothing comes back when something else has happened to it meanwhile. */
  readonly keep: () => PromiseLike<readonly unknown[]>;
}
class TurnLost extends Error {
  constructor() {
    super('another service of ours may be sending by now');
  }
}
/** What a node asks for at least, before it lets one take the place of another, is a tenth more. */
const raised = (was: bigint): bigint => (was * 9n) / 8n + 1n;
const larger = (a: bigint, b: bigint): bigint => (a > b ? a : b);
/** Read side by side, so that one round stays short. */
const AT_ONCE = 100;

/**
 * Looks at the network again and again, writes down what it says, and sends what is signed. Everything is read anew each time, so a block that the
 * network takes back takes with it what we said about it. Only what lies in a block that nothing can take back is written down for good.
 */
export class Watch {
  private going = true;
  private telling: Promise<void> | undefined;
  /** The contract for links couldn't be made because of us or the network. */
  private stuck = false;
  private round: Promise<void> = Promise.resolve();
  private readonly stopAt: (point: StopPoint) => void;
  /** Whoever sends and isn't heard of for this long loses its turn, in milliseconds. */
  private readonly silence: number;
  constructor(
    private readonly app: App,
    private readonly relayer: PrivateKeyAccount | null,
    how: { stopAt?: ((point: StopPoint) => void) | undefined; silence?: number } = {},
  ) {
    this.stopAt = how.stopAt ?? (() => undefined);
    this.silence = how.silence ?? 120_000;
  }

  start(): void {
    this.round = this.run();
  }
  async stop(): Promise<void> {
    this.going = false;
    await this.round;
    await this.telling;
  }
  private async run(): Promise<void> {
    const { app } = this;
    while (this.going) {
      try {
        await this.look();
      } catch (err) {
        app.log.warn({ err: messageOf(err) }, 'the network could not be read');
      }
      await sleep(app.settings.PERSONAL_PAY_POLL_MS);
    }
  }

  /** One round. */
  async look(): Promise<void> {
    const { app } = this;
    const head = await app.network.head();
    const asked = Date.now();
    await this.lookAtPayments(head);
    await this.lookAtLinks(head);
    // Whoever has made the contract, everyone sees it.
    if (!app.links && (await app.network.hasVault())) [app.links, this.stuck] = [true, false];
    // Only once everything was read: until then nobody is told anything newer.
    app.head = head;
    app.sawAt = asked;
    // Beside it: when nobody answers there, what is signed goes out all the same.
    this.telling ??= app.promises?.round().finally(() => (this.telling = undefined));
    await this.send(head);
  }

  private async lookAtPayments(head: Head): Promise<void> {
    const { sql, network, log } = this.app;
    const open = await sql<PaymentRow[]>`SELECT * FROM payments WHERE outcome IS NULL ORDER BY NOT is_signed, created_at LIMIT 5000`;
    // Also what nobody has signed here: whoever pays has the words, and can send the payment without us.
    await sideBySide(open, async (p) => {
      try {
        const now = await network.paymentAt(termsOf(p), head);
        if (now === null) {
          // Unused in the newest block, and too late for any block that could still come.
          const isOver = await this.isOver(termsOf(p), p.valid_before, head);
          const outcome = isOver ? (p.stop_asked_at === null ? 'missed' : 'stopped') : null;
          if (p.seen !== null || outcome !== null)
            await sql`
              UPDATE payments SET seen = NULL, seen_tx = NULL, seen_block = NULL, seen_block_hash = NULL, sent_at = NULL, outcome = ${outcome}
              WHERE id = ${p.id} AND outcome IS NULL`;
          return;
        }
        const { is, trace } = now;
        const outcome = (await this.forGood(p, trace, { head, same: p.seen === is })) ? is : null;
        if (p.seen !== is || p.seen_block_hash !== trace.blockHash || outcome !== null)
          await sql`
            UPDATE payments SET seen = ${is}, seen_tx = ${trace.tx}, seen_block = ${trace.block}, seen_block_hash = ${trace.blockHash},
              problem = NULL, outcome = ${outcome} WHERE id = ${p.id} AND outcome IS NULL`;
      } catch (err) {
        // The others go on. This one stays as it was, and nothing about it is said to be over.
        log.warn({ err: messageOf(err), payment: p.id }, 'a payment could not be read');
      }
    });
  }
  /** Seen the same way in an earlier round too, in a block that nothing can take back. */
  private async forGood(
    was: { readonly seen_block_hash: Hex | null },
    trace: Trace,
    { head, same }: { head: Head; same: boolean },
  ): Promise<boolean> {
    return same && was.seen_block_hash === trace.blockHash && (await this.app.network.isFinal(trace, head));
  }
  /** Too late for any block that could still come, and its number unused in the last one that nothing can take back. */
  private async isOver(number: Pick<Terms, 'from' | 'nonce'>, before: bigint, head: Head): Promise<boolean> {
    if (before > head.finalTime) return false;
    if (await this.app.network.wasUnused(number, head)) return true;
    throw new Error('its number is used in a block that is final, and the newest block doesn’t show it');
  }

  private async lookAtLinks(head: Head): Promise<void> {
    const { sql, network, log } = this.app;
    const open = await sql<LinkRow[]>`SELECT * FROM links WHERE outcome IS NULL ORDER BY NOT is_signed, created_at LIMIT 5000`;
    await sideBySide(open, async (l) => {
      if (!this.app.links && l.put_in_before > head.finalTime) return;
      try {
        const { is, to, trace } = await network.linkAt({ sender: l.from_wallet, id: l.link_id }, head);
        if (is === 'none' || trace === null) {
          const outcome = (await this.isOver({ from: l.from_wallet, nonce: l.link_id }, l.put_in_before, head)) ? 'missed' : null;
          if (l.seen !== null || outcome !== null)
            await sql`UPDATE links SET seen = NULL, seen_to = NULL, seen_tx = NULL, seen_block = NULL, seen_block_hash = NULL, sent_at = NULL, outcome = ${outcome}
              WHERE id = ${l.id} AND outcome IS NULL`;
          return;
        }
        const outcome = is !== 'open' && (await this.forGood(l, trace, { head, same: l.seen === is })) ? is : null;
        if (l.seen !== is || l.seen_block_hash !== trace.blockHash || outcome !== null)
          await sql`
            UPDATE links SET seen = ${is}, seen_to = ${to}, seen_tx = ${trace.tx}, seen_block = ${trace.block}, seen_block_hash = ${trace.blockHash},
              collected_at = CASE WHEN ${is === 'collected'} THEN coalesce(collected_at, now()) END, problem = NULL, outcome = ${outcome}
            WHERE id = ${l.id} AND outcome IS NULL`;
      } catch (err) {
        log.warn({ err: messageOf(err), link: l.id }, 'a link could not be read');
      }
    });
  }

  /**
   * One service at a time, whoever is first in this round. The lock goes with its connection, so one that dies lets go of it. Whoever has it says so on
   * that connection for as long as it sends, however slow the network is, and one that can't say it any more sends nothing: another one may have begun.
   */
  private async send(head: Head): Promise<void> {
    const { app, relayer } = this;
    if (relayer === null) return;
    let work: Promise<void> | undefined;
    try {
      await app.sql.begin(async (tx) => {
        // The number is ours, from the settings.
        await tx.unsafe(`SET LOCAL idle_in_transaction_session_timeout = '${this.silence}ms'`);
        const [lock] = await tx<{ mine: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtextextended('personal-pay:sending', 0)) AS mine`;
        if (lock?.mine) await (work = this.inTurn(tx, (still) => this.sendAll(head, relayer, still)));
      });
    } finally {
      // The lock can be gone before the work has noticed. The next round waits for it, so that one service never sends side by side with itself.
      await work?.catch(() => undefined);
    }
    app.sends = await this.howItGoes();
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
  /**
   * Whether what is signed goes out, as the last try of any of our services found it. So one that isn't sending says what the one that is knows. A try
   * that is long over says nothing about now.
   */
  private async howItGoes(): Promise<'on' | 'waiting'> {
    const { sql, settings } = this.app;
    const tried = (table: 'payments' | 'links') =>
      sql`SELECT sent_at, problem FROM ${sql(table)} WHERE outcome IS NULL AND problem IS DISTINCT FROM ${FROZEN} AND sent_at > now() - ${settings.PERSONAL_PAY_RETRY_SECONDS * 3 + 30} * interval '1 second'`;
    const [last] = await sql<{ problem: string | null }[]>`
      SELECT problem FROM (${tried('payments')} UNION ALL ${tried('links')}) tried ORDER BY sent_at DESC LIMIT 1`;
    return this.stuck || last?.problem === 'network' || last?.problem === UNASKED ? 'waiting' : 'on';
  }
  /** What of ours waits on the network now, by what we wrote down when we handed it in. */
  private async line(relayer: PrivateKeyAccount, head: Head): Promise<Line> {
    const { sql, network } = this.app;
    const rows = await sql<Handed[]>`
      SELECT sent_tx, before_tx FROM payments WHERE outcome IS NULL AND seen IS NULL AND sent_tx IS NOT NULL
      UNION ALL SELECT sent_tx, before_tx FROM links WHERE outcome IS NULL AND sent_tx IS NOT NULL AND ${needsCall(sql, head)} LIMIT 500`;
    if (rows.length === 0) return new Map();
    const { client } = network;
    const count = (blockTag: 'latest' | 'pending') => client.getTransactionCount({ address: relayer.address, blockTag });
    const [next, end, block] = await Promise.all([count('latest'), count('pending'), client.getBlock({ blockTag: 'latest' })]);
    if (end <= next) return new Map();
    const hashes = [...new Set(rows.flatMap((r) => [r.sent_tx, r.before_tx]))].filter((tx) => tx !== null);
    const found = await Promise.all(
      hashes.map((hash) =>
        client.getTransaction({ hash }).catch((err: unknown) => {
          if (err instanceof TransactionNotFoundError) return null;
          throw err;
        }),
      ),
    );
    const fee = block.baseFeePerGas ?? 0n;
    const all = found.flatMap((one): Omit<Waiting, 'stuck' | 'known'>[] => {
      // Behind a gap it waits for one that is lost, and never gets in by itself.
      if (one === null || one.blockNumber !== null || one.to === null || one.nonce < next || one.nonce >= end) return [];
      const [most, tip] = [one.maxFeePerGas ?? one.gasPrice ?? 0n, one.maxPriorityFeePerGas ?? 0n];
      const to = lowerHex(one.to);
      return [{ tx: one.hash, number: one.nonce, to, data: lowerHex(one.input), most, tip, tooLow: most < fee + tip }];
    });
    return new Map(
      all.map((one) => {
        const upTo = all.filter((x) => x.number <= one.number);
        const known = new Set(upTo.map((x) => x.number)).size === one.number - next + 1;
        return [one.tx, { ...one, stuck: upTo.some((x) => x.tooLow), known }];
      }),
    );
  }
  /**
   * Sends what is signed, one after the other. Sending twice is harmless: the token takes each number once and the contract pays each link once, so the
   * worst that a crash at any point costs is a fee.
   */
  private async sendAll(head: Head, relayer: PrivateKeyAccount, still: Still): Promise<void> {
    const { app } = this;
    const { sql, network } = app;
    const retry = app.settings.PERSONAL_PAY_RETRY_SECONDS;
    const due = sql`(sent_at IS NULL OR sent_at < now() - ${retry} * interval '1 second')`;
    if (!app.links) await this.makeVault(relayer, still);
    // Read once in a round, and only when something that was handed in before is looked at again.
    let read: Promise<Line> | undefined;
    const line = () => (read ??= this.line(relayer, head));
    const placeIn = async (row: Handed, call: Call) => (row.sent_tx === null ? null : placeOf(await line(), row, call));
    // They go by either hash: of the last one the answer may have got lost, and then the one before still has the place.
    // While nobody knows, nothing is raised: each that waits finds out the same by itself, and is tried again.
    const first = (await this.inFront(line, due)) ?? [];
    const holdsUp = ({ sent_tx, before_tx }: Handed): boolean => [sent_tx, before_tx].some((tx) => tx !== null && first.includes(tx));
    const isFirst = sql`coalesce(sent_tx = ANY(${first}) OR before_tx = ANY(${first}), false)`;
    // Once nobody answers, nobody is asked again in this round, so that what may go out without asking isn't kept waiting.
    let silent = false;
    const ask = async (owner: string): Promise<Pause | null> => {
      const pause = silent ? null : await pauseNow(app, owner);
      silent = pause === null;
      return pause;
    };
    // Never frozen, or not since this could have gone: it goes, and again whenever the network lost it or didn't take it.
    const isFree = (pause: Pause, { due, tx, goesOn = false }: Leaving): boolean =>
      !isOverdue(pause, due) || (tx !== null && goesOn && !pause.now);
    const mayLeave = async (owner: string, one: Leaving): Promise<boolean> => {
      const pause = await ask(owner);
      if (pause === null) return (await one.say(UNASKED), false);
      if (isFree(pause, one)) return true;
      if (one.tx === null && (await one.keep()).length === 1) return false;
      // From here on they did freeze it after this could have gone, also when they are back by now (`pause.now` false). It may have left before that, and whoever
      // saw it can hand it in, also when it failed once. A new yes now could pay twice, so none is asked for: until its time is over it can still arrive.
      return !pause.now && one.goesOn === true ? true : (await one.say(FROZEN), false);
    };
    const stillFree = async (owner: string, one: Leaving): Promise<boolean> => {
      const pause = await ask(owner);
      return pause !== null && isFree(pause, one);
    };
    /** When a time on the network's clock was by ours. A clock that runs ahead was there earlier than it says, and one that stands still wasn't later. */
    const since = (time: bigint, signed: Date | null): Date =>
      new Date(Math.max(signed?.getTime() ?? 0, Math.min(Number(time) * 1000, Date.now() - Number(head.time - time) * 1000)));
    const payments = await sql<PaymentRow[]>`
      SELECT * FROM payments WHERE outcome IS NULL AND seen IS NULL AND (signature IS NOT NULL OR stop_signature IS NOT NULL) AND valid_before > ${head.time}
        AND (${due} OR hurried_at > sent_at OR ${isFirst})
        AND (stop_signature IS NOT NULL OR valid_after < ${head.time}) ORDER BY ${isFirst} DESC, signed_at LIMIT 50`;
    for (const p of payments) {
      const stops = p.stop_signature;
      const data =
        stops !== null ? network.stopCall(termsOf(p), stops) : p.signature === null ? null : network.payCall(termsOf(p), p.signature);
      if (data === null) continue;
      const say = (problem: string) =>
        sql`UPDATE payments SET sent_at = now(), problem = ${problem} WHERE id = ${p.id} AND outcome IS NULL AND (stop_asked_at IS NOT NULL) = ${stops !== null}`;
      const leaving: Leaving = {
        due: since(p.valid_after, p.signed_at ?? p.created_at),
        tx: p.sent_tx,
        say,
        keep: () => sql`
          UPDATE payments SET signature = NULL, signed_at = NULL, held_at = now(),
            kept_no = CASE WHEN promised_at IS NOT NULL THEN coalesce(kept_no, take_no, 0) END, sent_tx = NULL, before_tx = NULL, hurried_at = NULL, sent_at = NULL, problem = NULL
          WHERE id = ${p.id} AND signature = ${p.signature} AND sent_tx IS NOT DISTINCT FROM ${p.sent_tx} AND stop_asked_at IS NULL AND seen IS NULL
            AND outcome IS NULL RETURNING id`,
      };
      const what: Call = { to: network.at.token, data };
      await this.submit(relayer, what, {
        still,
        place: () => placeIn(p, what),
        raise: stops === null && (p.hurried_at !== null || holdsUp(p)),
        // Only what we know all of can be helped, so nothing else is offered for it.
        waits: ({ stuck, known }) => sql`
            UPDATE payments SET sent_at = now(), problem = ${stuck && known ? FEE : null}, hurried_at = CASE WHEN ${stuck && known} THEN hurried_at END
            WHERE id = ${p.id} AND outcome IS NULL AND (stop_asked_at IS NOT NULL) = ${stops !== null}`,
        may: async () => stops !== null || mayLeave(p.from_user, leaving),
        goes: async () => stops !== null || stillFree(p.from_user, leaving),
        unwrite: (tx) =>
          sql`UPDATE payments SET sent_tx = ${p.sent_tx}, before_tx = ${p.before_tx}, sent_at = ${p.sent_at}, problem = ${p.problem} WHERE id = ${p.id} AND sent_tx = ${tx} AND outcome IS NULL`,
        // Never a payment that was stopped a moment ago: this row says so before anything goes out.
        write: async (tx, before) =>
          (
            await sql`UPDATE payments SET sent_tx = ${tx}, before_tx = ${before}, sent_at = now(), problem = nullif(problem, ${FROZEN})
            WHERE id = ${p.id} AND outcome IS NULL AND (stop_asked_at IS NOT NULL) = ${stops !== null} RETURNING id`
          ).length === 1,
        sent: () => sql`UPDATE payments SET problem = NULL, hurried_at = NULL WHERE id = ${p.id} AND outcome IS NULL`,
        fail: async (why) => {
          // Written down first: the network that didn't take it may not say either what there is.
          await say(why);
          if (stops === null && (await network.balance(p.from_wallet)) < BigInt(p.units)) await say('money');
        },
      });
    }
    const links = await sql<LinkRow[]>`
      SELECT * FROM links WHERE outcome IS NULL AND ${needsCall(sql, head)} AND (${due} OR ${isFirst})
        ORDER BY ${isFirst} DESC, signed_at LIMIT 50`;
    for (const l of links) {
      const what = linkCall(network, l, head);
      if (what === null) continue;
      const back = l.back_signature !== null;
      const say = (problem: string) =>
        sql`UPDATE links SET sent_at = now(), problem = ${problem} WHERE id = ${l.id} AND outcome IS NULL AND (back_signature IS NOT NULL) = ${back}`;
      const leaving: Leaving = {
        due: (l.seen === null ? l.signed_at : l.collect_at) ?? l.created_at,
        tx: l.sent_tx,
        // Whoever is collecting it has signed already, and neither of the two could sign anything else for it.
        goesOn: l.seen !== null,
        say,
        keep: () =>
          l.seen === null
            ? sql`
                UPDATE links SET signature = NULL, signed_at = NULL, held_at = now(), sent_tx = NULL, before_tx = NULL, sent_at = NULL,
                  problem = NULL
                WHERE id = ${l.id} AND signature = ${l.signature} AND sent_tx IS NOT DISTINCT FROM ${l.sent_tx} AND collect_signature IS NULL
                  AND back_signature IS NULL AND seen IS NULL AND outcome IS NULL RETURNING id`
            : // The money stays in the link. Whoever has it can sign for it anew once its sender is back.
              sql`
                UPDATE links SET collect_to = NULL, collect_signature = NULL, collect_at = NULL, sent_tx = NULL, before_tx = NULL, sent_at = NULL,
                  problem = NULL
                WHERE id = ${l.id} AND collect_signature = ${l.collect_signature} AND sent_tx IS NOT DISTINCT FROM ${l.sent_tx} AND seen = 'open'
                  AND outcome IS NULL RETURNING id`,
      };
      await this.submit(relayer, what, {
        still,
        place: () => placeIn(l, what),
        raise: holdsUp(l),
        waits: () =>
          sql`UPDATE links SET sent_at = now(), problem = NULL WHERE id = ${l.id} AND outcome IS NULL AND (back_signature IS NOT NULL) = ${back}`,
        may: async () => !what.leaves || mayLeave(l.owner, leaving),
        goes: async () => !what.leaves || stillFree(l.owner, leaving),
        unwrite: (tx) =>
          sql`UPDATE links SET sent_tx = ${l.sent_tx}, before_tx = ${l.before_tx}, sent_at = ${l.sent_at}, problem = ${l.problem} WHERE id = ${l.id} AND sent_tx = ${tx} AND outcome IS NULL`,
        // Never one that was taken back a moment ago.
        write: async (tx, before) =>
          (
            await sql`UPDATE links SET sent_tx = ${tx}, before_tx = ${before}, sent_at = now(), problem = nullif(problem, ${FROZEN})
            WHERE id = ${l.id} AND outcome IS NULL AND (back_signature IS NOT NULL) = ${back} RETURNING id`
          ).length === 1,
        sent: () => sql`UPDATE links SET problem = NULL WHERE id = ${l.id} AND outcome IS NULL`,
        fail: async (why) => {
          await say(why);
          if (l.seen === null && !back && (await network.balance(l.from_wallet)) < BigInt(l.units)) await say('money');
        },
      });
    }
  }

  /** What holds somebody up who asked for a higher fee: each that offers too little, theirs or one in front of it. Null: the line can't be read, so nobody knows. */
  private async inFront(line: () => Promise<Line>, due: PendingQuery<Row[]>): Promise<Hex[] | null> {
    const { sql, network, log } = this.app;
    const asked = await sql<PaymentRow[]>`
      SELECT * FROM payments WHERE hurried_at IS NOT NULL AND signature IS NOT NULL AND stop_signature IS NULL AND outcome IS NULL AND seen IS NULL
        AND (${due} OR hurried_at > sent_at)`;
    if (asked.length === 0) return [];
    try {
      const all = await line();
      const last = asked.map(
        (p) => placeOf(all, p, { to: network.at.token, data: network.payCall(termsOf(p), p.signature ?? '0x') })?.number ?? -1,
      );
      return [...all.values()].filter((one) => one.tooLow && one.number <= Math.max(...last)).map((one) => one.tx);
    } catch (err) {
      log.warn({ err: messageOf(err) }, 'what waits on the network could not be read');
      return null;
    }
  }

  /**
   * Written down before it goes out. Whatever becomes of it, the next rounds ask the network and not our memory. One that waits there already is left where
   * it is, or takes its own place again with a higher fee: the same call under the same number, so the network can only ever take one of the two.
   */
  private async submit(relayer: PrivateKeyAccount, call: Call, steps: Steps): Promise<void> {
    const { still, may, place, raise, waits, write, goes, unwrite, sent, fail } = steps;
    const { app } = this;
    const { client, at } = app.network;
    await still();
    // Asked here too, before the network is: of what it has already it says that it can't be sent, and that isn't why this one stays.
    if (!(await may())) return;
    try {
      const there = await place();
      if (there !== null && !(raise && there.tooLow)) {
        await waits(there);
        return;
      }
      const [gas, fees, nonce] = await Promise.all([
        // By the last block, for one that waits: what the network would do next has that very payment in it already, and would refuse it a second time.
        client.estimateGas({ account: relayer.address, ...call, ...(there === null ? {} : { blockTag: 'latest' as const }) }),
        client.estimateFeesPerGas(),
        there?.number ?? client.getTransactionCount({ address: relayer.address, blockTag: 'pending' }),
      ]);
      const before = there?.tx ?? null;
      const raw = await relayer.signTransaction({
        type: 'eip1559',
        chainId: at.chainId,
        to: call.to,
        data: call.data,
        nonce,
        gas: (gas * 3n) / 2n,
        maxFeePerGas: larger(fees.maxFeePerGas * 2n, there === null ? 0n : raised(there.most)),
        maxPriorityFeePerGas: larger(fees.maxPriorityFeePerGas, there === null ? 0n : raised(there.tip)),
      });
      // The network may have been slow to answer, and whoever has the turn by now takes the same number.
      await still();
      const tx = keccak256(raw);
      if (!(await write(tx, before))) return;
      this.stopAt('written');
      // The last question before it goes. Whoever freezes their account after this answer finds it written down that it is on its way, and whoever finds
      // nothing written down after they froze it knows that it stays.
      if (!(await goes())) {
        await unwrite(tx);
        await may();
        return;
      }
      // They can have stopped it while that was asked, and then it is never sent.
      if (!(await write(tx, before))) return;
      await client.sendRawTransaction({ serializedTransaction: raw });
      this.stopAt('sent');
      // Only now is a trouble of before over.
      await sent();
    } catch (err) {
      if (err instanceof TurnLost) throw err;
      const refused = /revert/i.test(messageOf(err));
      app.log.warn({ err: messageOf(err).slice(0, 300) }, 'something could not be sent yet');
      await fail(refused ? 'refused' : 'network').catch(() => undefined);
    }
  }

  /** The contract for links can only have one address, and anybody may put it there. The first to need it does. */
  private async makeVault(relayer: PrivateKeyAccount, still: Still): Promise<void> {
    const { to, data } = this.app.network.vaultMaking();
    this.stuck = false;
    await this.submit(
      relayer,
      { to, data },
      {
        still,
        place: async () => null,
        raise: false,
        waits: async () => undefined,
        may: async () => true,
        write: async () => true,
        goes: async () => true,
        unwrite: async () => undefined,
        sent: async () => undefined,
        fail: async (why) => void (this.stuck = why === 'network'),
      },
    );
  }
}

async function sideBySide<T>(all: readonly T[], work: (one: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < all.length; i += AT_ONCE) await Promise.all(all.slice(i, i + AT_ONCE).map(work));
}

/**
 * The links that `linkCall` has a call for, said to the database: both change together. One that lies open until somebody wants it needs none, and must not
 * take the place of one that does.
 */
const needsCall = (sql: Db, { time }: Head) => sql`(
  (seen IS NULL AND put_in_before > ${time} AND CASE WHEN back_signature IS NULL THEN signature IS NOT NULL ELSE cancel_signature IS NOT NULL END)
  OR (seen = 'open' AND (expires <= ${time} OR back_signature IS NOT NULL OR collect_signature IS NOT NULL)))`;

/** What a link needs next. Once its time is over it goes back by itself, whoever was first with its key. */
export function linkCall(network: Network, l: LinkRow, { time }: Head): LinkCall | null {
  const vault = (data: Hex, leaves = false): LinkCall => ({ to: network.vault, data, leaves });
  if (l.seen === null) {
    // From then on the token takes neither.
    if (time >= l.put_in_before) return null;
    // Taken back, and the network took back the block it had gone in with, or it never went in: nobody may put it in now, and we don't.
    if (l.back_signature !== null)
      return l.cancel_signature === null
        ? null
        : { to: network.at.token, data: network.stopCall({ from: l.from_wallet, nonce: l.link_id }, l.cancel_signature), leaves: false };
    return l.signature === null ? null : vault(openCall(linkTermsOf(l), l.put_in_before, l.signature), true);
  }
  if (time >= l.expires) return vault(giveBackCall(l.link_id));
  if (l.back_signature !== null) return vault(takeBackCall(l.link_id, l.back_signature));
  return l.collect_to !== null && l.collect_signature !== null
    ? vault(claimCall(l.link_id, lowerHex(l.collect_to), l.collect_signature), true)
    : null;
}
