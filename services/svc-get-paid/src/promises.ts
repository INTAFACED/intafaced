import { setTimeout as sleep } from 'node:timers/promises';
import { messageOf, Refusal } from '@intafaced/feature-kit';
import {
  MOST_CARRIED_AT_ONCE,
  MoneyUnanswered,
  toInstant,
  type Carry,
  type MoneyDoor,
  type TakeNo,
  type Terms,
} from '@intafaced/money-contract';
import { transact, type Db, type Sql } from './db.js';
import { toAmount } from './money.js';
import type { PaymentRow } from './rows.js';

/** So long somebody who presses waits for its answer. */
const LONGEST_MS = 8_000;
/** svc-money looks at the network every two seconds or so. */
const AGAIN_MS = 1_000;
/** What svc-money knows a payment by. */
const keyOf = ({ id, promise_no, take_no }: Pick<PaymentRow, 'id' | 'promise_no' | 'take_no'>): string =>
  `payment:${id}:${promise_no ?? take_no ?? 0}`;

/** What is paid, with what its payer is shown about it. */
interface Asked extends PaymentRow {
  readonly title: string;
  /** Who is paid, as whoever pays knows them. */
  readonly payee: string | null;
  /** Of what goes back: the payment that it came with. */
  readonly pay: PaymentRow | null;
  readonly signed_at: Date;
}
type Promised = Asked & { readonly by_user: string; readonly from_wallet: string; readonly to_wallet: string };
const isPromised = (p: Asked): p is Promised => p.by_user !== null && p.from_wallet !== null && p.to_wallet !== null;

