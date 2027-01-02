import type { Sql } from 'postgres';
import { z } from 'zod';
import { NOTIFY_TELEGRAM_LINK_CODE_MINUTES } from '@intafaced/contracts/notify-telegram-procedures';

export interface TelegramLink {
  readonly userId: string;
  readonly chatId: string;
  readonly handle: string | null;
  readonly linkedAt: Date;
  /** Since when Telegram refuses our messages to this chat. */
  readonly lostAt?: Date | null;
}

export interface TelegramAlertRow {
  readonly userId: string;
  readonly alertKey: string;
  readonly text: string;
  readonly at: Date;
}

/** One that still has to go out, and to which chat. */
export interface TelegramUnsent extends TelegramAlertRow {
  readonly chatId: string;
}

export type RedeemOutcome =
  /** `askedAt`: when the code was made in the app. */
  | { readonly ok: true; readonly link: TelegramLink; readonly askedAt: Date }
  | { readonly ok: false; readonly reason: 'invalid' | 'chat_taken' };

const askedAt = (expiresAt: Date) => new Date(expiresAt.getTime() - NOTIFY_TELEGRAM_LINK_CODE_MINUTES * 60_000);

export interface TelegramStore {
  putCode(userId: string, digest: string, expiresAt: Date): Promise<void>;
  redeemCode(digest: string, chat: { readonly chatId: string; readonly handle: string | null }, now: Date): Promise<RedeemOutcome>;
  linkByChat(chatId: string): Promise<TelegramLink | null>;
  linkByUser(userId: string): Promise<TelegramLink | null>;
  links(): Promise<readonly TelegramLink[]>;
  unlink(userId: string): Promise<boolean>;
  profitTarget(userId: string): Promise<string | null>;
  setProfitTarget(userId: string, target: string | null): Promise<void>;
  /** The chat doesn't take us since then, or does again (null). */
  setLost(chatId: string, at: Date | null): Promise<void>;
  claimAlert(alert: TelegramAlertRow): Promise<boolean>;
  /** What happened since then and didn't go out, of everybody whose chat takes us, oldest first. */
  unsent(limit: number, since: Date): Promise<readonly TelegramUnsent[]>;
  markSent(userId: string, alertKey: string, at: Date): Promise<void>;
}

export class MemoryTelegramStore implements TelegramStore {
  private readonly codes = new Map<string, { userId: string; expiresAt: Date }>();
  private readonly byUser = new Map<string, TelegramLink>();
  private readonly targets = new Map<string, string>();
  private readonly alerts = new Map<string, TelegramAlertRow & { sentAt: Date | null }>();

  async putCode(userId: string, digest: string, expiresAt: Date): Promise<void> {
    for (const [d, c] of this.codes) if (c.userId === userId) this.codes.delete(d);
    this.codes.set(digest, { userId, expiresAt });
  }

  async redeemCode(digest: string, { chatId, handle }: { chatId: string; handle: string | null }, now: Date): Promise<RedeemOutcome> {
    const code = this.codes.get(digest);
    if (!code || code.expiresAt.getTime() <= now.getTime()) return { ok: false, reason: 'invalid' };
    const holder = await this.linkByChat(chatId);
    if (holder && holder.userId !== code.userId) return { ok: false, reason: 'chat_taken' };
    this.codes.delete(digest);
    const link = { userId: code.userId, chatId, handle, linkedAt: now };
    this.byUser.set(code.userId, link);
    return { ok: true, link, askedAt: askedAt(code.expiresAt) };
  }

  async linkByChat(chatId: string): Promise<TelegramLink | null> {
    for (const l of this.byUser.values()) if (l.chatId === chatId) return l;
    return null;
  }

  async linkByUser(userId: string): Promise<TelegramLink | null> {
    return this.byUser.get(userId) ?? null;
  }

  async links(): Promise<readonly TelegramLink[]> {
    return [...this.byUser.values()].sort((a, b) => a.userId.localeCompare(b.userId));
  }

  async unlink(userId: string): Promise<boolean> {
    for (const [k, a] of this.alerts) if (a.userId === userId && a.sentAt === null) this.alerts.delete(k);
    return this.byUser.delete(userId);
  }

  async profitTarget(userId: string): Promise<string | null> {
    return this.targets.get(userId) ?? null;
  }

  async setProfitTarget(userId: string, target: string | null): Promise<void> {
    if (target === null) this.targets.delete(userId);
    else this.targets.set(userId, target);
  }

