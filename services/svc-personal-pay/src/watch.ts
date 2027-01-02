import { feesFor, isCall, lowerHex, messageOf, waitingOf, type Pause, type Waiting } from '@intafaced/feature-kit';
import {
  claimCall,
  giveBackCall,
  notPaidCall,
  openCall,
  paidCall,
  refundCall,
  refundId,
  sharedPayCall,
  spendCall,
  takeBackCall,
} from '@intafaced/personal-pay-vault';
import type { PendingQuery, Row } from 'postgres';
import { keccak256, type Address, type Hex, type PrivateKeyAccount } from 'viem';
import type { App } from './app.js';
import { cardChanges } from './card.js';
import { dueBack, endIfFrozen, heldCardChanges, whoShares } from './held-cards.js';
import type { Db } from './db.js';
import { FROZEN, isOverdue, pauseNow, paysSomebody, STOPPED, UNASKED, WALLET, WALLET_UNASKED } from './freeze.js';
import { PAGE, type Head, type Network, type Terms, type Trace } from './network.js';
import { FEE, isAnew, linkTermsOf, termsOf, type HeldFor, type LinkRow, type PaymentRow } from './rows.js';
import {
  fromWallet,
  isFixed,
  payerOfSpend,
  refundsReadLock,
  restOf,
  spendRefundOf,
  spendTermsOf,
  isStraight,
  togetherStep,
  transferOf,
  type Fixed,
  type RefundRow,
  type SpendRow,
} from './spends.js';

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
type Line = ReadonlyMap<Hex, Waiting>;
type Handed = Pick<PaymentRow, 'sent_tx' | 'before_tx'>;
/** The place that this very call has in the line, by either of the two that may hold it. Another call is never put there. */
const placeOf = (line: Line, { sent_tx, before_tx }: Handed, call: Call): Waiting | null =>
  [sent_tx, before_tx].flatMap((tx) => (tx === null ? [] : (line.get(tx) ?? []))).find((one) => isCall(one, call)) ?? null;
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
  /** `false`: it pays nobody, so a stop for everybody doesn't hold it. */
  readonly pays?: boolean;
  /** The wallet it leaves, where they brought it, and under which connection. It has to stand as it did then. */
  readonly brought?: { readonly wallet: Address; readonly row: Pick<PaymentRow, 'brought_since'> } | null;
  readonly say: (problem: string) => PromiseLike<unknown>;
  /** Drops the signature, so that nothing goes without a new yes, and writes down why. Nothing comes back when something else has happened to it meanwhile. */
  readonly keep: (why: HeldFor) => PromiseLike<readonly unknown[]>;
}
class TurnLost extends Error {
  constructor() {
    super('another service of ours may be sending by now');
  }
}
/** Between two rounds while something that just went out has no block yet, and for how long: longer than any network here takes for one. */
const SOON_MS = 400;
const SOON_FOR_MS = 15_000;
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
    app.wake = () => this.wakeUp();
    app.nextRound = (mostMs) =>
      new Promise((done) => {
        const end = setTimeout(done, Math.max(0, mostMs));
        this.waiting.push(() => (clearTimeout(end), done()));
      });
  }
  /** Whoever wants to know what the next round finds. */
  private waiting: (() => void)[] = [];
  private wakeUp: () => void = () => (this.awake = true);
  private awake = false;
  /** Something went out a moment ago, so until then each round is soon: somebody stands at a counter and waits for the block it gets into. */
  private soonUntil = 0;
  /** Between two rounds, unless somebody wakes it. */
  private async rest(): Promise<void> {
    const { PERSONAL_PAY_POLL_MS: usual } = this.app.settings;
    const ms = Date.now() < this.soonUntil ? Math.min(usual, SOON_MS) : usual;
    if (!this.awake)
      await new Promise<void>((done) => {
        const end = setTimeout(done, ms);
        this.wakeUp = () => (clearTimeout(end), done());
      });
    this.awake = false;
    this.wakeUp = () => (this.awake = true);
  }

  start(): void {
    this.round = this.run();
  }
  async stop(): Promise<void> {
    this.going = false;
    this.wakeUp();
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
      for (const tell of this.waiting.splice(0)) tell();
      await this.rest();
    }
  }

  /** What the network's clock said last, and when it said so first. */
  private cameAt: { time: bigint; at: number } | undefined;

  /** One round. */
  async look(): Promise<void> {
    const { app } = this;
    await this.askWhoFroze();
    const before = Date.now();
    const head = await app.network.head();
    const asked = Date.now();
    if (head.time !== this.cameAt?.time) this.cameAt = { time: head.time, at: before };
    await this.lookAtPayments(head);
    await this.lookAtLinks(head);
    await this.lookAtSpends(head);
    await this.lookAtReturns(head).catch((err: unknown) =>
      app.log.warn({ err: messageOf(err) }, 'the refunds of our contract could not be read'),
    );
    // Whoever has made a contract, everyone sees it.
    if (!app.links && (await app.network.isThere(app.network.vault))) [app.links, this.stuck] = [true, false];
    app.spends ||= await app.network.spendsThere();
    const practises = app.settings.PERSONAL_PAY_PRACTICE === 'on';
    app.cards ||= practises && (await app.network.hasCards('card'));
    app.together ||= app.savings !== null && (await app.network.isThere(app.network.together));
    app.moreCards ||= practises && (await app.network.hasCards('moreCards'));
    // Only once everything was read: until then nobody is told anything newer.
    app.head = head;
    app.sawAt = asked;
    // Beside it: when nobody answers there, what is signed goes out all the same.
    this.telling ??= app.promises?.round().finally(() => (this.telling = undefined));
    await this.send(head);
  }

  private askedWhoFroze = 0;
  /** Now and then, also while the network can't be seen: from then on their shared cards pay nothing here, and their end goes out as soon as it can. */
  private async askWhoFroze(): Promise<void> {
    const { app } = this;
    if (!app.moreCards || Date.now() - this.askedWhoFroze < app.settings.PERSONAL_PAY_RETRY_SECONDS * 1_000) return;
    try {
      await sideBySide(await whoShares(app), (owner) => endIfFrozen(app, owner));
    } catch (err) {
      app.log.warn({ err: messageOf(err) }, 'the shared cards of frozen accounts could not be ended');
    }
    this.askedWhoFroze = Date.now();
  }

  private async lookAtPayments(head: Head): Promise<void> {
    const { sql, network, log } = this.app;
    // What can go now comes first. The times of a repeat that only begin later wait for it, however many there are.
    const open = await sql<PaymentRow[]>`
      SELECT * FROM payments WHERE outcome IS NULL
      ORDER BY NOT is_signed, seen IS NULL AND stop_asked_at IS NULL AND valid_after >= ${head.time}, created_at LIMIT 5000`;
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
              UPDATE payments SET seen = NULL, seen_tx = NULL, seen_block = NULL, seen_block_hash = NULL, arrived_at = NULL, sent_at = NULL, outcome = ${outcome}
              WHERE id = ${p.id} AND outcome IS NULL`;
          return;
        }
        const { is, trace } = now;
        const outcome = (await this.forGood(p, trace, { head, same: p.seen === is })) ? is : null;
        const same = p.seen === is && p.seen_block_hash === trace.blockHash;
        // Its day is good to know. That it arrived is said without it too, and the next round asks again.
        const arrived =
          is !== 'paid' ? null : same && p.arrived_at !== null ? p.arrived_at : await network.madeAt(trace.blockHash).catch(() => null);
        if (!same || outcome !== null || arrived?.getTime() !== p.arrived_at?.getTime())
          await sql`
            UPDATE payments SET seen = ${is}, seen_tx = ${trace.tx}, seen_block = ${trace.block}, seen_block_hash = ${trace.blockHash},
              arrived_at = ${arrived}, problem = NULL, outcome = ${outcome} WHERE id = ${p.id} AND outcome IS NULL`;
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
    if (await this.app.network.isUnused(number, head.finalHash)) return true;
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

  private async lookAtSpends(head: Head): Promise<void> {
    const { sql, network, log } = this.app;
    const open = await sql<SpendRow[]>`
      SELECT * FROM spends WHERE outcome IS NULL AND spend_id IS NOT NULL ORDER BY NOT is_signed, created_at LIMIT 5000`;
    await sideBySide(open.filter(isFixed), async (s) => {
      if (!this.app.spends && !isStraight(s) && s.put_in_before > head.finalTime) return;
      try {
        const { payer } = spendTermsOf(s);
        const now = isStraight(s) ? await this.straightAt(s, head) : await network.spendAt({ payer, id: s.spend_id }, head);
        if (now === null) {
          const outcome = (await this.isOver({ from: payer, nonce: s.spend_id }, s.put_in_before, head)) ? 'missed' : null;
          if (s.seen !== null || outcome !== null)
            await sql`
              UPDATE spends SET seen = NULL, seen_tx = NULL, left_tx = NULL, seen_block = NULL, seen_block_hash = NULL, sent_at = NULL, outcome = ${outcome}
              WHERE id = ${s.id} AND outcome IS NULL`;
          return;
        }
        const { is, trace } = now;
        const end = is !== 'held' ? is : s.told === 'kept' ? 'kept' : null;
        const outcome = end !== null && (await this.forGood(s, trace, { head, same: s.seen === is })) ? end : null;
        // Where nothing waits, it leaves the wallet and arrives in one.
        const left =
          'left' in now && now.left !== undefined ? now.left : is === 'held' || (is === 'paid' && s.until === 0n) ? trace.tx : null;
        if (s.seen !== is || s.seen_block_hash !== trace.blockHash || outcome !== null)
          // Its next step is another call, so what was handed in for the one before says nothing about it.
          await sql`
            UPDATE spends SET seen = ${is}, seen_tx = ${trace.tx}, left_tx = coalesce(${left}, left_tx), seen_block = ${trace.block}, seen_block_hash = ${trace.blockHash}, problem = NULL,
              sent_at = CASE WHEN seen IS DISTINCT FROM ${is} THEN NULL ELSE sent_at END, outcome = ${outcome}
            WHERE id = ${s.id} AND outcome IS NULL`;
      } catch (err) {
        log.warn({ err: messageOf(err), spend: s.id }, 'a payment to a partner could not be read');
      }
    });
    const refunds = await this.openRefunds();
    await sideBySide(refunds, async ({ refund: r, spend: s }) => {
      try {
        const [before, units] = [BigInt(r.before), BigInt(r.units)];
        const now =
          r.came_tx === null
            ? await network.refundAt({ partner: s.partner, number: r.refund_id, id: s.spend_id, back: units, before }, head)
            : await this.broughtBack(s, r.came_tx, units, head);
        // The partner took its number away or used it up for something else, or its time ran out: another one can be made.
        if (now?.arrived !== true) {
          const gone = now !== null && (await network.isFinal(now.trace, head));
          const outcome =
            gone ||
            (now === null &&
              r.came_tx === null &&
              ((await this.isOver({ from: s.partner, nonce: r.refund_id }, r.valid_before, head)) ||
                (await this.isPassed(s, before, head))))
              ? 'missed'
              : null;
          if (r.seen !== null || outcome !== null)
            await sql`
              UPDATE spend_refunds SET seen = NULL, seen_tx = NULL, seen_block = NULL, seen_block_hash = NULL, sent_at = NULL, outcome = ${outcome}
              WHERE id = ${r.id} AND outcome IS NULL`;
          return;
        }
        const { trace } = now;
        const outcome = (await this.forGood(r, trace, { head, same: r.seen === 'arrived' })) ? 'arrived' : null;
        // Of a shared card it lies in the contract of these cards now, and goes on to the owner (`dueBack`). Said again once it is for good, should the network
        // have taken that step back meanwhile. What handed in the refund itself has no place in the line any more.
        const isFirst = r.seen === null;
        const onward =
          s.card_owner === null
            ? sql``
            : sql`, due_back = true ${isFirst ? sql`, sent_tx = NULL, before_tx = NULL, sent_at = NULL` : sql``}`;
        if (isFirst || r.seen_block_hash !== trace.blockHash || outcome !== null)
          await sql`
            UPDATE spend_refunds SET seen = 'arrived', seen_tx = ${trace.tx}, seen_block = ${trace.block}, seen_block_hash = ${trace.blockHash}, problem = NULL,
              outcome = ${outcome}${onward} WHERE id = ${r.id} AND outcome IS NULL`;
      } catch (err) {
        log.warn({ err: messageOf(err), refund: r.id }, 'a refund could not be read');
      }
    });
  }
  /**
   * One that went straight to a partner. Our look at the network says whether it got there and whether it came back, and only between the two does the
   * partner's word count.
   */
  private async straightAt(
    s: Fixed,
    head: Head,
  ): Promise<{ readonly is: 'held' | 'paid' | 'returned'; readonly trace: Trace; readonly left?: Hex } | null> {
    const { network, sql } = this.app;
    const there = await network.paymentAt(transferOf(s), head);
    // Its number was taken away or used up for something else: it can't go there any more.
    if (there === null || there.is === 'stopped') return there && { is: 'returned', trace: there.trace };
    const left = there.trace.tx;
    const back = s.came_tx === null ? null : await network.cameIn(s.came_tx, { to: s.from_wallet, units: await restOf(sql, s) }, head);
    if (back !== null && back.block >= there.trace.block) return { is: 'returned', trace: back, left };
    return { is: s.told === 'paid' ? 'paid' : 'held', trace: there.trace, left };
  }
  /** What a partner sent back of a payment that went straight to it. Until the network shows that, nobody knows, however long it takes. */
  private async broughtBack(
    s: Fixed,
    tx: Hex,
    units: bigint,
    head: Head,
  ): Promise<{ readonly arrived: true; readonly trace: Trace } | null> {
    const { network } = this.app;
    const trace = await network.cameIn(tx, { to: s.from_wallet, units }, head);
    if (trace === null) return null;
    // Nothing comes back before the payment was there. Once the rest is back too, the payment's own row has the block of that.
    const there = s.seen === 'returned' ? (await network.paymentAt(transferOf(s), head))?.trace.block : s.seen_block;
    return there != null && trace.block >= there ? { arrived: true, trace } : null;
  }
  /** Another refund came first, for good. The number of this one follows from what had come back before, so the contract never takes it any more. */
  private async isPassed(s: Fixed, before: bigint, { finalBlock }: Head): Promise<boolean> {
    const isOld = s.seen_block !== null && s.seen_block <= finalBlock;
    return isOld && (await this.app.network.refundedOf(s.spend_id, finalBlock)) > before;
  }
  /**
   * Refunds that somebody handed straight to the contract, with the partner's signature. They are written down once they are for good, beside ours: the
   * receipt says them, and the next refund starts after them. What was looked through already is remembered, so a service that was off misses none.
   */
  private async lookAtReturns({ finalBlock }: Head): Promise<void> {
    const { sql, network, spends } = this.app;
    if (!spends) return;
    const upTo = async (db: Db) => (await db<{ block: bigint }[]>`SELECT block FROM refunds_read`)[0]?.block ?? null;
    const [first] = await sql<{ block: bigint | null }[]>`SELECT min(seen_block) AS block FROM spends`;
    let was = await upTo(sql);
    for (let page = 0; page < 20 && was !== finalBlock; page++) {
      const done = was ?? (first?.block ?? finalBlock) - 1n;
      // A network that was put back counts its blocks again, and so do we.
      const toBlock = done < finalBlock - PAGE ? done + PAGE : finalBlock;
      const made = toBlock > done ? await network.refundsIn({ fromBlock: done + 1n, toBlock }) : [];
      const isOurTurn = await sql.begin(async (tx) => {
        await refundsReadLock(tx);
        // Another one of us can have been here meanwhile.
        if ((await upTo(tx)) !== was) return false;
        for (const { id, back, before, trace } of made) {
          const number = refundId({ id, before, back });
          await tx`
            INSERT INTO spend_refunds (id, spend, before, units, refund_id, valid_before, seen, seen_tx, seen_block, seen_block_hash, outcome, due_back)
            SELECT gen_random_uuid(), s.id, ${before.toString()}, ${back.toString()}, ${number}, 0,
              'arrived', ${trace.tx}, ${trace.block}, ${trace.blockHash}, 'arrived', s.card_owner IS NOT NULL
            FROM spends s WHERE s.spend_id = ${id} AND NOT EXISTS (
              SELECT 1 FROM spend_refunds r WHERE r.spend = s.id AND r.refund_id = ${number} AND r.outcome IS DISTINCT FROM 'missed')`;
        }
        await tx`INSERT INTO refunds_read (block) VALUES (${toBlock}) ON CONFLICT (one) DO UPDATE SET block = EXCLUDED.block`;
        return true;
      });
      if (!isOurTurn) return;
      was = toBlock;
    }
  }
  private async openRefunds(): Promise<{ refund: RefundRow; spend: Fixed }[]> {
    const { sql } = this.app;
    const refunds = await sql<RefundRow[]>`SELECT * FROM spend_refunds WHERE outcome IS NULL ORDER BY created_at LIMIT 5000`;
    if (refunds.length === 0) return [];
    const spends = await sql<SpendRow[]>`SELECT * FROM spends WHERE id IN ${sql([...new Set(refunds.map((r) => r.spend))])}`;
    return refunds.flatMap((refund) => {
      const spend = spends.find((s) => s.id === refund.spend);
      return spend !== undefined && isFixed(spend) ? [{ refund, spend }] : [];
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
    const tried = (table: 'payments' | 'links' | 'spends' | 'spend_refunds') =>
      sql`SELECT sent_at, problem FROM ${sql(table)} WHERE outcome IS NULL AND coalesce(problem, '') NOT IN (${FROZEN}, ${STOPPED}, ${WALLET}, ${WALLET_UNASKED}) AND sent_at > now() - ${settings.PERSONAL_PAY_RETRY_SECONDS * 3 + 30} * interval '1 second'`;
    const [last] = await sql<{ problem: string | null }[]>`
      SELECT problem FROM (${tried('payments')} UNION ALL ${tried('links')} UNION ALL ${tried('spends')} UNION ALL ${tried('spend_refunds')}) tried ORDER BY sent_at DESC LIMIT 1`;
    return this.stuck || last?.problem === 'network' || last?.problem === UNASKED ? 'waiting' : 'on';
  }
  /** What of ours waits on the network now, by what we wrote down when we handed it in. */
  private async line(relayer: PrivateKeyAccount, head: Head): Promise<Line> {
    const { sql, network } = this.app;
    const rows = await sql<Handed[]>`
      SELECT sent_tx, before_tx FROM payments WHERE outcome IS NULL AND seen IS NULL AND sent_tx IS NOT NULL
      UNION ALL SELECT sent_tx, before_tx FROM card_changes WHERE sent_tx IS NOT NULL
      UNION ALL SELECT sent_tx, before_tx FROM held_cards WHERE NOT settled AND sent_tx IS NOT NULL
      UNION ALL SELECT sent_tx, before_tx FROM card_leaves WHERE NOT settled AND sent_tx IS NOT NULL
      UNION ALL SELECT sent_tx, before_tx FROM spend_refunds WHERE due_back AND sent_tx IS NOT NULL
      UNION ALL SELECT sent_tx, before_tx FROM links WHERE outcome IS NULL AND sent_tx IS NOT NULL AND ${needsCall(sql, head)}
      UNION ALL SELECT sent_tx, before_tx FROM spends WHERE outcome IS NULL AND sent_tx IS NOT NULL AND ${needsStep(sql, head)}
      UNION ALL SELECT sent_tx, before_tx FROM spend_refunds WHERE outcome IS NULL AND seen IS NULL AND sent_tx IS NOT NULL LIMIT 500`;
    const handed = rows.flatMap((r) => [r.sent_tx, r.before_tx]).flatMap((tx) => (tx === null ? [] : [{ tx }]));
    return new Map((await waitingOf(network.client, relayer.address, handed)).map((one) => [one.tx, one]));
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
    const isMissing = (!app.cards || !app.moreCards) && app.settings.PERSONAL_PAY_PRACTICE === 'on';
    if (!app.links || !app.spends || isMissing || (app.savings !== null && !app.together)) await this.makeContracts(relayer, still);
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
    // The same for a stop for everybody. What pays nobody never waits for that answer.
    let halted = false;
    const isHalted = async (): Promise<boolean> => (halted ||= await app.stop.stopped());
    // Never frozen, or not since this could have gone: it goes, and again whenever the network lost it or didn't take it.
    const isFree = (pause: Pause, { due, tx, goesOn = false }: Leaving): boolean =>
      !isOverdue(pause, due) || (tx !== null && goesOn && !pause.now);
    const isAwake = async (owner: string, one: Leaving): Promise<boolean> => {
      const pause = await ask(owner);
      if (pause === null) return (await one.say(UNASKED), false);
      if (isFree(pause, one)) return true;
      if (one.tx === null && (await one.keep(null)).length === 1) return false;
      // From here on they did freeze it after this could have gone, also when they are back by now (`pause.now` false). It may have left before that, and whoever
      // saw it can hand it in, also when it failed once. A new yes now could pay twice, so none is asked for: until its time is over it can still arrive.
      return !pause.now && one.goesOn === true ? true : (await one.say(FROZEN), false);
    };
    // The same for a wallet that they brought: whoever doesn't answer is asked again in the next round. It is asked last, because it can change at any time.
    let walletsSilent = false;
    const stands = async (owner: string, { brought = null }: Leaving): Promise<boolean | null> => {
      if (brought === null) return true;
      if (walletsSilent) return null;
      try {
        const its = await app.wallets.stands(owner, brought.wallet);
        return its.stands && !isAnew(brought.row, its.since);
      } catch (err) {
        app.log.warn({ err: messageOf(err) }, 'nobody could say whether a wallet is still theirs');
        walletsSilent = true;
        return null;
      }
    };
    const isTheirs = async (owner: string, one: Leaving): Promise<boolean> => {
      const its = await stands(owner, one);
      if (its === true) return true;
      if (its === null) return (await one.say(WALLET_UNASKED), false);
      // They may pay in another way now, so it must never go later by itself. Its signature is dropped, or, where it can have left already, never handed in again.
      if (one.tx === null && (await one.keep(WALLET)).length === 1) return false;
      return (await one.say(WALLET), false);
    };
    const mayLeave = async (owner: string, one: Leaving): Promise<boolean> => {
      if (!(await isAwake(owner, one)) || !(await isTheirs(owner, one))) return false;
      if (one.pays === false || !(await isHalted())) return true;
      // It stays signed. It goes once payments go again, or its time runs out.
      return (await one.say(STOPPED), false);
    };
    const stillFree = async (owner: string, one: Leaving): Promise<boolean> => {
      const pause = await ask(owner);
      return pause !== null && isFree(pause, one) && (one.pays === false || !(await isHalted())) && (await stands(owner, one)) === true;
    };
    /**
     * When a time on the network's clock was by ours. A clock that runs ahead was there earlier than it says, so it counts back from when this block was first
     * seen. While the network stands still that stays the same: counted from now, what came due before a freeze would seem to come due after it.
     */
    const came = this.cameAt?.at ?? Date.now();
    const since = (time: bigint, signed: Date | null): Date =>
      new Date(Math.max(signed?.getTime() ?? 0, Math.min(Number(time) * 1000, came - Number(head.time - time) * 1000)));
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
        pays: paysSomebody(p),
        tx: p.sent_tx,
        brought: p.brought ? { wallet: p.from_wallet, row: p } : null,
        say,
        keep: (why) => sql`
          UPDATE payments SET signature = NULL, signed_at = NULL, held_at = now(), kept_back_why = ${why},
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
    // Control calls are owner-signed and versioned. They share this relayer's nonce queue.
    // A missed card read leaves its instruction in the outbox. It must not delay a refund.
    for (const read of [cardChanges, ...(app.moreCards ? [heldCardChanges, dueBack] : [])]) {
      const changes = await read(app, head).catch((err: unknown) => {
        app.log.warn({ err: messageOf(err) }, 'Card changes could not be read. Trying again next round.');
        return null;
      });
      if (!changes) continue;
      for (const { row, call, steps } of changes)
        await this.submit(relayer, call, { ...steps, still, place: () => placeIn(row, call), raise: holdsUp(row) });
    }
    const spends = await sql<SpendRow[]>`
      SELECT * FROM spends WHERE outcome IS NULL AND ${needsStep(sql, head)} AND (${due} OR ${isFirst}) ORDER BY ${isFirst} DESC, signed_at LIMIT 50`;
    for (const s of spends.filter(isFixed)) {
      const what = spendStep(network, s, head);
      const payer = payerOfSpend(s);
      if (what === null) continue;
      // What it was when we looked. The partner's word, or a block, can have changed it since, and then this isn't its next step any more.
      const same = sql`id = ${s.id} AND outcome IS NULL AND seen IS NOT DISTINCT FROM ${s.seen} AND said IS NOT DISTINCT FROM ${s.said}`;
      const say = (problem: string) => sql`UPDATE spends SET sent_at = now(), problem = ${problem} WHERE ${same}`;
      const leaving: Leaving = {
        due: s.signed_at ?? s.created_at,
        tx: s.sent_tx,
        brought: s.brought ? { wallet: s.from_wallet, row: s } : null,
        say,
        // It has minutes to go in. Another one is as good, and that one is made with a yes of its own.
        keep: (why) => sql`
          UPDATE spends SET signature = NULL, signed_at = NULL, held_at = now(), kept_back_why = ${why}, sent_tx = NULL, before_tx = NULL, sent_at = NULL, problem = NULL
          WHERE ${same} AND signature = ${s.signature} AND sent_tx IS NOT DISTINCT FROM ${s.sent_tx} RETURNING id`,
      };
      await this.submit(relayer, what, {
        still,
        place: () => placeIn(s, what),
        raise: holdsUp(s),
        waits: () => sql`UPDATE spends SET sent_at = now(), problem = NULL WHERE ${same}`,
        // With a shared card the owner's freeze stops it too.
        may: async () =>
          !what.leaves || ((await mayLeave(s.owner, leaving)) && (payer.id === s.owner || (await mayLeave(payer.id, leaving)))),
        goes: async () =>
          !what.leaves || ((await stillFree(s.owner, leaving)) && (payer.id === s.owner || (await stillFree(payer.id, leaving)))),
        unwrite: (tx) =>
          sql`UPDATE spends SET sent_tx = ${s.sent_tx}, before_tx = ${s.before_tx}, sent_at = ${s.sent_at}, problem = ${s.problem} WHERE ${same} AND sent_tx = ${tx}`,
        write: async (tx, before) =>
          (
            await sql`UPDATE spends SET sent_tx = ${tx}, before_tx = ${before}, sent_at = now(), problem = nullif(problem, ${FROZEN})
            WHERE ${same} RETURNING id`
          ).length === 1,
        sent: () => sql`UPDATE spends SET problem = NULL WHERE id = ${s.id} AND outcome IS NULL`,
        fail: async (why) => {
          await say(why);
          if (what.leaves && (await network.balance(payer.wallet)) < fromWallet(s)) await say('money');
        },
      });
    }
    for (const { refund: r, spend: s } of await this.openRefunds()) {
      const late = r.sent_at !== null && Date.now() - r.sent_at.getTime() < retry * 1000 && !holdsUp(r);
      if (r.signature === null || r.seen !== null || head.time >= r.valid_before || late) continue;
      const what: Call = { to: network.pay, data: refundCall(s.spend_id, BigInt(r.units), r.valid_before, r.signature) };
      const open = sql`id = ${r.id} AND outcome IS NULL AND seen IS NULL`;
      await this.submit(relayer, what, {
        still,
        place: () => placeIn(r, what),
        raise: holdsUp(r),
        waits: () => sql`UPDATE spend_refunds SET sent_at = now(), problem = NULL WHERE ${open}`,
        // It comes to them, so no freeze of theirs keeps it.
        may: async () => true,
        goes: async () => true,
        unwrite: async () => undefined,
        write: async (tx, before) =>
          (await sql`UPDATE spend_refunds SET sent_tx = ${tx}, before_tx = ${before}, sent_at = now() WHERE ${open} RETURNING id`)
            .length === 1,
        sent: () => sql`UPDATE spend_refunds SET problem = NULL WHERE id = ${r.id} AND outcome IS NULL`,
        fail: async (why) => void (await sql`UPDATE spend_refunds SET sent_at = now(), problem = ${why} WHERE ${open}`),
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
        ...feesFor(fees, there),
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
      this.soonUntil = Date.now() + SOON_FOR_MS;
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

  /** Each of our contracts can only have one address, and anybody may put it there. The first to need it does. */
  private async makeContracts(relayer: PrivateKeyAccount, still: Still): Promise<void> {
    const { network, spends, savings } = this.app;
    this.stuck = false;
    // The one that brings a part out of savings asks the one for payments as it is made, so that has to be there.
    const all = network.contracts(spends && savings !== null);
    for (const { at, making } of all)
      if (!(await network.isThere(at)))
        await this.submit(relayer, making, {
          still,
          place: async () => null,
          raise: false,
          waits: async () => undefined,
          may: async () => true,
          write: async () => true,
          goes: async () => true,
          unwrite: async () => undefined,
          sent: async () => undefined,
          fail: async (why) => void (this.stuck ||= why === 'network'),
        });
    // No other service of ours sends meanwhile, so nothing is paid with a card while its contract changes.
    if (spends && this.app.settings.PERSONAL_PAY_PRACTICE === 'on')
      for (const which of ['card', 'moreCards'] as const) {
        await still();
        if (!(await network.hasCards(which))) await network.putCards(which);
      }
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

/** The same for payments to a partner, and `spendStep`. */
const needsStep = (sql: Db, { time }: Head) => sql`spend_id IS NOT NULL AND (
  (seen IS NULL AND put_in_before > ${time} AND signature IS NOT NULL) OR (seen = 'held' AND straight_signature IS NULL AND (until <= ${time} OR said IS NOT NULL)))`;
/**
 * What a payment to a partner needs next: in, and then to whoever the partner's word says. Once its time is over it goes back, whatever they said: the contract
 * takes no later word, and this asks for none.
 */
export function spendStep(network: Network, s: Fixed, { time }: Head): LinkCall | null {
  if (isStraight(s)) {
    if (s.seen !== null || s.signature === null || time >= s.put_in_before) return null;
    return { to: network.at.token, data: network.payCall(transferOf(s), s.signature), leaves: true };
  }
  const pay = (data: Hex, leaves = false): LinkCall => ({ to: network.pay, data, leaves });
  if (s.seen === null && s.from_savings !== null) {
    const both = time >= s.put_in_before ? null : togetherStep(s);
    return both === null ? null : { to: network.together, data: both, leaves: true };
  }
  if (s.seen === null) {
    if (s.signature === null || time >= s.put_in_before) return null;
    const signed = { validBefore: s.put_in_before, signature: s.signature, proof: s.proof };
    return s.card_owner === null
      ? pay(spendCall(spendTermsOf(s), signed), true)
      : { to: network.moreCards, data: sharedPayCall(spendTermsOf(s), s.proof), leaves: true };
  }
  if (s.seen !== 'held') return null;
  if (time >= s.until) return pay(notPaidCall(s.spend_id));
  if (s.said_signature === null) return null;
  return pay(s.said === 'made' ? paidCall(s.spend_id, s.said_signature) : notPaidCall(s.spend_id, s.said_signature));
}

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
