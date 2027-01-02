import { messageOf } from '@intafaced/feature-kit';
import { parseAmount, formatAmount } from '@intafaced/money-math';
import { MoneyUnanswered, toInstant, type Carry, type MoneyDoor, type TakeNo, type Terms } from '@intafaced/money-contract';
import type { Address, Hex } from 'viem';
import type { Log } from '../app.js';
import { Refusal } from '../errors.js';
import { one, transact, type Db, type Sql } from '../store/db.js';

const PAGE = 100;

/** What of a version the dollars are promised for. */
interface Row {
  payout_id: string;
  version: number;
  no: number;
  signed_at: Date;
  said: string | null;
  title: string;
  total: string;
  valid_before: bigint;
  authorization_nonce: Hex;
  account_id: string;
  wallet: Address;
}
/** One line, as it is shown among everything else that somebody paid. */
const oneLine = (text: string): string => text.replace(/[\p{Cc}\p{Zl}\p{Zp}\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu, ' ').slice(0, 200);

/** It doesn't say that nothing was kept: the same press a moment ago can still be on its way through here. */
const unseen = () =>
  new Refusal(
    'payout_desk.money_unseen',
    'We can’t check your wallet right now. Try again in a moment. However often you press, it goes out only once.',
  );
export const frozen = () => new Refusal('payout_desk.frozen', 'Your account is frozen. Nothing was sent.');
const saidNo = (code: TakeNo): Error => {
  switch (code) {
    case 'money.not_enough':
      return new Refusal('payout_desk.not_enough', 'There isn’t enough free in your wallet for this payout. Nothing was sent.');
    case 'money.off':
      return new Refusal('payout_desk.wallet_off', 'You turned payments from your wallet off. Nothing was sent.');
    case 'money.over_day':
      return new Refusal('payout_desk.over_day', 'That is more than can leave in 24 hours. Nothing was sent.');
    case 'money.frozen':
      return frozen();
    case 'money.over':
    case 'money.number_used':
      return new Refusal('payout_desk.not_possible_now', 'It is too late for this one. Ask for approval again.');
    case 'money.wallet_held':
      return unseen();
    default:
      return new Error(`svc-money refused what only it and we know of: ${code}`);
  }
};

/**
 * ONE WALLET, SEVERAL PARTS OF THE APP THAT PAY FROM IT, and one place that knows what is promised (svc-money). A payout is one promise over its whole
 * total, under the number that the owner's wallet signs. It is asked when they sign, before the signature is kept, and once more right before anything is sent.
 */
export class Promises {
  /** It has heard everything that had its yes here. Until then nothing new is signed. */
  told = false;
  private tellsAgain = false;
  constructor(private readonly parts: { readonly sql: Sql; readonly door: MoneyDoor; readonly contract: Address; readonly log: Log }) {}

  private termsOf(row: Row): Terms {
    return {
      // The same version asked again after a no has another number, because a no is for good.
      key: `payout:${row.payout_id}:${row.version}:${row.no}`,
      amount: formatAmount(parseAmount(row.total)),
      to: this.parts.contract,
      toUser: null,
      nonce: row.authorization_nonce,
      validFrom: null,
      diesAt: toInstant(row.valid_before),
      what: { kind: 'payout', title: oneLine(row.title), payee: null },
      refunds: null,
    };
  }
  private read(db: Db, where: ReturnType<Db>): Promise<Row[]> {
    return db<Row[]>`
      SELECT r.payout_id, r.version, r.no, r.signed_at, r.said, p.title, v.total, v.valid_before, v.authorization_nonce, d.account_id, f.wallet
      FROM room_promises r JOIN payouts p ON p.id = r.payout_id JOIN payout_versions v ON v.payout_id = r.payout_id AND v.version = r.version
      JOIN firms f ON f.id = p.firm_id JOIN room_desks d ON d.firm_id = f.id WHERE ${where}`.then((rows) => [...rows]);
  }

  /** Keeps the dollars of this version free for it. Two presses at once ask the same question. Throws the no, and that nobody could say. */
  async take(payoutId: string, version: number): Promise<void> {
    const { sql } = this.parts;
    if (!this.told) throw unseen();
    const row = await transact(sql, async (tx) => {
      // A cancel can have come between their signature and this. Once it stands, nothing more is kept for what it cancelled.
      const [going] = await tx`
        SELECT 1 FROM payouts WHERE id = ${payoutId} AND version = ${version} AND withdrawn_at IS NULL FOR UPDATE`;
      if (!going) throw new Refusal('payout_desk.not_possible_now', 'This payout was cancelled. Nothing was sent.');
      const [last] = await tx<{ no: number; said: string | null }[]>`
        SELECT no, said FROM room_promises WHERE payout_id = ${payoutId} AND version = ${version} ORDER BY no DESC LIMIT 1`;
      const no = last === undefined ? 1 : last.said === null || last.said === 'yes' ? last.no : last.no + 1;
      // Written down before it is asked: whatever becomes of the answer, the next press asks the same.
      await tx`INSERT INTO room_promises (payout_id, version, no) VALUES (${payoutId}, ${version}, ${no}) ON CONFLICT DO NOTHING`;
      return one(await this.read(tx, tx`r.payout_id = ${payoutId} AND r.version = ${version} AND r.no = ${no}`), 'promise');
    });
    const said = await this.ask(row);
    if (said === null) throw unseen();
    await sql`UPDATE room_promises SET said = ${said} WHERE payout_id = ${payoutId} AND version = ${version} AND no = ${row.no} AND said IS NULL`;
    if (said !== 'yes') throw saidNo(said);
  }

  /** Right before it is sent: whether its dollars are still kept for it. Only a clear yes sends. */
  async holds(payoutId: string, version: number): Promise<boolean> {
    if (!this.told) return false;
    const [row] = await this.read(this.parts.sql, this.parts.sql`r.payout_id = ${payoutId} AND r.version = ${version} AND r.said = 'yes'`);
    return row !== undefined && (await this.ask(row)) === 'yes';
  }

  /** Null: nobody knows. */
  private async ask(row: Row): Promise<'yes' | TakeNo | null> {
    try {
      const said = await this.parts.door.take({
        userId: row.account_id,
        wallet: row.wallet,
        takes: [{ ...this.termsOf(row), signedAt: row.signed_at.toISOString() }],
      });
      if (!said.ok) return said.code;
      // The question can have waited until its time was over. Then it is never sent.
      return said.promises.some((one) => one.state === 'released') ? 'money.over' : 'yes';
    } catch (err) {
      if (!(err instanceof MoneyUnanswered)) throw err;
      this.tellsAgain = true;
      this.parts.log.warn({ err: messageOf(err).slice(0, 300) }, 'nobody could say whether a payout’s dollars are free');
      return null;
    }
  }

  /** One round: what had its yes is told at the start, and again when svc-money may have lost it. In between, whether it still answers. */
  async round(): Promise<void> {
    const { sql, door, log } = this.parts;
    try {
      if (this.told && !this.tellsAgain) {
        await door.carry({ rows: [], last: false });
        return;
      }
      this.tellsAgain = false;
      const open = await this.read(sql, sql`r.said = 'yes' AND NOT p.final ORDER BY r.signed_at`);
      const rows: Carry['rows'] = open.map((row) => ({
        userId: row.account_id,
        wallet: row.wallet,
        signedAt: row.signed_at.toISOString(),
        ...this.termsOf(row),
      }));
      for (let i = 0; i < rows.length; i += PAGE)
        for (const held of await door.carry({ rows: rows.slice(i, i + PAGE), last: false }))
          log.warn(held, 'a payout that was signed contradicts what svc-money knows');
      await door.carry({ rows: [], last: true });
      this.told = true;
    } catch (err) {
      this.told = false;
      log.warn({ err: messageOf(err).slice(0, 300) }, 'what was signed could not be told');
    }
  }
}
