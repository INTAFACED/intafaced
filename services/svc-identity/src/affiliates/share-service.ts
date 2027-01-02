import type { Sql } from 'postgres';
import { IpMinuteWindow, SESSION_KEY_PATTERN, verifyShareTag, type ShareSurface } from './share-tag.js';

export type ShareErrorCode =
  | 'share.invalid'
  | 'share.unknown'
  | 'share.revoked'
  | 'share.not_found'
  | 'share.profile_gone'
  | 'share.tag_invalid'
  | 'share.key_unset'
  | 'share.rate_unset'
  | 'share.rate_limited';

export class ShareError extends Error {
  constructor(
    message: string,
    readonly code: ShareErrorCode,
  ) {
    super(message);
    this.name = 'ShareError';
  }
}

export type ShareRecord = {
  readonly token: string;
  readonly referrerId: string;
  readonly hits: number;
  readonly revokedAt: Date | null;
  readonly createdAt: Date;
};

export type ShareTagHit = { readonly token: string; readonly surface: ShareSurface; readonly counted: boolean };

export type ShareTagOptions = {
  readonly tagKey?: string;
  readonly hitsPerIpMinute?: number;
  readonly now?: () => number;
};

function requireId(value: string, label: string): string {
  const t = value.trim();
  if (!t) throw new ShareError(`${label} is required`, 'share.invalid');
  return t;
}

type TokenRow = {
  token: string;
  referrer_id: string;
  hits: number;
  revoked_at: Date | null;
  created_at: Date;
};

function toRecord(row: TokenRow): ShareRecord {
  return {
    token: row.token,
    referrerId: row.referrer_id,
    hits: Number(row.hits),
    revokedAt: row.revoked_at,
    createdAt: row.created_at,
  };
}

export class ShareService {
  private readonly window: IpMinuteWindow | undefined;

  constructor(
    private readonly sql: Sql,
    private readonly tags: ShareTagOptions = {},
  ) {
    this.window = tags.hitsPerIpMinute === undefined ? undefined : new IpMinuteWindow(tags.hitsPerIpMinute, tags.now);
  }

  private requireKey(): string {
    if (!this.tags.tagKey) throw new ShareError('Share tags are off: the signing key is not set [share.key_unset]', 'share.key_unset');
    return this.tags.tagKey;
  }

  async tagHit(tag: string, sessionKey: string, ip: string | undefined): Promise<ShareTagHit> {
    if (!this.window) {
      throw new ShareError('The share door is shut: its per-IP visit limit is not set [share.rate_unset]', 'share.rate_unset');
    }
    const key = this.requireKey();
    if (!this.window.take(ip ?? 'unknown')) {
      throw new ShareError('Too many share visits from this address; try again in a minute [share.rate_limited]', 'share.rate_limited');
    }
    if (!SESSION_KEY_PATTERN.test(sessionKey)) throw new ShareError('Session key is malformed [share.invalid]', 'share.invalid');
    const verified = verifyShareTag(key, tag.trim());
    if (!verified) throw new ShareError('This share link was changed or is not ours [share.tag_invalid]', 'share.tag_invalid');
    const rows = await this.sql<TokenRow[]>`
      SELECT token, referrer_id, hits, revoked_at, created_at
        FROM affiliate_share_tokens
       WHERE token = ${verified.token}
       LIMIT 1
    `;
    const rec = rows[0];
    if (!rec) throw new ShareError('Share token is unknown [share.unknown]', 'share.unknown');
    if (rec.revoked_at) throw new ShareError('Share token is revoked [share.revoked]', 'share.revoked');
    await this.assertReferrerAlive(rec.referrer_id);
    const inserted = await this.sql<Array<{ id: string }>>`
      INSERT INTO affiliate_share_hits (token, surface, session_key)
      VALUES (${verified.token}, ${verified.surface}, ${sessionKey})
      ON CONFLICT (token, surface, session_key) DO NOTHING
      RETURNING id
    `;
    return { token: verified.token, surface: verified.surface, counted: inserted.length > 0 };
  }

  private async assertReferrerAlive(referrerId: string): Promise<void> {
    const rows = await this.sql<Array<{ id: string; status: string }>>`
      SELECT id, status FROM users WHERE id = ${referrerId} LIMIT 1
    `;
    const row = rows[0];
    if (!row || row.status === 'closed') {
      throw new ShareError('Referrer profile is gone [share.profile_gone]', 'share.profile_gone');
    }
  }

  /** This person's link, or none yet, and how many ever joined by it: one whose fee share has ended did join. */
  async shareOf(userId: string): Promise<{ token: string | null; joined: number }> {
    const id = requireId(userId, 'userId');
    const rows = await this.sql<Array<{ token: string | null; joined: number }>>`
      SELECT (SELECT token FROM affiliate_share_tokens WHERE referrer_id = ${id} AND revoked_at IS NULL LIMIT 1) AS token,
             (SELECT count(*)::int FROM (
                SELECT user_id FROM referral_edges WHERE referrer_id = ${id}
                UNION
                SELECT user_id FROM referral_lapses WHERE referrer_id = ${id}
              ) came) AS joined
    `;
    const mine = rows[0];
    if (!mine) throw new ShareError('The link could not be read [share.not_found]', 'share.not_found');
    return mine;
  }

  /** One link for each person, also when two presses arrive together: the table takes only one that works. */
  async makeShare(userId: string): Promise<{ token: string | null; joined: number }> {
    const id = requireId(userId, 'userId');
    await this.assertReferrerAlive(id);
    await this.sql`
      INSERT INTO affiliate_share_tokens (referrer_id) VALUES (${id})
      ON CONFLICT (referrer_id) WHERE revoked_at IS NULL DO NOTHING
    `;
    return this.shareOf(id);
  }

  async referrerOf(token: string): Promise<string | null> {
    const rows = await this.sql<Array<{ referrer_id: string }>>`
      SELECT referrer_id FROM affiliate_share_tokens WHERE token = ${requireId(token, 'token')} AND revoked_at IS NULL LIMIT 1
    `;
    return rows[0]?.referrer_id ?? null;
  }

  async revokeShare(referrerId: string): Promise<ShareRecord> {
    const id = requireId(referrerId, 'referrerId');
    const rows = await this.sql<TokenRow[]>`
      UPDATE affiliate_share_tokens
         SET revoked_at = now()
       WHERE referrer_id = ${id} AND revoked_at IS NULL
      RETURNING token, referrer_id, hits, revoked_at, created_at
    `;
    if (!rows[0]) throw new ShareError('No active share token [share.not_found]', 'share.not_found');
    return toRecord(rows[0]);
  }
}
