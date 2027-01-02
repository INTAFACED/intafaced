import type { Sql } from 'postgres';
import { z } from 'zod';
import { transaction, type Queryable } from '@intafaced/db';
import { syncNavigatorSessionsClosedForUser } from '../agents/navigator-session-projection-sync.js';
import { maskEmail } from '../ops/account-directory.js';
import { endAllAccess } from './freeze-link.js';
import { otherContacts, queueMail } from './mfa-reset.js';

export type SelfFreezeLiftCode =
  | 'identity.self_freeze_lift_wait_unset'
  | 'identity.self_freeze_lift_too_soon'
  | 'identity.self_freeze_lift_not_asked'
  | 'identity.self_freeze_lift_new_password'
  | 'vendor.email';

export class SelfFreezeLiftError extends Error {
  constructor(
    readonly code: SelfFreezeLiftCode,
    readonly availableAt: Date | null = null,
    readonly secondsLeft: number | null = null,
  ) {
    super(code);
    this.name = 'SelfFreezeLiftError';
  }
}

export type SelfFreezeLiftResult = { frozen: false; changed: boolean; liftedAt: Date | null };

export function parseSelfFreezeLiftWait(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.trim() === '') return undefined;
  if (!/^\d+$/.test(raw.trim())) throw new Error('IDENTITY_SELF_FREEZE_LIFT_WAIT_SECONDS must be whole seconds');
  const n = Number(raw.trim());
  if (n > 30 * 24 * 3600) throw new Error('IDENTITY_SELF_FREEZE_LIFT_WAIT_SECONDS is above 30 days');
  return n;
}

function assertLiftWaitSet(waitSeconds: number | undefined): asserts waitSeconds is number {
  if (waitSeconds === undefined) throw new SelfFreezeLiftError('identity.self_freeze_lift_wait_unset');
}

export type SelfFreezeLiftAsk = {
  askedAt: Date;
  availableAt: Date;
  secondsLeft: number;
  told: { emails: string[]; sms: 'vendor.sms' | null };
};

const OpenFreezeRow = z.object({
  id: z.string(),
  reason: z.enum(['compromise', 'temporary', 'personal']),
  lift_asked_at: z.date().nullable(),
  password_renewed_at: z.date().nullable(),
  available_at: z.date().nullable(),
  due: z.boolean().nullable(),
  seconds_left: z.number().nullable(),
});
type OpenFreeze = z.infer<typeof OpenFreezeRow>;

const AskedRow = z.object({ lift_asked_at: z.date(), available_at: z.date(), seconds_left: z.number() });
const LiftedRow = z.object({ lifted_at: z.date() });
const ContactRow = z.object({
  email: z.string().nullable(),
  email_verified_at: z.date().nullable(),
  phone: z.string().nullable(),
  phone_verified_at: z.date().nullable(),
});

function assertLiftable(row: OpenFreeze): void {
  if (row.available_at === null) throw new SelfFreezeLiftError('identity.self_freeze_lift_not_asked');
  if (!row.due) throw new SelfFreezeLiftError('identity.self_freeze_lift_too_soon', row.available_at, Math.max(1, row.seconds_left ?? 1));
  if (row.reason === 'compromise' && row.password_renewed_at === null)
    throw new SelfFreezeLiftError('identity.self_freeze_lift_new_password');
}

type WarnLog = { warn(obj: Record<string, unknown>, msg: string): void };

export class SelfFreezeLift {
  private log: WarnLog = {
    warn: (obj, msg) => process.stderr.write(`${JSON.stringify({ level: 'warn', ...obj, msg })}\n`),
  };

  constructor(
    private readonly sql: Sql,
    private readonly waitSeconds: number | undefined,
    private readonly mail?: { afterQueue(): void } | undefined,
  ) {}

  useLogger(log: WarnLog): void {
    this.log = log;
  }

  wait(): number | null {
    return this.waitSeconds ?? null;
  }

  assertConfigured(): void {
    assertLiftWaitSet(this.waitSeconds);
  }

  async assertDue(userId: string): Promise<void> {
    const row = await this.openFreeze(this.sql, userId);
    if (row) assertLiftable(row);
  }

