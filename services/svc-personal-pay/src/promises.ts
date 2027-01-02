import { hexOf, messageOf, Refusal } from '@intafaced/feature-kit';
import { MoneyUnanswered, toInstant, type Carry, type MoneyDoor, type Purse, type TakeNo, type Terms } from '@intafaced/money-contract';
import type { Address } from 'viem';
import type { Db, Sql } from './db.js';
import { frozen } from './freeze.js';
import { toAmount, toUnits } from './money.js';
import { otherAccount } from './people.js';
import type { LinkRow, PaymentRow } from './rows.js';
import { isFixed, isStraight, payerOfSpend, spendTermsOf, type Fixed, type SpendRow } from './spends.js';

const PAGE = 100;

/** What svc-money knows one try by. `0`: signed before anybody was asked. */
type Tried = { readonly id: string; readonly take_no: bigint | null };
export const paymentKey = ({ id, take_no, kept_no }: Tried & { readonly kept_no: bigint | null }): string =>
  `payment:${id}:${kept_no ?? take_no ?? 0}`;
const spendKey = ({ id, take_no }: Tried): string => `spend:${id}:${take_no ?? 0}`;
export const linkKey = ({ id, take_no }: Tried): string => `link:${id}:${take_no ?? 0}`;

/** One line, as it is shown among everything else that somebody paid. */
const oneLine = (text: string): string => text.replace(/[\p{Cc}\p{Zl}\p{Zp}\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu, ' ').slice(0, 200);

/** An address as the app shows it everywhere. */
const shortOf = (address: Address): string => `${address.slice(0, 6)}…${address.slice(-4)}`;

const termsOfPayment = (p: PaymentRow): Terms => ({
  key: paymentKey(p),
  amount: toAmount(BigInt(p.units)),
  to: p.to_wallet,
  toUser: p.to_user,
  nonce: p.nonce,
  validFrom: p.valid_after === 0n ? null : toInstant(p.valid_after),
  diesAt: toInstant(p.valid_before),
  what: { kind: 'person', title: oneLine(p.note), payee: p.to_user === null ? shortOf(p.to_wallet) : oneLine(p.to_handle) || null },
  refunds: null,
});
/** What leaves the wallet goes into the contract that keeps it. Who gets it from there is another matter, and none of the wallet's. */
const termsOfLink = (l: LinkRow, vault: Address): Terms => ({
  key: linkKey(l),
  amount: toAmount(BigInt(l.units)),
  to: hexOf(vault.toLowerCase()),
  toUser: null,
  nonce: l.link_id,
  validFrom: null,
  diesAt: toInstant(l.put_in_before),
  what: { kind: 'link', title: oneLine(l.note), payee: null },
  refunds: null,
});

/** As with a link: what leaves the wallet goes into our contract. Whoever reads it later sees who was paid and for what. */
const termsOfSpend = (s: Fixed, pay: Address): Terms => ({
  key: spendKey(s),
  amount: toAmount(BigInt(s.units)),
  to: isStraight(s) ? s.partner : hexOf(pay.toLowerCase()),
  toUser: null,
  nonce: s.spend_id,
  validFrom: null,
  diesAt: toInstant(s.put_in_before),
  what: { kind: 'purchase', title: oneLine(s.title), payee: oneLine(s.payee).slice(0, 80) || null },
  refunds: null,
  ...(s.card_wallet !== null && { by: hexOf(spendTermsOf(s).payer.toLowerCase()) }),
  ...(s.from_savings !== null && { beside: toAmount(BigInt(s.from_savings)) }),
});

/** It doesn't say that nothing was sent: the same press on another device, or the one before this, can still be on its way through here. */
export const unseen = () =>
  new Refusal(
    'personal_pay.network_unseen',
    'We can’t see the network right now. Try again in a moment. However often you press, it goes out only once.',
  );
/** The signature is gone, so each of these is true for good. */
export const saidNo = (code: TakeNo): Error => {
  switch (code) {
    case 'money.not_enough':
      return new Refusal('personal_pay.not_enough', 'There isn’t enough in your wallet for this.');
    case 'money.over':
    case 'money.number_used':
      return new Refusal('personal_pay.over', 'It is too late for this one.');
    case 'money.off':
      return new Refusal('personal_pay.wallet_off', 'You turned payments from your wallet off. Nothing was sent.');
    case 'money.over_day':
      return new Refusal('personal_pay.over_day', 'That is more than can leave in 24 hours. Nothing was sent.');
    case 'money.frozen':
      return frozen();
    case 'money.other_owner':
      return otherAccount();
    case 'money.wallet_held':
      return unseen();
    default:
      return new Error(`svc-money refused what only it and we know of: ${code}`);
  }
};

interface Parts {
  readonly sql: Sql;
  readonly door: MoneyDoor;
  readonly vault: Address;
  readonly pay: Address;
  readonly log: { warn: (what: object, why: string) => void; error: (what: object, why: string) => void };
}
interface Whose {
  readonly id: string;
  readonly wallet: string;
}

/**
 * One wallet, several parts of the app that pay from it, and one place that knows what is promised. It is asked once more than before, and never instead:
 * everything this service looks at itself, it goes on looking at.
 *
 * Every check comes first, then what was signed is written down as asked for, then svc-money is asked, and only its yes makes a signature of it that is
 * sent. A no throws it away. While there is no answer it stays, and the same question is asked again, so nobody is told that nothing was sent about
 * something that still can be.
 */
export class Promises {
  /**
   * It answers, and has heard everything that was signed here. Until then nothing new is signed, and nobody is sent to this service.
   */
  told = false;
  /** A question got no answer. It may have lost what we told it, and telling it again changes nothing where it hasn't. */
  private tellsAgain = false;
  /** The last one that `tellBack` came to. The next round goes on behind it, so what nobody can answer for keeps nobody else waiting. */
  private toldTo = '00000000-0000-0000-0000-000000000000';
  constructor(private readonly parts: Parts) {}

  /** The number of the next question. */
  async next(tx: Db): Promise<bigint> {
    const [row] = await tx<{ no: bigint }[]>`SELECT nextval('takes') AS no`;
    if (!row) throw new Error('a sequence without a number');
    return row.no;
  }

  /** Asks for everything that was signed in one go. Without an answer it stays as it is, and the next round asks. Throws the no, once nothing is left of it. */
  async take(no: bigint): Promise<void> {
    const { sql, door, vault, pay } = this.parts;
    // What is being stopped or taken back needs no yes: it is never sent.
    const [payments, links, spends] = await Promise.all([
      sql<PaymentRow[]>`
        SELECT * FROM payments WHERE take_no = ${no} AND asked_signature IS NOT NULL AND stop_asked_at IS NULL AND outcome IS NULL ORDER BY place, id`,
      sql<
        LinkRow[]
      >`SELECT * FROM links WHERE take_no = ${no} AND asked_signature IS NOT NULL AND back_signature IS NULL AND outcome IS NULL`,
      sql<SpendRow[]>`SELECT * FROM spends WHERE take_no = ${no} AND asked_signature IS NOT NULL AND outcome IS NULL`.then((all) =>
        all.filter(isFixed),
      ),
    ]);
    const [payment, link, spend] = [payments[0], links[0], spends[0]];
    const payer = spend && payerOfSpend(spend);
    const who = payment
      ? { userId: payment.from_user, wallet: payment.from_wallet }
      : link
        ? { userId: link.owner, wallet: link.from_wallet }
        : payer && { userId: payer.id, wallet: payer.wallet };
    if (!who) {
      // Somebody else has heard the answer. A no takes the number away.
      const [left] = await sql`SELECT 1 FROM payments WHERE take_no = ${no} UNION ALL SELECT 1 FROM links WHERE take_no = ${no}
        UNION ALL SELECT 1 FROM spends WHERE take_no = ${no}`;
      if (!left) throw unseen();
      return;
    }
    // Since when they have wanted it: what was signed before they let payments go again never goes by itself, however late the question gets there.
    const signedAt = (row: { readonly signed_at: Date | null; readonly created_at: Date }) =>
      (row.signed_at ?? row.created_at).toISOString();
    const takes = [
      ...payments.map((p) => ({ ...termsOfPayment(p), signedAt: signedAt(p) })),
      ...links.map((l) => ({ ...termsOfLink(l, vault), signedAt: signedAt(l) })),
      ...spends.map((s) => ({ ...termsOfSpend(s, pay), signedAt: signedAt(s) })),
    ];
    const said = await this.sure(() => door.take({ ...who, takes })).catch((err: unknown) => {
      if (err instanceof MoneyUnanswered) return null;
      throw err;
    });
    if (said === null) return;
    // The question can have waited for so long that the first of them are over. Those are never sent, and the others go on.
    const ended = new Set(said.ok ? said.promises.filter((one) => one.state === 'released').map((one) => one.key) : []);
    const never = payments.filter((p) => ended.has(paymentKey(p))).map((p) => p.id);
    await sql.begin(async (tx) => {
      const none = tx`asked_signature = NULL, signed_at = NULL, take_no = NULL`;
      if (said.ok) {
        const yes = tx`signature = asked_signature, asked_signature = NULL, promised_at = now()`;
        await tx`UPDATE payments SET ${none}, kept_no = NULL WHERE id IN (SELECT unnest(${never}::uuid[])) AND take_no = ${no} AND asked_signature IS NOT NULL
          AND stop_asked_at IS NULL AND outcome IS NULL`;
        await tx`UPDATE payments SET ${yes} WHERE take_no = ${no} AND asked_signature IS NOT NULL AND outcome IS NULL`;
        await tx`UPDATE links SET ${yes} WHERE take_no = ${no} AND asked_signature IS NOT NULL AND outcome IS NULL`;
        await tx`UPDATE spends SET ${yes} WHERE take_no = ${no} AND asked_signature IS NOT NULL AND outcome IS NULL`;
      } else {
        // Whoever signs again asks a new question, also about one that had its yes before a freeze.
        await tx`UPDATE payments SET ${none}, kept_no = NULL, said_no = ${said.code} WHERE take_no = ${no} AND asked_signature IS NOT NULL AND stop_asked_at IS NULL AND outcome IS NULL`;
        await tx`UPDATE links SET ${none}, said_no = ${said.code} WHERE take_no = ${no} AND asked_signature IS NOT NULL AND back_signature IS NULL AND outcome IS NULL`;
        await tx`UPDATE spends SET ${none}, said_no = ${said.code} WHERE take_no = ${no} AND asked_signature IS NOT NULL AND outcome IS NULL`;
      }
    });
    if (!said.ok) throw saidNo(said.code);
  }
  private async sure<T>(ask: () => Promise<T>): Promise<T> {
    try {
      return await ask();
    } catch (err) {
      // Everybody else can go on: as long as it hasn't heard everything it says no such thing as a yes.
      if (err instanceof MoneyUnanswered) {
        this.tellsAgain = true;
        this.parts.log.warn({ err: messageOf(err) }, 'nobody could say what is promised');
      }
      throw err;
    }
  }

  /** What this wallet has, what any part of the app has promised of it, and what is left. Nobody answers: a refusal, and nothing was signed. */
  async purse({ id, wallet }: Whose): Promise<Purse> {
    if (!this.told) throw unseen();
    try {
      return await this.sure(() => this.parts.door.purse({ userId: id, wallet }));
    } catch (err) {
      if (messageOf(err) === 'money.other_owner') throw otherAccount();
      throw err instanceof MoneyUnanswered ? unseen() : err;
    }
  }
  async free(whose: Whose): Promise<bigint> {
    const { free } = await this.purse(whose);
    if (free === null) throw unseen();
    return toUnits(free);
  }

  /** One round of the watch. */
  async round(): Promise<void> {
    try {
      await this.tell();
      await this.askAgain();
      await this.tellBack();
      await this.tellAsks();
    } catch (err) {
      this.told = false;
      this.parts.log.warn({ err: messageOf(err) }, 'what was signed could not be told');
    }
  }

  /**
   * Everything that was signed and can still go, at the start and whenever svc-money may have forgotten it. It can leave the wallet whatever anybody
   * thinks of it, so it is only told. From the moment the list is read no copy of this service writes a signature down without a yes, so none is missing.
   */
  private async tell(): Promise<void> {
    const { sql, vault, pay, door, log } = this.parts;
    if (this.told && !this.tellsAgain) {
      // Whether it still answers. Nobody may have asked it for hours, and whoever is sent here wants to pay.
      await door.carry({ rows: [], last: false });
      return;
    }
    this.tellsAgain = false;
    await sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended('personal-pay:handed-over', 0))`;
      await tx`INSERT INTO handed_over DEFAULT VALUES ON CONFLICT DO NOTHING`;
    });
    const signed = sql`coalesce(signed_at, created_at) AS signed_at`;
    const [payments, links, spends] = await Promise.all([
      sql<(PaymentRow & Signed)[]>`SELECT *, ${signed} FROM payments WHERE signature IS NOT NULL AND outcome IS NULL ORDER BY created_at`,
      sql<(LinkRow & Signed)[]>`SELECT *, ${signed} FROM links WHERE signature IS NOT NULL AND outcome IS NULL ORDER BY created_at`,
      sql<(SpendRow & Signed)[]>`SELECT *, ${signed} FROM spends WHERE signature IS NOT NULL AND outcome IS NULL ORDER BY created_at`.then(
        (all) => all.flatMap((s) => (isFixed(s) ? [s] : [])),
      ),
    ]);
    const all: Carry['rows'] = [
      ...payments.map((p) => ({ userId: p.from_user, wallet: p.from_wallet, signedAt: p.signed_at.toISOString(), ...termsOfPayment(p) })),
      ...links.map((l) => ({ userId: l.owner, wallet: l.from_wallet, signedAt: l.signed_at.toISOString(), ...termsOfLink(l, vault) })),
      ...spends.map((s) => ({
        userId: payerOfSpend(s).id,
        wallet: payerOfSpend(s).wallet,
        signedAt: (s.signed_at ?? s.created_at).toISOString(),
        ...termsOfSpend(s, pay),
      })),
    ];
    for (let i = 0; i < all.length; i += PAGE)
      // Nothing more is promised from that wallet until it is over. Everybody else goes on.
      for (const held of await door.carry({ rows: all.slice(i, i + PAGE), last: false }))
        log.error(held, 'something that was signed contradicts what svc-money knows');
    await sql`UPDATE payments SET promised_at = now() WHERE id IN (SELECT unnest(${payments.map((p) => p.id)}::uuid[])) AND promised_at IS NULL`;
    await sql`UPDATE links SET promised_at = now() WHERE id IN (SELECT unnest(${links.map((l) => l.id)}::uuid[])) AND promised_at IS NULL`;
    await sql`UPDATE spends SET promised_at = now() WHERE id IN (SELECT unnest(${spends.map((s) => s.id)}::uuid[])) AND promised_at IS NULL`;
    await door.carry({ rows: [], last: true });
    this.told = true;
  }

  /** What came out of the contract again, as soon as the network shows it and once more when it is for good: then it counts for no limit any more. */
  private async tellBack(): Promise<void> {
    const { sql, door, log } = this.parts;
    const all = await sql<
      (SpendRow & { txs: string[]; sure: boolean; is_back: boolean; back_told: string | null; parts: { tx: string; units: string }[] })[]
    >`
      SELECT * FROM (
        SELECT s.*, b.txs, b.sure,
          (SELECT coalesce(json_agg(json_build_object('tx', r.seen_tx, 'units', r.units::text)), '[]'::json) FROM spend_refunds r
            WHERE r.spend = s.id AND r.came_tx IS NOT NULL AND r.seen_tx = ANY(b.txs)) AS parts,
          COALESCE(s.outcome, s.seen) = 'returned' AS is_back,
          array_to_string(b.txs, ' ') || CASE WHEN b.sure THEN ' sure' ELSE '' END AS telling
        FROM spends s CROSS JOIN LATERAL (
          SELECT array_agg(tx ORDER BY tx) AS txs, bool_and(sure) AS sure FROM (
            SELECT s.seen_tx AS tx, s.outcome IS NOT NULL AS sure WHERE COALESCE(s.outcome, s.seen) = 'returned' AND s.seen_tx IS NOT NULL
            UNION SELECT r.seen_tx, r.outcome IS NOT NULL FROM spend_refunds r
              WHERE r.spend = s.id AND COALESCE(r.outcome, r.seen) = 'arrived' AND r.seen_tx IS NOT NULL) x) b
        WHERE s.promised_at IS NOT NULL AND s.from_wallet IS NOT NULL AND s.card_owner IS NULL AND b.txs IS NOT NULL) its
      WHERE telling IS DISTINCT FROM back_told ORDER BY id <= ${this.toldTo}, id LIMIT ${PAGE}`;
    this.toldTo = all.at(-1)?.id ?? this.toldTo;
    for (const s of all)
      try {
        // After parts of it came back, the last one brings what was left.
        const left = s.parts.reduce((rest, { units }) => rest - BigInt(units), BigInt(s.units));
        const parts = s.is_back && s.seen_tx !== null && s.parts.length > 0 ? [...s.parts, { tx: s.seen_tx, units: left }] : s.parts;
        const { sure } = await door.cameBack({
          userId: s.owner,
          wallet: s.from_wallet ?? '',
          key: spendKey(s),
          transactions: s.txs,
          ...(isStraight(s) && {
            straight: true,
            parts: parts.map(({ tx, units }) => ({ transaction: tx, amount: toAmount(BigInt(units)) })),
          }),
        });
        // It may not have seen yet that this is for good. Then it is told again.
        if (s.sure && !sure) continue;
        await sql`UPDATE spends SET back_told = ${s.txs.join(' ') + (s.sure ? ' sure' : '')} WHERE id = ${s.id}`;
      } catch (err) {
        log.warn({ err: messageOf(err) }, 'what came back could not be told');
      }
  }

  /** What waits for the yes of a card's owner. They have a few minutes, so their phone hears of it as soon as it is asked. */
  private async tellAsks(): Promise<void> {
    const { sql, door, log } = this.parts;
    const all = await sql<SpendRow[]>`
      SELECT * FROM spends WHERE ask_at IS NOT NULL AND ask_told_at IS NULL AND NOT is_signed AND held_at IS NULL AND outcome IS NULL AND seen IS NULL
        AND ask_at > now() - interval '4 minutes' ORDER BY ask_at LIMIT ${PAGE}`;
    for (const s of all.filter(isFixed))
      try {
        await door.cardAsks({ userId: payerOfSpend(s).id, key: spendKey(s), amount: toAmount(BigInt(s.units)) });
        await sql`UPDATE spends SET ask_told_at = now() WHERE id = ${s.id}`;
      } catch (err) {
        log.warn({ err: messageOf(err) }, 'a question to a card’s owner could not be told');
      }
  }

  /** What was signed and got no answer yet. */
  private async askAgain(): Promise<void> {
    const { sql, log } = this.parts;
    const open = await sql<{ no: bigint }[]>`
      SELECT take_no AS no FROM payments WHERE asked_signature IS NOT NULL AND stop_asked_at IS NULL AND outcome IS NULL
      UNION SELECT take_no FROM links WHERE asked_signature IS NOT NULL AND back_signature IS NULL AND outcome IS NULL
      UNION SELECT take_no FROM spends WHERE asked_signature IS NOT NULL AND outcome IS NULL ORDER BY no LIMIT ${PAGE}`;
    // One that never gets an answer keeps none of the others waiting for theirs.
    for (const { no } of open)
      await this.take(no).catch((err: unknown) => log.warn({ err: messageOf(err) }, 'something that was signed got a no'));
  }
}
interface Signed {
  readonly signed_at: Date;
}