  async setLost(chatId: string, at: Date | null): Promise<void> {
    const link = await this.linkByChat(chatId);
    if (link) this.byUser.set(link.userId, { ...link, lostAt: at === null ? null : (link.lostAt ?? at) });
  }

  async claimAlert({ userId, alertKey, text, at }: TelegramAlertRow): Promise<boolean> {
    const key = `${userId}\u0000${alertKey}`;
    if (this.alerts.has(key)) return false;
    this.alerts.set(key, { userId, alertKey, text, at, sentAt: null });
    return true;
  }

  async unsent(limit: number, since: Date): Promise<readonly TelegramUnsent[]> {
    return [...this.alerts.values()]
      .filter((a) => a.sentAt === null && a.at >= since)
      .sort((a, b) => a.at.getTime() - b.at.getTime())
      .flatMap(({ userId, alertKey, text, at }) => {
        const link = this.byUser.get(userId);
        return link && !link.lostAt ? [{ userId, alertKey, text, at, chatId: link.chatId }] : [];
      })
      .slice(0, limit);
  }

  async markSent(userId: string, alertKey: string, at: Date): Promise<void> {
    const a = this.alerts.get(`${userId}\u0000${alertKey}`);
    if (a && a.sentAt === null) a.sentAt = at;
  }

  dump(): unknown {
    return {
      codes: [...this.codes.entries()].map(([digest, c]) => ({ digest, userId: c.userId, expiresAt: c.expiresAt.toISOString() })),
      links: [...this.byUser.values()],
      targets: [...this.targets.entries()],
    };
  }
}

const LinkRow = z.object({
  user_id: z.string(),
  chat_id: z.string(),
  chat_handle: z.string().nullable(),
  linked_at: z.coerce.date(),
  lost_at: z.coerce.date().nullable(),
});
const UserRow = z.object({ user_id: z.string() });
const CodeRow = UserRow.extend({ expires_at: z.coerce.date() });
const TargetRow = z.object({ profit_target: z.string() });
const AlertRow = z.object({
  user_id: z.string(),
  alert_key: z.string(),
  text: z.string(),
  created_at: z.coerce.date(),
  chat_id: z.string(),
});
const linkOf = (r: z.infer<typeof LinkRow>): TelegramLink => ({
  userId: r.user_id,
  chatId: r.chat_id,
  handle: r.chat_handle,
  linkedAt: r.linked_at,
  lostAt: r.lost_at,
});
const firstLink = (rows: unknown): TelegramLink | null => {
  const [row] = LinkRow.array().parse(rows);
  return row ? linkOf(row) : null;
};

class ChatTakenRace extends Error {}

export class PostgresTelegramStore implements TelegramStore {
  constructor(private readonly sql: Sql) {}

  async putCode(userId: string, digest: string, expiresAt: Date): Promise<void> {
    await this.sql`
      INSERT INTO notify.telegram_link_codes (digest, user_id, expires_at) VALUES (${digest}, ${userId}, ${expiresAt})
      ON CONFLICT (user_id) DO UPDATE SET digest = EXCLUDED.digest, expires_at = EXCLUDED.expires_at, created_at = now()`;
  }

  async redeemCode(digest: string, { chatId, handle }: { chatId: string; handle: string | null }, now: Date): Promise<RedeemOutcome> {
    const out: RedeemOutcome = await this.sql
      .begin(async (tx): Promise<RedeemOutcome> => {
        const [code] = CodeRow.array().parse(
          await tx`SELECT user_id, expires_at FROM notify.telegram_link_codes WHERE digest = ${digest} AND expires_at > ${now} FOR UPDATE`,
        );
        if (!code) return { ok: false, reason: 'invalid' };
        const [holder] = UserRow.array().parse(await tx`SELECT user_id FROM notify.telegram_links WHERE chat_id = ${chatId}`);
        if (holder && holder.user_id !== code.user_id) return { ok: false, reason: 'chat_taken' };
        await tx`DELETE FROM notify.telegram_link_codes WHERE user_id = ${code.user_id} AND digest = ${digest}`;
        await tx`DELETE FROM notify.telegram_links WHERE user_id = ${code.user_id}`;
        const link = firstLink(
          await tx`
          INSERT INTO notify.telegram_links (user_id, chat_id, chat_handle, linked_at) VALUES (${code.user_id}, ${chatId}, ${handle}, ${now})
          ON CONFLICT DO NOTHING
          RETURNING user_id, chat_id, chat_handle, linked_at, lost_at`,
        );
        if (!link) throw new ChatTakenRace();
        return { ok: true, link, askedAt: askedAt(code.expires_at) };
      })
      .catch((err: unknown): RedeemOutcome => {
        if (err instanceof ChatTakenRace) return { ok: false, reason: 'chat_taken' };
        throw err;
      });
    return out;
  }

