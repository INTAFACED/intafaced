import { randomInt, timingSafeEqual } from 'node:crypto';
import type { Sql } from 'postgres';
import { transaction, type Queryable } from '@intafaced/db';
import { AuthError } from '../auth/auth-service.js';
import { assertFactorsMayChange } from '../auth/factor-gate.js';
import type { PasswordResetMail } from '../auth/password-reset.js';
import { hashToken } from '../auth/passwords.js';
import { normaliseContactEmail, normaliseContactPhone, postgresCode } from './contact-common.js';

export type ReceiveContactCode =
  | 'identity.receive_contact_invalid'
  | 'identity.receive_contact_unset'
  | 'identity.receive_contact_cap_reached'
  | 'identity.receive_contact_mail_off'
  | 'identity.receive_contact_sms_off'
  | 'identity.receive_contact_wait'
  | 'identity.receive_contact_send_failed'
  | 'identity.contact_code_invalid'
  | 'identity.delegated_refused'
  | 'identity.session_not_live'
  | 'auth.account_frozen'
  | 'identity.account_frozen_self'
  | 'auth.not_found';

export class ReceiveContactError extends Error {
  constructor(
    readonly code: ReceiveContactCode,
    message: string,
    readonly details?: { readonly cap: number },
  ) {
    super(`${message} [${code}]`);
    this.name = 'ReceiveContactError';
  }
}

export type ReceiveChannel = 'email' | 'phone';

export interface ReceiveContactTextPort {
  send(message: { readonly phone: string; readonly code: string; readonly expiresAt: Date }): Promise<void>;
}

export interface ReceiveContactSettings {
  readonly max: number | null;
  readonly codeTtlSeconds: number | null;
  readonly codeMaxAttempts: number | null;
}

export interface ReceiveContactDeps {
  readonly sql: Sql;
  readonly mail: PasswordResetMail | undefined;
  readonly text: ReceiveContactTextPort | undefined;
  readonly settings: ReceiveContactSettings;
  readonly now?: () => Date;
  readonly log: { warn(obj: Record<string, unknown>, msg: string): void };
  readonly newCode?: () => string;
}

export interface ReceiveActor {
  readonly userId: string;
  readonly sessionId: string;
  readonly apiKey: boolean;
  readonly subAccount: boolean;
}

export interface ReceiveContact {
  readonly id: string;
  readonly channel: ReceiveChannel;
  readonly target: string;
  readonly verified: boolean;
}

export interface ReceiveContactList {
  readonly contacts: ReceiveContact[];
  readonly max: number | null;
}

type Row = {
  id: string;
  channel: ReceiveChannel;
  target: string;
  code_hash: string | null;
  code_expires_at: Date | string | null;
  attempts: number;
  verified_at: Date | string | null;
};

function published(value: number | undefined | null): number | null {
  if (value === undefined || value === null) return null;
  return Number.isInteger(value) && value >= 1 ? value : null;
}

export function receiveContactSettings(env: {
  max?: number | undefined;
  codeTtlSeconds?: number | undefined;
  codeMaxAttempts?: number | undefined;
}): ReceiveContactSettings {
  return { max: published(env.max), codeTtlSeconds: published(env.codeTtlSeconds), codeMaxAttempts: published(env.codeMaxAttempts) };
}

function sameHash(storedHex: string, presentedHex: string): boolean {
  const left = Buffer.from(storedHex, 'hex');
  const right = Buffer.from(presentedHex, 'hex');
  return left.length === right.length && timingSafeEqual(left, right);
}

const invalid = () => new ReceiveContactError('identity.contact_code_invalid', 'That code is not right, or it has stopped working');

export class ReceiveContactService {
  private readonly now: () => Date;
  private readonly newCode: () => string;

  constructor(private readonly deps: ReceiveContactDeps) {
    this.now = deps.now ?? (() => new Date());
    this.newCode = deps.newCode ?? (() => String(randomInt(0, 1_000_000)).padStart(6, '0'));
  }

  async list(actor: ReceiveActor): Promise<ReceiveContactList> {
    this.assertOwner(actor);
    await this.requireLive(this.deps.sql, actor);
    return this.view(this.deps.sql, actor.userId);
  }

