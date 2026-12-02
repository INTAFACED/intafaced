import type { Sql } from 'postgres';
import { z } from 'zod';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client/money';

/**
 * The margin-use warning's marks (#12388), in `trade.user_venue_margin_use_marks`
 * (drizzle/20261202130000_user_venue_margin_use.sql): per person, linked venue account and owner level, whether the level
 * is armed, its crossing and the venue's margin use last read. No balance, no post and nothing sent to the venue.
 */

export interface MarginUseAccount {
  readonly userId: string;
  readonly venueId: string;
  readonly owner: string;
  readonly subAccount: string | null;
}

export interface MarginUseMark {
  readonly crossing: number;
  readonly armed: boolean;
  /** In percent, as the venue reported it at `readAt`. */
  readonly marginUse: Amount;
  readonly readAt: Date;
}

/** A level the account was last read at or past. */
export interface MarginUsePast extends MarginUseAccount {
  readonly level: Amount;
  readonly marginUse: Amount;
  readonly readAt: Date;
}

export interface MarginUseStore {
  mark(account: MarginUseAccount, level: Amount): Promise<MarginUseMark | null>;
  setMark(account: MarginUseAccount, level: Amount, mark: MarginUseMark): Promise<void>;
  /** The person's marks past their level, oldest account first. */
  past(userId: string): Promise<readonly MarginUsePast[]>;
}

const SUB_MAIN = '-';
const keyOf = (a: MarginUseAccount, level: Amount) =>
  `${a.userId}|${a.venueId}|${a.owner.toLowerCase()}|${a.subAccount ?? SUB_MAIN}|${formatAmount(level)}`;

export class InMemoryMarginUseStore implements MarginUseStore {
  private readonly rows = new Map<string, { account: MarginUseAccount; level: Amount; mark: MarginUseMark }>();

  async mark(account: MarginUseAccount, level: Amount) {
    return this.rows.get(keyOf(account, level))?.mark ?? null;
  }
  async setMark(account: MarginUseAccount, level: Amount, mark: MarginUseMark) {
    this.rows.set(keyOf(account, level), { account: { ...account, owner: account.owner.toLowerCase() }, level, mark });
  }
  async past(userId: string) {
    return [...this.rows.entries()]
      .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))
      .map(([, r]) => r)
      .filter((r) => r.account.userId === userId && !r.mark.armed)
      .map((r) => ({ ...r.account, level: r.level, marginUse: r.mark.marginUse, readAt: r.mark.readAt }));
  }
}

const MarkRow = z.object({
  user_id: z.string(),
  venue_id: z.string(),
  owner: z.string(),
  sub_account: z.string(),
  level: z.string(),
  crossing: z.number().int(),
  armed: z.boolean(),
  margin_use: z.string(),
  read_at: z.date(),
});

export class SqlMarginUseStore implements MarginUseStore {
  constructor(private readonly sql: Sql) {}

  async mark(a: MarginUseAccount, level: Amount) {
    const rows = MarkRow.array().parse(
      await this.sql`
      SELECT * FROM trade.user_venue_margin_use_marks
      WHERE user_id = ${a.userId} AND venue_id = ${a.venueId} AND owner = ${a.owner.toLowerCase()}
        AND sub_account = ${a.subAccount ?? SUB_MAIN} AND level = ${formatAmount(level)}`,
    );
    const r = rows[0];
    return r ? { crossing: r.crossing, armed: r.armed, marginUse: parseAmount(r.margin_use), readAt: r.read_at } : null;
  }

  async setMark(a: MarginUseAccount, level: Amount, m: MarginUseMark) {
    await this.sql`
      INSERT INTO trade.user_venue_margin_use_marks
        (user_id, venue_id, owner, sub_account, level, crossing, armed, margin_use, read_at)
      VALUES (${a.userId}, ${a.venueId}, ${a.owner.toLowerCase()}, ${a.subAccount ?? SUB_MAIN}, ${formatAmount(level)},
        ${m.crossing}, ${m.armed}, ${formatAmount(m.marginUse)}, ${m.readAt})
      ON CONFLICT (user_id, venue_id, owner, sub_account, level) DO UPDATE SET
        crossing = EXCLUDED.crossing, armed = EXCLUDED.armed, margin_use = EXCLUDED.margin_use, read_at = EXCLUDED.read_at`;
  }

  async past(userId: string) {
    const rows = MarkRow.array().parse(
      await this.sql`
      SELECT * FROM trade.user_venue_margin_use_marks
      WHERE user_id = ${userId} AND NOT armed
      ORDER BY venue_id, owner, sub_account, level`,
    );
    return rows.map((r) => ({
      userId: r.user_id,
      venueId: r.venue_id,
      owner: r.owner,
      subAccount: r.sub_account === SUB_MAIN ? null : r.sub_account,
      level: parseAmount(r.level),
      marginUse: parseAmount(r.margin_use),
      readAt: r.read_at,
    }));
  }
}
