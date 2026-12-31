import { messageOf, Refusal } from '@intafaced/feature-kit';
import { MOST_AT_ONCE, MoneyUnanswered, toInstant, type Carry, type MoneyDoor, type TakeNo, type Terms } from '@intafaced/money-contract';
import type { Address } from 'viem';
import type { Sql } from './db.js';
import { toAmount, toUnits } from './money.js';
import type { PaymentRow } from './rows.js';

const PAGE = 100;
export const keyOf = (id: string): string => `payment:${id}`;

/** What is paid, with what its payer is shown about it. */
export interface Promised extends PaymentRow {
  readonly title: string;
  /** Who is paid, as whoever pays knows them. */
  readonly payee: string | null;
  readonly member_user: string | null;
}
type Told = Promised & { readonly by_user: string; readonly signed_at: Date };

/** One line, as it is shown among everything else that somebody paid. */
const oneLine = (text: string, most: number): string =>
  text.replace(/[\p{Cc}\p{Zl}\p{Zp}\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu, ' ').slice(0, most);

/** `refunds`: the payment it gives back, where that was promised there too. Whoever paid without an account of ours never was. */
const termsOf = (p: Promised, units: bigint, refunds: string | null = null): Terms => ({
  key: keyOf(p.id),
  amount: toAmount(units),
  to: p.to_wallet,
  toUser: p.kind === 'back' ? p.member_user : p.owner,
  nonce: p.nonce,
  validFrom: p.valid_after === 0n ? null : toInstant(p.valid_after),
  diesAt: toInstant(p.valid_before),
  what: {
    kind: p.kind === 'back' ? 'refund' : p.covers_from === null ? 'purchase' : 'membership',
    title: oneLine(p.title, 200),
    payee: oneLine(p.payee ?? '', 80) || null,
  },
  refunds,
});
/** An earlier signature is still good at the token, so the most that was ever signed is what can leave. */
const mostOf = (p: PaymentRow): bigint => p.was_units.map(BigInt).reduce((a, b) => (a > b ? a : b), BigInt(p.units));

const unseen = () => new Refusal('get_paid.network_unseen', 'We can’t see the network right now. Nothing was sent. Try again in a moment.');
const saidNo = (code: TakeNo): Error => {
  switch (code) {
    case 'money.not_enough':
      return new Refusal('get_paid.not_enough', 'There isn’t enough in this wallet for it.');
    case 'money.over':
    case 'money.number_used':
      return new Refusal('get_paid.over', 'It is too late for this one.');
    case 'money.off':
      return new Refusal('get_paid.wallet_off', 'You turned payments from your wallet off. Nothing was sent.');
    case 'money.over_day':
      return new Refusal('get_paid.over_day', 'That is more than you let go in 24 hours. Nothing was sent.');
    case 'money.refund_unknown':
      // It has arrived here, and the other one's look at the network is a moment behind ours.
      return unseen();
    case 'money.refund_too_much':
      return new Refusal('get_paid.more_than_came', 'That is more than can still go back.');
    default:
      return new Error(`svc-money refused what only it and we know of: ${code}`);
  }
};

interface Parts {
  readonly sql: Sql;
  readonly door: MoneyDoor;
  readonly log: { warn: (what: object, why: string) => void };
}
interface Payer {
  readonly userId: string;
  readonly wallet: Address;
}

/**
 * The wallet that the app gave somebody pays from several parts of the app, and svc-money alone knows what all of them have promised. It is asked once
 * more than before, and never instead: everything this service looks at itself, it goes on looking at. Without its yes nothing is written down as
 * signed, so nothing is sent.
 *
 * Whoever buys without an account pays from a wallet that no other part of the app knows. Those promises are counted here alone.
 */
export class Promises {
  /** Everything that was signed before has been told since this service began, or since the other one last didn't answer. */
  private told = false;
  /** Once since this service began. Until then it can't take a signature, so nobody is sent to it yet. */
  begun = false;
  private going: Promise<void> | null = null;
  constructor(private readonly parts: Parts) {}

  /** The payments with the words for them. */
  private rows(ids: readonly string[]): Promise<Promised[]> {
    const { sql } = this.parts;
    return sql<Promised[]>`
      SELECT p.*, o.title, m.user_id AS member_user, CASE WHEN p.kind = 'back' THEN m.name ELSE u.handle END AS payee
      FROM payments p JOIN offers o ON o.id = p.offer_id JOIN members m ON m.id = p.member_id LEFT JOIN people u ON u.user_id = o.owner
      WHERE p.id IN ${sql(ids)} ORDER BY p.n`;
  }

  /**
   * Before a signature is written down. `units`: what is signed now, which can be less than before under the same number. The same again is the same
   * promise, so an answer that got lost costs nothing: whoever pressed presses again.
   */
  async take({ userId, wallet }: Payer, signed: readonly { readonly id: string; readonly units: string }[]): Promise<void> {
    if (!this.told) throw unseen();
    const units = new Map(signed.map((p) => [p.id, BigInt(p.units)]));
    const rows = await this.rows([...units.keys()]);
    const takes: Terms[] = [];
    for (const p of rows) takes.push(termsOf(p, units.get(p.id) ?? BigInt(p.units), await this.refundOf(p)));
    // A later month isn't subtracted before its day, so only the first of these can be more than there is.
    for (let i = 0; i < takes.length; i += MOST_AT_ONCE) {
      const some = takes.slice(i, i + MOST_AT_ONCE);
      const said = await this.sure(async (door) => {
        const first = await door.take({ userId, wallet, takes: some });
        if (first.ok || first.code !== 'money.key_used') return first;
        // It was asked for at another price and nobody signed it then. What has a signature stays as it is there.
        const bare = new Set(rows.filter((p) => p.signature === null).map((p) => keyOf(p.id)));
        for (const { key } of some) if (bare.has(key)) await door.letGo(key);
        return door.take({ userId, wallet, takes: some });
      });
      if (!said.ok) throw saidNo(said.code);
    }
  }
  /** Only for what has gone from here, and can never be signed any more. */
  async letGo(id: string): Promise<void> {
    await this.sure((door) => door.letGo(keyOf(id)));
  }
  private async refundOf(p: PaymentRow): Promise<string | null> {
    if (p.back_of === null) return null;
    const key = keyOf(p.back_of);
    return (await this.sure((door) => door.read(key))) === null ? null : key;
  }

  /** What this wallet has left, with everything that any part of the app has promised. */
  async free(payer: Payer): Promise<bigint> {
    if (!this.told) throw unseen();
    return this.sure(async (door) => {
      const { free } = await door.purse(payer);
      if (free === null) throw new MoneyUnanswered('the network can’t be seen there');
      return toUnits(free);
    });
  }
  private async sure<T>(ask: (door: MoneyDoor) => Promise<T>): Promise<T> {
    try {
      return await ask(this.parts.door);
    } catch (err) {
      if (!(err instanceof MoneyUnanswered)) throw err;
      // It may have lost what we told it. Telling it again changes nothing where it hasn't.
      this.told = false;
      this.parts.log.warn({ err: messageOf(err) }, 'nobody could say what is promised');
      throw unseen();
    }
  }

  /** Beside the rounds that look at the network, and never in their way: one that doesn't answer is slow. */
  round(): void {
    if (this.told) return;
    this.going ??= this.tell()
      .catch((err: unknown) => this.parts.log.warn({ err: messageOf(err) }, 'what was signed could not be told'))
      .finally(() => (this.going = null));
  }
  async stop(): Promise<void> {
    await this.going;
  }

  /**
   * What was signed before anybody was asked, or before the other one forgot it. It can leave the wallet whatever anybody thinks of it, so it is only
   * told. Nothing new is signed here before all of it has been heard.
   */
  private async tell(): Promise<void> {
    const { sql, door } = this.parts;
    const open = await sql<Told[]>`
      SELECT p.*, o.title, m.user_id AS member_user, CASE WHEN p.kind = 'back' THEN m.name ELSE u.handle END AS payee,
        CASE WHEN p.kind = 'back' THEN p.owner ELSE m.user_id END AS by_user, coalesce(p.signed_at, p.created_at) AS signed_at
      FROM payments p JOIN offers o ON o.id = p.offer_id JOIN members m ON m.id = p.member_id LEFT JOIN people u ON u.user_id = o.owner
      WHERE p.signature IS NOT NULL AND p.outcome IS NULL AND (p.kind = 'back' OR m.user_id IS NOT NULL) ORDER BY p.created_at, p.n`;
    const gives = new Map<string, string | null>();
    for (const p of open) gives.set(p.id, p.back_of !== null && (await door.read(keyOf(p.back_of))) !== null ? keyOf(p.back_of) : null);
    const rows = (all: readonly Told[], units: (p: Told) => bigint): Carry['rows'] =>
      all.map((p) => ({
        userId: p.by_user,
        wallet: p.from_wallet,
        signedAt: p.signed_at.toISOString(),
        ...termsOf(p, units(p), gives.get(p.id) ?? null),
      }));
    // First the most that was signed under a number, and then what it costs since the price fell.
    const lower = open.filter((p) => mostOf(p) !== BigInt(p.units));
    for (const all of [rows(open, mostOf), rows(lower, (p) => BigInt(p.units))])
      for (let i = 0; i < all.length; i += PAGE) await door.carry({ rows: all.slice(i, i + PAGE), last: false });
    await door.carry({ rows: [], last: true });
    this.told = this.begun = true;
  }
}