  async add(actor: ReceiveActor, input: { readonly channel: ReceiveChannel; readonly target: string }): Promise<ReceiveContactList> {
    this.assertOwner(actor);
    const target = input.channel === 'email' ? normaliseContactEmail(input.target) : normaliseContactPhone(input.target);
    if (target === null) {
      throw new ReceiveContactError(
        'identity.receive_contact_invalid',
        input.channel === 'email' ? 'That is not an email address' : 'A phone number starts with + and the country code',
      );
    }
    const { max, codeTtlSeconds, codeMaxAttempts } = this.deps.settings;
    if (max === null || codeTtlSeconds === null || codeMaxAttempts === null) {
      throw new ReceiveContactError('identity.receive_contact_unset', 'Adding a way to receive is not available yet');
    }
    if (input.channel === 'email' && !this.deps.mail) {
      throw new ReceiveContactError('identity.receive_contact_mail_off', 'Email is switched off, so we cannot send the code');
    }
    if (input.channel === 'phone' && !this.deps.text) {
      throw new ReceiveContactError('identity.receive_contact_sms_off', 'Text messages are switched off, so we cannot send the code');
    }
    const code = this.newCode();
    const codeHash = hashToken(code);
    const now = this.now();
    const expiresAt = new Date(now.getTime() + codeTtlSeconds * 1000);
    const outcome = await transaction(this.deps.sql, async (tx) => {
      await this.requireActive(tx, actor);
      const existing = await tx<Row[]>`
        SELECT id, channel, target::text AS target, code_hash, code_expires_at, attempts, verified_at
          FROM receive_contacts
         WHERE user_id = ${actor.userId} AND channel = ${input.channel} AND target = ${target}
         FOR UPDATE
      `;
      const row = existing[0];
      if (row?.verified_at) return { send: false as const, list: await this.view(tx, actor.userId) };
      if (row && row.code_expires_at && new Date(row.code_expires_at) > now && row.attempts < codeMaxAttempts) {
        return { send: false as const, list: await this.view(tx, actor.userId) };
      }
      let id: string;
      if (!row) {
        const count = await tx<Array<{ n: number }>>`SELECT count(*)::int AS n FROM receive_contacts WHERE user_id = ${actor.userId}`;
        if ((count[0]?.n ?? 0) >= max) {
          throw new ReceiveContactError('identity.receive_contact_cap_reached', `You can add up to ${max} ways to receive`, { cap: max });
        }
        await this.assertSendBudget(tx, actor.userId, max, codeTtlSeconds, now);
        const inserted = await tx<Array<{ id: string }>>`
          INSERT INTO receive_contacts (user_id, channel, target, code_hash, code_expires_at)
          VALUES (${actor.userId}, ${input.channel}, ${target}, ${codeHash}, ${expiresAt})
          RETURNING id
        `;
        id = inserted[0]!.id;
        await this.audit(tx, actor, input.channel, 'added', target, now);
      } else {
        await this.assertSendBudget(tx, actor.userId, max, codeTtlSeconds, now);
        id = row.id;
        await tx`
          UPDATE receive_contacts
             SET code_hash = ${codeHash}, code_expires_at = ${expiresAt}, attempts = 0, updated_at = now()
           WHERE id = ${row.id}
        `;
      }
      await this.audit(tx, actor, input.channel, 'code_sent', target, now);
      return { send: true as const, id, list: await this.view(tx, actor.userId) };
    });
    if (outcome.send) await this.deliver(actor.userId, outcome.id, codeHash, input.channel, target, code, expiresAt);
    return outcome.list;
  }

  async verify(actor: ReceiveActor, input: { readonly id: string; readonly code: string }): Promise<ReceiveContactList> {
    this.assertOwner(actor);
    const maxAttempts = this.deps.settings.codeMaxAttempts;
    if (maxAttempts === null) {
      throw new ReceiveContactError('identity.receive_contact_unset', 'Adding a way to receive is not available yet');
    }
    const presented = hashToken(input.code.trim());
    let outcome: { wrong: true } | { wrong: false; list: ReceiveContactList };
    try {
      outcome = await transaction(this.deps.sql, async (tx) => {
        await this.requireActive(tx, actor);
        const rows = await tx<Row[]>`
          SELECT id, channel, target::text AS target, code_hash, code_expires_at, attempts, verified_at
            FROM receive_contacts WHERE id = ${input.id} AND user_id = ${actor.userId}
           FOR UPDATE
        `;
        const row = rows[0];
        if (!row) throw new ReceiveContactError('auth.not_found', 'No such way to receive');
        if (row.verified_at) return { wrong: false as const, list: await this.view(tx, actor.userId) };
        const live = row.code_hash !== null && row.code_expires_at !== null && new Date(row.code_expires_at) > this.now();
        if (!live || row.attempts >= maxAttempts) throw invalid();
        if (!sameHash(row.code_hash!, presented)) {
          await tx`UPDATE receive_contacts SET attempts = attempts + 1, updated_at = now() WHERE id = ${row.id}`;
          return { wrong: true as const };
        }
        const column = row.channel === 'email' ? 'email' : 'phone';
        const owned = await tx<Array<{ one: number }>>`
          SELECT 1 AS one FROM users WHERE ${tx(column)} = ${row.target} AND id <> ${actor.userId} LIMIT 1
        `;
        if (owned.length > 0) throw invalid();
        await tx`
          UPDATE receive_contacts
             SET verified_at = ${this.now()}, code_hash = NULL, code_expires_at = NULL, updated_at = now()
           WHERE id = ${row.id}
        `;
        await this.audit(tx, actor, row.channel, 'verified', row.target, this.now());
        return { wrong: false as const, list: await this.view(tx, actor.userId) };
      });
    } catch (err) {
      if (postgresCode(err) === '23505') throw invalid();
      throw err;
    }
    if (outcome.wrong) throw invalid();
    return outcome.list;
  }

