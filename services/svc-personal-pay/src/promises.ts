import { hexOf, messageOf, Refusal } from '@intafaced/feature-kit';
import { MoneyUnanswered, toInstant, type Carry, type MoneyDoor, type TakeNo, type Terms } from '@intafaced/money-contract';
import type { Address } from 'viem';
import type { Db, Sql } from './db.js';
import { toAmount, toUnits } from './money.js';
import type { LinkRow, PaymentRow } from './rows.js';

const PAGE = 100;
/** Whoever was asked and didn't hear it yet: a call that is on its way for so long is lost. */
const HEARD_AFTER_SECONDS = 60;

export const paymentKey = (id: string): string => `payment:${id}`;
export const linkKey = (id: string): string => `link:${id}`;

/** One line, as it is shown among everything else that somebody paid. */
const oneLine = (text: string): string => text.replace(/[\p{Cc}\p{Zl}\p{Zp}\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu, ' ').slice(0, 200);

const termsOfPayment = (p: PaymentRow): Terms => ({
  key: paymentKey(p.id),
  amount: toAmount(BigInt(p.units)),
  to: p.to_wallet,
  toUser: p.to_user,
  nonce: p.nonce,
  validFrom: p.valid_after === 0n ? null : toInstant(p.valid_after),
  diesAt: toInstant(p.valid_before),
  what: { kind: 'person', title: oneLine(p.note), payee: oneLine(p.to_handle) || null },
  refunds: null,
});
/** What leaves the wallet goes into the contract that keeps it. Who gets it from there is another matter, and none of the wallet's. */
const termsOfLink = (l: LinkRow, vault: Address): Terms => ({
  key: linkKey(l.id),
  amount: toAmount(BigInt(l.units)),
  to: hexOf(vault.toLowerCase()),
  toUser: null,
  nonce: l.link_id,
  validFrom: null,
  diesAt: toInstant(l.put_in_before),
  what: { kind: 'link', title: oneLine(l.note), payee: null },
  refunds: null,
});

const unseen = () =>
  new Refusal('personal_pay.network_unseen', 'We can’t see the network right now. Nothing was sent. Try again in a moment.');
const saidNo = (code: TakeNo): Error => {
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
    default:
      return new Error(`svc-money refused what only it and we know of: ${code}`);
  }
};

interface Parts {
  readonly sql: Sql;
  readonly door: MoneyDoor;
  readonly vault: Address;
  readonly log: { warn: (what: object, why: string) => void; error: (what: object, why: string) => void };
}

/**
 * One wallet, several parts of the app that pay from it, and one place that knows what is promised. It is asked once more than before, and never instead:
 * everything this service looks at itself, it goes on looking at. Without its yes nothing is written down as signed, so nothing is sent.
 */
export class Promises {
  /** Everything that was signed before has been told since this service began, or since the other one last knew nothing. */
  private told = false;
  /** Once since this service began. Until then it can't take a signature, so nobody is sent to it yet. */
  begun = false;
  constructor(private readonly parts: Parts) {}