  async ask(userId: string): Promise<SelfFreezeLiftAsk | null> {
    const wait = this.waitSeconds;
    assertLiftWaitSet(wait);
    const mail = this.mail;
    const asked = await transaction(this.sql, async (tx) => {
      const [user] = ContactRow.array().parse(
        await tx`SELECT email, email_verified_at, phone, phone_verified_at FROM users WHERE id = ${userId} FOR UPDATE`,
      );
      const open = await this.openFreeze(tx, userId);
      if (!user || open?.reason !== 'compromise') return null;
      if (!mail) throw new SelfFreezeLiftError('vendor.email');
      const isNew = open.lift_asked_at === null;
      const row = AskedRow.parse(
        (
          await tx`
            UPDATE account_self_freezes SET lift_asked_at = COALESCE(lift_asked_at, now()) WHERE id = ${open.id}
            RETURNING lift_asked_at, lift_asked_at + make_interval(secs => ${wait}) AS available_at,
              GREATEST(0, ceil(extract(epoch FROM lift_asked_at + make_interval(secs => ${wait}) - now())))::int AS seconds_left`
        )[0],
      );
      const own = user.email && user.email_verified_at ? user.email : null;
      const others = await otherContacts(tx, userId, own);
      const key = `self-freeze-lift-asked:${open.id}:${row.lift_asked_at.toISOString()}`;
      const recipients = [
        ...(own ? [{ key, recipient: own }] : []),
        ...others.emails.map((c) => ({ key: `${key}:${c.id}`, recipient: c.target })),
      ];
      for (const to of isNew ? recipients : []) {
        await queueMail(tx, {
          userId,
          key: to.key,
          purpose: 'self-freeze-lift-asked',
          recipient: to.recipient,
          code: null,
          expiresAt: row.available_at,
          now: row.lift_asked_at,
        });
      }
      const sms = (user.phone && user.phone_verified_at) || others.phone ? ('vendor.sms' as const) : null;
      return {
        isNew,
        ask: {
          askedAt: row.lift_asked_at,
          availableAt: row.available_at,
          secondsLeft: row.seconds_left,
          told: { emails: recipients.map((to) => maskEmail(to.recipient)), sms },
        },
      };
    });
    if (asked?.isNew) {
      this.log.warn({ userId, availableAt: asked.ask.availableAt.toISOString() }, 'auth.self_freeze_lift_asked');
      mail?.afterQueue();
    }
    return asked?.ask ?? null;
  }

  async lift(userId: string): Promise<SelfFreezeLiftResult> {
    assertLiftWaitSet(this.waitSeconds);
    const { ended, ...result } = await transaction(this.sql, async (tx): Promise<SelfFreezeLiftResult & { ended: number }> => {
      await tx`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
      const open = await this.openFreeze(tx, userId);
      if (!open) return { frozen: false as const, changed: false, liftedAt: null, ended: 0 };
      assertLiftable(open);
      const lifted = LiftedRow.parse(
        (await tx`UPDATE account_self_freezes SET state = 'lifted', lifted_at = now() WHERE id = ${open.id} RETURNING lifted_at`)[0],
      );
      const ended = open.reason === 'compromise' ? (await endAllAccess(tx, userId, { opens: true })).sessions : 0;
      return { frozen: false as const, changed: true, liftedAt: lifted.lifted_at, ended };
    });
    if (ended > 0) await syncNavigatorSessionsClosedForUser(this.sql, userId);
    if (result.changed) this.log.warn({ userId, liftedAt: result.liftedAt?.toISOString() ?? null }, 'auth.self_freeze_lifted');
    return result;
  }

  private async openFreeze(tx: Queryable, userId: string): Promise<OpenFreeze | undefined> {
    const wait = this.waitSeconds;
    assertLiftWaitSet(wait);
    const rows = OpenFreezeRow.array().parse(
      await tx`
      SELECT id, reason, lift_asked_at, password_renewed_at,
             starts + make_interval(secs => ${wait}) AS available_at,
             starts + make_interval(secs => ${wait}) <= now() AS due,
             ceil(extract(epoch FROM starts + make_interval(secs => ${wait}) - now()))::int AS seconds_left
        FROM (SELECT *, CASE WHEN reason = 'compromise' THEN lift_asked_at ELSE since END AS starts
                FROM account_self_freezes WHERE user_id = ${userId} AND state = 'frozen') AS open`,
    );
    return rows[0];
  }
}