  async remove(actor: ReceiveActor, input: { readonly id: string }): Promise<ReceiveContactList> {
    this.assertOwner(actor);
    return transaction(this.deps.sql, async (tx) => {
      await this.requireActive(tx, actor);
      const rows = await tx<Array<{ channel: ReceiveChannel; target: string }>>`
        DELETE FROM receive_contacts WHERE id = ${input.id} AND user_id = ${actor.userId}
        RETURNING channel, target::text AS target
      `;
      const row = rows[0];
      if (!row) throw new ReceiveContactError('auth.not_found', 'No such way to receive');
      await this.audit(tx, actor, row.channel, 'removed', row.target, this.now());
      return this.view(tx, actor.userId);
    });
  }

  private async deliver(
    userId: string,
    id: string,
    codeHash: string,
    channel: ReceiveChannel,
    target: string,
    code: string,
    expiresAt: Date,
  ): Promise<void> {
    try {
      if (channel === 'email') await this.deps.mail!.send({ email: target, code, expiresAt, purpose: 'receive-contact-code' });
      else await this.deps.text!.send({ phone: target, code, expiresAt });
    } catch {
      this.deps.log.warn({ userId, channel, reason: 'delivery' }, 'identity.receive_contact_delivery_failed');
      await this.deps.sql`
        UPDATE receive_contacts SET code_hash = NULL, code_expires_at = NULL, updated_at = now()
         WHERE id = ${id} AND code_hash = ${codeHash}
      `;
      throw new ReceiveContactError('identity.receive_contact_send_failed', 'We could not send the code. Try again in a moment');
    }
  }

  private async assertSendBudget(tx: Queryable, userId: string, max: number, codeTtlSeconds: number, now: Date): Promise<void> {
    const since = new Date(now.getTime() - codeTtlSeconds * 1000);
    const sent = await tx<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM receive_contact_audit
       WHERE user_id = ${userId} AND event = 'code_sent' AND created_at > ${since}
    `;
    if ((sent[0]?.n ?? 0) >= max) {
      throw new ReceiveContactError('identity.receive_contact_wait', 'Too many codes sent. Wait a few minutes, then add it again');
    }
  }

  private async audit(
    tx: Queryable,
    actor: ReceiveActor,
    channel: ReceiveChannel,
    event: 'added' | 'code_sent' | 'verified' | 'removed',
    target: string,
    at: Date,
  ): Promise<void> {
    await tx`
      INSERT INTO receive_contact_audit (user_id, session_id, channel, event, target, created_at)
      VALUES (${actor.userId}, ${actor.sessionId}, ${channel}, ${event}, ${target}, ${at})
    `;
  }

  private async view(q: Queryable, userId: string): Promise<ReceiveContactList> {
    const rows = await q<Array<{ id: string; channel: ReceiveChannel; target: string; verified: boolean }>>`
      SELECT id, channel, target::text AS target, verified_at IS NOT NULL AS verified
        FROM receive_contacts WHERE user_id = ${userId} ORDER BY created_at, id
    `;
    return {
      contacts: rows.map((row) => ({ id: row.id, channel: row.channel, target: row.target, verified: row.verified })),
      max: this.deps.settings.max,
    };
  }

  private assertOwner(actor: ReceiveActor): void {
    if (actor.apiKey || actor.subAccount) {
      throw new ReceiveContactError('identity.delegated_refused', 'Sign in on this device. An API key or a sub-account cannot change this');
    }
  }

  private async requireLive(q: Queryable, actor: ReceiveActor): Promise<void> {
    const rows = await q<Array<{ live: boolean }>>`
      SELECT EXISTS (
        SELECT 1 FROM sessions
        WHERE id::text = ${actor.sessionId} AND user_id = ${actor.userId} AND revoked = false AND expires_at > now()
      ) AS live
    `;
    if (!rows[0]?.live) throw new ReceiveContactError('identity.session_not_live', 'This sign-in has ended. Sign in again');
  }

  private async requireActive(tx: Queryable, actor: ReceiveActor): Promise<void> {
    await this.requireLive(tx, actor);
    const rows = await tx<Array<{ status: string }>>`SELECT status FROM users WHERE id = ${actor.userId} FOR UPDATE`;
    if (!rows[0]) throw new ReceiveContactError('auth.not_found', 'No such account');
    if (rows[0].status !== 'active') throw new ReceiveContactError('auth.account_frozen', 'Account is unavailable');
    try {
      await assertFactorsMayChange(tx, actor.userId);
    } catch (err) {
      if (!(err instanceof AuthError) || err.code !== 'identity.account_frozen_self') throw err;
      throw new ReceiveContactError(
        'identity.account_frozen_self',
        'Your account is frozen, so its contacts stay until it is active again',
      );
    }
  }
}