/** One line, as it is shown among everything else that somebody paid. */
const oneLine = (text: string, most: number): string =>
  text.replace(/[\p{Cc}\p{Zl}\p{Zp}\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu, ' ').slice(0, most);

/** The payment it gives back, where that was promised there too. Whoever paid from a wallet that nobody here knows never promised anything. */
const givesBack = (p: Promised): string | null =>
  p.pay !== null && p.pay.promise_no !== null && p.pay.to_wallet === p.from_wallet ? keyOf(p.pay) : null;
const termsOf = (p: Promised, units = BigInt(p.units)): Terms => ({
  key: keyOf(p),
  amount: toAmount(units),
  to: p.to_wallet,
  toUser: p.kind === 'back' ? (p.pay?.by_user ?? null) : p.owner,
  nonce: p.nonce,
  validFrom: p.valid_after === 0n ? null : toInstant(p.valid_after),
  diesAt: toInstant(p.valid_before),
  what: {
    kind: p.kind === 'back' ? 'refund' : p.covers_from === null ? 'purchase' : 'membership',
    title: oneLine(p.title, 200),
    payee: oneLine(p.payee ?? '', 80) || null,
  },
  refunds: givesBack(p),
});
/** An earlier signature is still good at the token, so the most that was ever signed is what can leave. */
const mostOf = (p: PaymentRow): bigint => p.was_units.map(BigInt).reduce((a, b) => (a > b ? a : b), BigInt(p.units));

/** What the open question names. */
const askedOf = (p: PaymentRow): bigint => BigInt(p.asked_units ?? p.units);

/** An earlier press may be on its way already, so this never says that nothing was sent. */
export const unseen = () =>
  new Refusal(
    'get_paid.network_unseen',
    'We can’t see the network right now. Try again in a moment. However often you press, it goes out only once.',
  );
/** svc-money hasn't seen yet that the payment this gives back is there for good. */
export const early = () =>
  new Refusal(
    'get_paid.refund_waits',
    'Your refund waits until this payment is confirmed for good. Try again in a moment. However often you press, it goes out only once.',
  );
/** It fell due in a freeze, and this yes is from before it. */
export const heldBack = () =>
  new Refusal('get_paid.held_back', 'Not paid: your account was frozen when this was due. Look at it again to pay it now.');
/** Why nothing went, for whoever pays. The signature is gone, so each of these is true for good. */
export function saidNo(code: string | null): Refusal | null {
  switch (code) {
    case 'money.not_enough':
      return new Refusal('get_paid.not_enough', 'There isn’t enough in your wallet for this. Nothing was sent.');
    case 'money.off':
      return new Refusal('get_paid.wallet_off', 'You stopped payments from your wallet. Nothing was sent.');
    case 'money.over_day':
      return new Refusal('get_paid.over_day', 'That is more than can leave in 24 hours. Nothing was sent.');
    case 'money.frozen':
      return new Refusal('get_paid.frozen', 'Your account is frozen, so nothing was sent.');
    case 'money.refund_too_much':
      return new Refusal('get_paid.more_than_came', 'That is more than can still go back. Nothing was sent.');
    case null:
      return null;
    // Something that was signed for this wallet contradicts itself. That ends with the day it was signed for.
    case 'money.wallet_held':
      return unseen();
    default:
      return new Refusal('get_paid.over', 'This can’t be paid from this wallet any more. Nothing was sent.');
  }
}
/**
 * What goes back can wait for these, until its own time is over. The first are up to whoever gives it back, the others are over by themselves. Payments
 * that they stopped are none of them: what was signed before those go again never goes, so it is given back anew.
 */
const THEIRS: ReadonlySet<string> = new Set<TakeNo>(['money.not_enough', 'money.over_day']);
const OURS: ReadonlySet<string> = new Set<TakeNo>(['money.wallet_held', 'money.refund_early', 'money.refund_unknown']);

interface Parts {
  readonly sql: Sql;
  readonly door: MoneyDoor;
  readonly settings: { readonly GET_PAID_RETRY_SECONDS: number };
  readonly log: { warn: (what: object, why: string) => void; error: (what: object, why: string) => void };
}

/**
 * The wallet that the app gave somebody pays from several parts of the app, and svc-money alone knows what all of them have promised. It is asked once
 * more than before, and never instead: everything this service looks at itself, it goes on looking at.
 *
 * Every check comes first. Then what was signed is written down as asked for, svc-money is asked, and only after its yes any of it is sent. A no throws
 * the signature away. While there is no answer it stays, and the same question is asked again, so nobody hears that nothing was sent about something
 * that still can be.
 *
 * Whoever buys without an account pays from a wallet that no other part of the app knows. Those promises are counted here alone.
 */
export class Promises {
  /** It answers, and has heard everything that was signed here. Until then nobody signs anything new from a wallet of ours. */
  told = false;
  /** It was asked once since this service began, whether or not it answered. Whoever buys without an account needs nobody's yes. */
  begun = false;
  /** A question got no answer. It may have lost what we told it, and telling it again changes nothing where it hasn't. */
  private tellsAgain = false;
  private going: Promise<void> | null = null;
  /** The part of it that somebody who presses may wait for. */
  private telling: Promise<void> = Promise.resolve();
  constructor(private readonly parts: Parts) {}

  /** The number of the next question. */
  async next(tx: Db): Promise<bigint> {
    const [row] = await tx<{ no: bigint }[]>`SELECT nextval('takes') AS no`;
    if (!row) throw new Error('a sequence without a number');
    return row.no;
  }

  /** The payments with the words for them. */
  private async rows(where: ReturnType<Db>): Promise<Promised[]> {
    const { sql } = this.parts;
    const all = await sql<(Omit<Asked, 'pay'> & { pay_id: string | null })[]>`
      SELECT p.*, coalesce(p.signed_at, p.created_at) AS signed_at, o.title, p.back_of AS pay_id,
        CASE WHEN p.kind = 'back' THEN m.name ELSE coalesce(o.shop, u.handle) END AS payee
      FROM payments p JOIN offers o ON o.id = p.offer_id JOIN members m ON m.id = p.member_id LEFT JOIN people u ON u.user_id = o.owner
      WHERE ${where} ORDER BY p.created_at, p.n`;
    const ids = all.flatMap((p) => p.pay_id ?? []);
    const pays = ids.length === 0 ? [] : await sql<PaymentRow[]>`SELECT * FROM payments WHERE id IN ${sql(ids)}`;
    const of = new Map(pays.map((p) => [p.id, p]));
    return all.map(({ pay_id, ...p }): Asked => ({ ...p, pay: pay_id === null ? null : (of.get(pay_id) ?? null) })).filter(isPromised);
  }

  /**
   * Said before anybody signs what goes back, so that it isn't counted as money that they pay. svc-money looks itself at what came. Where it doesn't see
   * that, the same payment counts like any other, and their limit decides.
   */
  async goesBack(back: PaymentRow, pay: PaymentRow): Promise<void> {
    await this.announce(back, pay).catch((err: unknown) => {
      throw err instanceof MoneyUnanswered ? unseen() : err;
    });
  }
  private async announce(back: PaymentRow, pay: PaymentRow): Promise<void> {
    const { from_wallet: wallet, to_wallet: to, nonce } = back;
    if (wallet === null || to === null || pay.from_wallet === null) return;
    const came = { from: pay.from_wallet, nonce: pay.nonce, ...(pay.seen_block !== null && { block: Number(pay.seen_block) }) };
    const what = {
      userId: back.owner,
      wallet,
      nonce,
      to,
      amount: toAmount(BigInt(back.units)),
      diesAt: toInstant(back.valid_before),
      came,
    };
    const said = await this.sure(() => this.parts.door.givesBack(what));
    if (!said.ok) this.parts.log.warn({ code: said.code }, 'what goes back counts as a payment');
  }

  /** Somebody else's wallet turned out to be one of ours, so svc-money hears of what was signed from it. */
  tellSoon(): void {
    this.tellsAgain = true;
  }

  /**
   * Asks for everything that was signed in one go. Without an answer it stays as it is, and the next round asks again.
   *
   * The price can fall while a question is open. Then what was signed first can still leave the wallet, so that question is asked to its end, at the amount
   * it was asked at, and only its answer decides what follows: after a yes the same promise is asked for less, and after a no the lower amount is a new
   * question. So nothing can go that nobody was asked for, and a no to the old price says nothing about the new one.
   *
   * True: it gives back a payment that svc-money doesn't see for good yet, and that is all it waits for.
   */
  async ask(no: bigint, isPressed = false, isAgain = false): Promise<boolean> {
    const { sql, door } = this.parts;
    // What is being stopped needs no yes: it is never sent.
    const rows = await this.rows(
      sql`p.take_no = ${no} AND p.asks AND p.stop_asked_at IS NULL AND p.dead_at IS NULL AND p.outcome IS NULL AND p.seen IS NULL`,
    );
    const [one] = rows;
    if (!one) return false;
    const time = await this.timeOf(one);
    if (time !== 'now') return time === 'early';
    const ask = async () => {
      // Another one opened since may stand in its place there. This one is signed, so it is said again, or it would count as money that they pay.
      for (const p of rows) if (p.kind === 'back' && p.pay !== null) await this.announce(p, p.pay);
      return this.sure(() =>
        door.take({
          userId: one.by_user,
          wallet: one.from_wallet,
          takes: rows.map((p) => ({ ...termsOf(p, askedOf(p)), signedAt: p.signed_at.toISOString() })),
        }),
      );
    };
    const said = await ask().catch((err: unknown) => {
      if (err instanceof MoneyUnanswered) return null;
      throw err;
    });
    if (said === null) return false;
    // One that was opened between the two calls took its place, and then this one counted as a payment. That no is for good, so it is said and asked once
    // more under a number of its own. Nothing was promised under the first.
    if (!said.ok && said.code === 'money.over_day' && !isAgain && rows.every((p) => p.kind === 'back' && p.promise_no === null)) {
      const again = await transact(sql, async (tx) => {
        const no = await this.next(tx);
        for (const p of rows) {
          const [moved] = await tx`UPDATE payments SET take_no = ${no}, sent_at = now() WHERE ${this.mine(tx, p)} RETURNING id`;
          if (!moved) return null;
        }
        return no;
      });
      if (again !== null) return this.ask(again, isPressed, true);
    }
    const next = await transact(sql, async (tx) => {
      const less = await this.next(tx);
      let isLess = false;
      for (const p of rows) {
        if (said.ok)
          await tx`
            UPDATE payments SET asks = false, promise_no = coalesce(promise_no, take_no), take_no = NULL, asked_units = NULL, no_code = NULL, sent_at = NULL, problem = NULL, short_since = NULL
            WHERE ${this.mine(tx, p)} AND units = ${askedOf(p).toString()}`;
        else await this.no(tx, p, { code: said.code, isPressed });
        // Signed for less since: that is a question of its own, under the promise that is there by now or under a new number. What just got a no was never
        // promised and never sent, so it is forgotten like after any other no. Told to svc-money later, it would hold that money for good.
        const [asked] = await tx`
          UPDATE payments SET promise_no = ${said.ok ? tx`coalesce(promise_no, take_no)` : tx`promise_no`}, take_no = ${less}, asked_units = units, no_code = NULL,
            was_units = ${said.ok ? tx`was_units` : tx`CASE WHEN promise_no IS NULL AND NOT was_sent THEN '{}' ELSE was_units END`},
            sent_at = NULL, problem = NULL, short_since = NULL
          WHERE ${this.mine(tx, p)} AND units < ${askedOf(p).toString()} AND (${said.ok} OR (stop_asked_at IS NULL AND dead_at IS NULL)) RETURNING id`;
        if (asked) isLess = true;
      }
      return isLess ? less : null;
    });
    if (next !== null) return this.ask(next, isPressed);
    return !said.ok && said.code === 'money.refund_early';
  }
  /**
   * Somebody stands there to send what goes back. svc-money sees a moment after us that the payment is there for good, so they wait for that here and don't
   * have to press again. It is the same question that the rounds ask, so a no is said to them, and without a yes nothing is handed out.
   */
  async isEarly(id: string): Promise<boolean> {
    for (const end = Date.now() + LONGEST_MS; ; await sleep(AGAIN_MS)) {
      const [row] = await this.parts.sql<{ no: bigint }[]>`
        SELECT take_no AS no FROM payments WHERE id = ${id} AND take_no IS NOT NULL AND asks AND problem IS NULL`;
      if (!row || !(await this.ask(row.no))) return false;
      if (Date.now() + AGAIN_MS > end) return true;
    }
  }
  /** Still the question that was asked, and nothing has become of it meanwhile. */
  private mine(tx: Db, p: Promised) {
    return tx`id = ${p.id} AND take_no = ${p.take_no} AND asks AND asked_units IS NOT DISTINCT FROM ${p.asked_units} AND outcome IS NULL AND seen IS NULL`;
  }
  private async no(tx: Db, p: Promised, { code, isPressed }: { code: TakeNo; isPressed: boolean }): Promise<void> {
    const mine = tx`${this.mine(tx, p)} AND units = ${askedOf(p).toString()}`;
    // It had its yes at a higher amount, and that one can arrive at any moment. For less it goes all the same.
    if (p.promise_no !== null) await tx`UPDATE payments SET asks = false, take_no = NULL, asked_units = NULL WHERE ${mine}`;
    // Whoever gives back has said so and gone, and the money can still come: the signature stays, and a new question is asked later.
    else if (p.kind === 'back' && (OURS.has(code) || (!isPressed && THEIRS.has(code))))
      await tx`
        UPDATE payments SET take_no = ${await this.next(tx)}, no_code = ${code}, sent_at = now(),
          problem = ${OURS.has(code) ? null : code === 'money.not_enough' ? 'money' : 'paused'},
          short_since = CASE WHEN ${code === 'money.not_enough'} THEN coalesce(short_since, extract(epoch FROM now())::bigint) END WHERE ${mine}`;
    else
      await tx`
        UPDATE payments SET asks = false, take_no = NULL, asked_units = NULL, signature = NULL, signed_at = NULL, was_units = '{}', no_code = ${code},
          dead_at = CASE WHEN ${p.kind === 'back' && !isPressed} THEN now() END WHERE ${mine} AND stop_asked_at IS NULL AND dead_at IS NULL`;
  }
  /** Money goes back once the payment it came with can't be undone any more, and svc-money sees that with its own eyes. */
  private async timeOf(p: Promised): Promise<'now' | 'early' | 'unseen'> {
    if (p.pay === null) return 'now';
    if (p.pay.outcome !== 'paid') return 'early';
    const key = givesBack(p);
    if (key === null || p.pay.by_user === null || p.pay.from_wallet === null) return 'now';
    const whose = { userId: p.pay.by_user, wallet: p.pay.from_wallet };
    return this.sure(() => this.parts.door.read({ ...whose, key })).then(
      (one) => (one?.state === 'final' ? 'now' : 'early'),
      (err: unknown) => {
        if (err instanceof MoneyUnanswered) return 'unseen';
        throw err;
      },
    );
  }
  private async sure<T>(ask: () => Promise<T>): Promise<T> {
    try {
      return await ask();
    } catch (err) {
      if (err instanceof MoneyUnanswered) {
        this.tellsAgain = true;
        this.parts.log.warn({ err: messageOf(err) }, 'nobody could say what is promised');
      }
      throw err;
    }
  }

  /**
   * Whether it has heard everything by now. One answer can be lost or late on a busy day, and then whoever presses waits for the next one instead of
   * reading that nobody can see the network. The first look may be one that was on its way already, so there are two.
   */
  async hears(): Promise<boolean> {
    if (this.told) return true;
    const end = sleep(LONGEST_MS, undefined, { ref: false });
    for (let looks = 0; looks < 2 && !this.told; looks++) {
      this.round();
      await Promise.race([this.telling, end]);
      // It failed, and is over in a moment. Only then does the next look begin anew.
      if (!this.told) await Promise.race([this.going, end]);
    }
    return this.told;
  }
  /** Beside the rounds that look at the network, and never in their way: one that doesn't answer is slow. */
  round(): void {
    this.going ??= this.once().finally(() => (this.going = null));
  }
  async stop(): Promise<void> {
    await this.going;
  }
  private async once(): Promise<void> {
    try {
      const telling = this.tell();
      this.telling = telling.catch(() => undefined);
      await telling;
      await this.askAgain();
    } catch (err) {
      this.told = false;
      this.parts.log.warn({ err: messageOf(err) }, 'what was signed could not be told');
    }
    this.begun = true;
  }

  /**
   * Everything that was signed and can still go, at the start and whenever svc-money may have forgotten it. It can leave the wallet whatever anybody
   * thinks of it, so it is only told.
   */
  private async tell(): Promise<void> {
    const { sql, door, log } = this.parts;
    if (this.told && !this.tellsAgain) {
      // Whether it still answers. Nobody may have asked it for hours, and whoever comes wants to buy.
      await door.carry({ rows: [], last: false });
      return;
    }
    this.tellsAgain = false;
    const open = await this.rows(
      sql`p.signature IS NOT NULL AND p.outcome IS NULL AND p.by_user IS NOT NULL AND NOT (p.asks AND p.promise_no IS NULL)`,
    );
    const rows = (all: readonly Promised[], units: (p: Promised) => bigint): Carry['rows'] =>
      all.map((p) => ({ userId: p.by_user, wallet: p.from_wallet, signedAt: p.signed_at.toISOString(), ...termsOf(p, units(p)) }));
    // First the most that was signed under a number, and then what it costs since the price fell.
    const lower = open.filter((p) => mostOf(p) !== BigInt(p.units));
    for (const all of [rows(open, mostOf), rows(lower, (p) => BigInt(p.units))])
      for (let i = 0; i < all.length; i += MOST_CARRIED_AT_ONCE)
        // Nothing more is promised from that wallet until it is over. Everybody else goes on.
        for (const held of await door.carry({ rows: all.slice(i, i + MOST_CARRIED_AT_ONCE), last: false }))
          log.error(held, 'something that was signed contradicts what svc-money knows');
    await sql`UPDATE payments SET promise_no = 0 WHERE id IN (SELECT unnest(${open.map((p) => p.id)}::uuid[])) AND promise_no IS NULL`;
    await door.carry({ rows: [], last: true });
    this.told = true;
  }
  /** What was signed and got no answer yet, and what goes back once it can. */
  private async askAgain(): Promise<void> {
    const { sql, settings, log } = this.parts;
    const open = await sql<{ no: bigint }[]>`
      SELECT take_no AS no FROM payments WHERE asks AND stop_asked_at IS NULL AND dead_at IS NULL AND outcome IS NULL AND seen IS NULL
        AND (sent_at IS NULL OR sent_at < now() - ${settings.GET_PAID_RETRY_SECONDS} * interval '1 second'
          -- svc-money sees a moment after us that the payment is there for good, and whoever waits for a refund waits for no more than that.
          OR (no_code = 'money.refund_early' AND sent_at < now() - interval '3 seconds')) GROUP BY take_no ORDER BY min(looked_at) NULLS FIRST, take_no LIMIT 100`;
    // One that never gets an answer keeps none of the others waiting for theirs.
    for (const { no } of open)
      await this.ask(no).catch((err: unknown) => log.warn({ err: messageOf(err) }, 'a question to svc-money went wrong'));
  }
}