  /**
   * Before a signature is written down. The same payments again are the same promise, so an answer that got lost costs nothing, and whoever pressed presses
   * again.
   */
  async take(
    who: { readonly id: string; readonly wallet: string },
    rows: { payments: readonly PaymentRow[] } | { link: LinkRow },
  ): Promise<void> {
    if (!this.told) throw unseen();
    const { sql, vault } = this.parts;
    // Written down first: what is dropped after this has to be told as well, whether it was heard or not.
    const asked =
      'link' in rows
        ? (await sql`UPDATE links SET promised_at = now() WHERE id = ${rows.link.id} AND signature IS NULL RETURNING id`).map(() =>
            termsOfLink(rows.link, vault),
          )
        : await this.asking(rows.payments);
    // Signed, or gone, a moment ago. Whoever writes it down looks at that again.
    if (asked.length === 0) return;
    const what = { userId: who.id, wallet: who.wallet, takes: asked };
    const said = await this.sure(async (door) => {
      const first = await door.take(what);
      if (first.ok || first.code !== 'money.key_used') return first;
      // Somebody dropped a payment and made another one under the same id at once. The first had no signature, or it couldn't have been dropped.
      for (const { key } of asked) await door.letGo(key);
      return door.take(what);
    });
    if (!said.ok) throw saidNo(said.code);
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
  private async asking(payments: readonly PaymentRow[]): Promise<Terms[]> {
    const { sql } = this.parts;
    const rows = await sql<PaymentRow[]>`
      UPDATE payments SET promised_at = now() WHERE id IN ${sql(payments.map((p) => p.id))} AND signature IS NULL RETURNING *`;
    return rows.map(termsOfPayment);
  }

  /**
   * What this wallet has left, with everything that any part of the app has promised. `but`: a payment that somebody is about to sign. It may be promised
   * already, when the answer to signing it got lost, and doesn't stand in its own way.
   */
  async free(who: { readonly id: string; readonly wallet: string }, but?: PaymentRow): Promise<bigint> {
    if (!this.told) throw unseen();
    return this.sure(async (door) => {
      const { free, promised, has } = await door.purse({ userId: who.id, wallet: who.wallet });
      if (free === null || promised === null || has === null) throw new MoneyUnanswered('the network can’t be seen there');
      const own = but === undefined || but.promised_at === null ? null : await door.read(paymentKey(but.id));
      if (own?.state !== 'taken') return toUnits(free);
      const left = toUnits(has) - toUnits(promised) + toUnits(own.amount);
      return left > 0n ? left : 0n;
    });
  }

  /** One round of the watch. */
  async round(): Promise<void> {
    try {
      await this.tell();
      await this.forget();
    } catch (err) {
      this.told = false;
      this.parts.log.warn({ err: messageOf(err) }, 'what was signed could not be told');
    }
  }

  /**
   * What was signed before anybody was asked: everything at the start, and afterwards whatever another service of ours signed without asking. It can leave
   * the wallet whatever anybody thinks of it, so it is only told. Nothing new is signed before all of it has been heard.
   */
  private async tell(): Promise<void> {
    const { sql, vault, door } = this.parts;
    const which = this.told ? sql`AND promised_at IS NULL` : sql``;
    const [payments, links] = await Promise.all([
      sql<
        (PaymentRow & Signed)[]
      >`SELECT *, coalesce(signed_at, created_at) AS signed_at FROM payments WHERE signature IS NOT NULL AND outcome IS NULL ${which} ORDER BY created_at`,
      sql<
        (LinkRow & Signed)[]
      >`SELECT *, coalesce(signed_at, created_at) AS signed_at FROM links WHERE signature IS NOT NULL AND outcome IS NULL ${which} ORDER BY created_at`,
    ]);
    if (this.told && payments.length + links.length === 0) return;
    const all: Carry['rows'] = [
      ...payments.map((p) => ({ userId: p.from_user, wallet: p.from_wallet, signedAt: p.signed_at.toISOString(), ...termsOfPayment(p) })),
      ...links.map((l) => ({ userId: l.owner, wallet: l.from_wallet, signedAt: l.signed_at.toISOString(), ...termsOfLink(l, vault) })),
    ];
    for (let i = 0; i < all.length; i += PAGE) await door.carry({ rows: all.slice(i, i + PAGE), last: false });
    await sql`UPDATE payments SET promised_at = now() WHERE id IN (SELECT unnest(${payments.map((p) => p.id)}::uuid[])) AND promised_at IS NULL`;
    await sql`UPDATE links SET promised_at = now() WHERE id IN (SELECT unnest(${links.map((l) => l.id)}::uuid[])) AND promised_at IS NULL`;
    if (this.told) return;
    await door.carry({ rows: [], last: true });
    this.told = this.begun = true;
  }

  /** What was asked for and dropped before anybody signed it. Whoever makes the same anew waits until this has been said (`begunAnew`). */
  private async forget(): Promise<void> {
    const { sql, door } = this.parts;
    const keys = await sql<{ key: string }[]>`SELECT key FROM dropped ORDER BY at LIMIT ${PAGE}`;
    for (const { key } of keys)
      await sql.begin(async (tx) => {
        const [row] = await tx<{ old: boolean }[]>`
          SELECT at < now() - ${HEARD_AFTER_SECONDS} * interval '1 second' AS old FROM dropped WHERE key = ${key} FOR UPDATE SKIP LOCKED`;
        if (!row) return;
        const heard = await door.letGo(key);
        // Not known there: it never was, or the question is still on its way.
        if (heard !== null || row.old) await tx`DELETE FROM dropped WHERE key = ${key}`;
      });
  }
}
interface Signed {
  readonly signed_at: Date;
}

/** In the same turn as the row goes: nobody has signed it, and nobody can any more. */
export const dropped = (tx: Db, keys: readonly string[]) =>
  keys.length === 0 ? [] : tx`INSERT INTO dropped ${tx(keys.map((key) => ({ key })))} ON CONFLICT DO NOTHING`;
/** The same id again after it was dropped: from here on nothing that was said about the old one can touch it. */
export const begunAnew = (tx: Db, key: string) => tx`DELETE FROM dropped WHERE key = ${key}`;