  async linkByChat(chatId: string): Promise<TelegramLink | null> {
    return firstLink(
      await this.sql`SELECT user_id, chat_id, chat_handle, linked_at, lost_at FROM notify.telegram_links WHERE chat_id = ${chatId}`,
    );
  }

  async linkByUser(userId: string): Promise<TelegramLink | null> {
    return firstLink(
      await this.sql`SELECT user_id, chat_id, chat_handle, linked_at, lost_at FROM notify.telegram_links WHERE user_id = ${userId}`,
    );
  }

  async links(): Promise<readonly TelegramLink[]> {
    return LinkRow.array()
      .parse(await this.sql`SELECT user_id, chat_id, chat_handle, linked_at, lost_at FROM notify.telegram_links ORDER BY user_id`)
      .map(linkOf);
  }

  async unlink(userId: string): Promise<boolean> {
    const gone: boolean = await this.sql.begin(async (tx): Promise<boolean> => {
      await tx`DELETE FROM notify.telegram_alerts WHERE user_id = ${userId} AND sent_at IS NULL`;
      const rows = await tx`DELETE FROM notify.telegram_links WHERE user_id = ${userId}`;
      return rows.count > 0;
    });
    return gone;
  }

  async profitTarget(userId: string): Promise<string | null> {
    const [row] = TargetRow.array().parse(await this.sql`SELECT profit_target FROM notify.telegram_targets WHERE user_id = ${userId}`);
    return row?.profit_target ?? null;
  }

  async setProfitTarget(userId: string, target: string | null): Promise<void> {
    if (target === null) await this.sql`DELETE FROM notify.telegram_targets WHERE user_id = ${userId}`;
    else
      await this.sql`
        INSERT INTO notify.telegram_targets (user_id, profit_target) VALUES (${userId}, ${target})
        ON CONFLICT (user_id) DO UPDATE SET profit_target = EXCLUDED.profit_target, updated_at = now()`;
  }

  async setLost(chatId: string, at: Date | null): Promise<void> {
    await this.sql`
      UPDATE notify.telegram_links SET lost_at = ${at}
      WHERE chat_id = ${chatId} AND (lost_at IS NULL) = ${at !== null}`;
  }

  async claimAlert({ userId, alertKey, text, at }: TelegramAlertRow): Promise<boolean> {
    const rows = await this.sql`
      INSERT INTO notify.telegram_alerts (user_id, alert_key, text, created_at) VALUES (${userId}, ${alertKey}, ${text}, ${at})
      ON CONFLICT (user_id, alert_key) DO NOTHING`;
    return rows.count > 0;
  }

  async unsent(limit: number, since: Date): Promise<readonly TelegramUnsent[]> {
    return AlertRow.array()
      .parse(
        await this.sql`
          SELECT user_id, alert_key, text, created_at, chat_id FROM notify.telegram_alerts JOIN notify.telegram_links USING (user_id)
          WHERE sent_at IS NULL AND created_at >= ${since} AND lost_at IS NULL ORDER BY created_at, alert_key LIMIT ${limit}`,
      )
      .map((r) => ({ userId: r.user_id, alertKey: r.alert_key, text: r.text, at: r.created_at, chatId: r.chat_id }));
  }

  async markSent(userId: string, alertKey: string, at: Date): Promise<void> {
    await this.sql`
      UPDATE notify.telegram_alerts SET sent_at = ${at} WHERE user_id = ${userId} AND alert_key = ${alertKey} AND sent_at IS NULL`;
  }
}

const inlineSchema1 = z.object({ created_at: z.coerce.date(), expires_at: z.coerce.date() }).array();

export function ageTelegramLinkCode(sql: Sql): (id: string, ms: number) => Promise<Record<string, string | null> | null> {
  return async (id, ms) => {
    const rows = inlineSchema1.parse(
      await sql`
          UPDATE notify.telegram_link_codes
          SET created_at = created_at - make_interval(secs => ${ms / 1000}),
              expires_at = expires_at - make_interval(secs => ${ms / 1000})
          WHERE user_id = ${id}
          RETURNING created_at, expires_at`,
    );
    const row = rows[0];
    return row ? { createdAt: row.created_at.toISOString(), expiresAt: row.expires_at.toISOString() } : null;
  };
}
