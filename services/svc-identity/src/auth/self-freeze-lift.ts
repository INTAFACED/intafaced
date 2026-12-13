import type { Sql } from 'postgres';
import { transaction } from '@intafaced/db';

export type SelfFreezeLiftCode = 'identity.self_freeze_lift_wait_unset' | 'identity.self_freeze_lift_too_soon';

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

type WarnLog = { warn(obj: Record<string, unknown>, msg: string): void };

export class SelfFreezeLift {
  private log: WarnLog = {
    warn: (obj, msg) => process.stderr.write(`${JSON.stringify({ level: 'warn', ...obj, msg })}\n`),
  };

  constructor(
    private readonly sql: Sql,
    private readonly waitSeconds: number | undefined,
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
    const wait = this.waitSeconds;
    assertLiftWaitSet(wait);
    const open = await this.sql<Array<{ available_at: Date; due: boolean; seconds_left: number }>>`
      SELECT since + make_interval(secs => ${wait}) AS available_at,
             since + make_interval(secs => ${wait}) <= now() AS due,
             ceil(extract(epoch FROM since + make_interval(secs => ${wait}) - now()))::int AS seconds_left
        FROM account_self_freezes WHERE user_id = ${userId} AND state = 'frozen'`;
    const row = open[0];
    if (row && !row.due)
      throw new SelfFreezeLiftError('identity.self_freeze_lift_too_soon', row.available_at, Math.max(1, row.seconds_left));
  }

  async lift(userId: string): Promise<SelfFreezeLiftResult> {
    const wait = this.waitSeconds;
    assertLiftWaitSet(wait);
    const result = await transaction(this.sql, async (tx): Promise<SelfFreezeLiftResult> => {
      await tx`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
      const open = await tx<Array<{ id: string; available_at: Date; due: boolean; seconds_left: number }>>`
        SELECT id,
               since + make_interval(secs => ${wait}) AS available_at,
               since + make_interval(secs => ${wait}) <= now() AS due,
               ceil(extract(epoch FROM since + make_interval(secs => ${wait}) - now()))::int AS seconds_left
          FROM account_self_freezes WHERE user_id = ${userId} AND state = 'frozen'`;
      const row = open[0];
      if (!row) return { frozen: false as const, changed: false, liftedAt: null };
      if (!row.due) throw new SelfFreezeLiftError('identity.self_freeze_lift_too_soon', row.available_at, Math.max(1, row.seconds_left));
      const lifted = await tx<Array<{ lifted_at: Date }>>`
        UPDATE account_self_freezes SET state = 'lifted', lifted_at = now() WHERE id = ${row.id} RETURNING lifted_at`;
      return { frozen: false as const, changed: true, liftedAt: lifted[0]!.lifted_at };
    });
    if (result.changed) this.log.warn({ userId, liftedAt: result.liftedAt?.toISOString() ?? null }, 'auth.self_freeze_lifted');
    return result;
  }
}
