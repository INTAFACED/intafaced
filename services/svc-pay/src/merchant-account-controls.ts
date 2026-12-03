import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { pendingIdentityIntentCount } from './payment-admission.js';
import type { Sql } from 'postgres';
import { transaction, type Queryable } from '@intafaced/db';
import type { AccountControlInput, AccountControlResult, AccountControlState, Context } from '@intafaced/contracts';
import { accountControlInputSchema, accountControlResultSchema, accountControlStateSchema } from '@intafaced/contracts/account-controls';

export type FounderAuthority = (ctx: Context) => Promise<string>;
export type PendingIdentityIntentDrain = (tx: Queryable, merchantId: string) => Promise<void>;
const MAX_UNAUTHORIZED_REFUSALS_PER_MERCHANT = 10;
const MerchantOwnerRow = z.object({ user_id: z.string() });
const DenialCountsRow = z.object({ non_owner_total: z.number().int(), for_actor: z.number().int() });
function isStorableJsonText(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code === 0) return false;
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < value.length ? value.charCodeAt(i + 1) : 0;
      if (next < 0xdc00 || next > 0xdfff) return false;
      i++;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return false;
    }
  }
  return true;
}
export class MerchantControlError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}
function canonical(input: AccountControlInput): string {
  return JSON.stringify({
    requestId: input.requestId,
    target: input.target,
    action: input.action,
    reason: input.reason,
    expectedVersion: input.expectedVersion,
  });
}
export class MerchantAccountControls {
  constructor(
    private readonly sql: Sql,
    private readonly authority: FounderAuthority,
    private readonly drain?: PendingIdentityIntentDrain,
  ) {}
  private async operator(ctx: Context): Promise<string> {
    if (ctx.service || !ctx.principal) throw new MerchantControlError('operator.denied');
    if (!ctx.principal.mfa) throw new MerchantControlError('mfa.required');
    if (ctx.principal.kid || ctx.principal.sub_account || ctx.principal.expiresAt.getTime() <= Date.now())
      throw new MerchantControlError('operator.denied');
    const actor = await this.authority(ctx);
    if (actor.toLowerCase() !== ctx.principal.userId.toLowerCase()) throw new MerchantControlError('operator.denied');
    return actor.toLowerCase();
  }
  private state(
    merchantId: string,
    row: { operations_control_version: unknown; operations_restricted: unknown; status: unknown },
  ): AccountControlState {
    return accountControlStateSchema.parse({
      target: { area: 'merchant', merchantId },
      version: String(row.operations_control_version),
      restricted: Boolean(row.operations_restricted) || row.status === 'suspended' || row.status === 'closed',
    });
  }
  async getState(ctx: Context, input: { target: AccountControlInput['target'] }): Promise<AccountControlState | null> {
    await this.operator(ctx);
    if (input.target.area !== 'merchant') throw new MerchantControlError('target.not_found');
    const rows = await this
      .sql`SELECT status,operations_control_version,operations_restricted FROM pay.merchants WHERE id=${input.target.merchantId}`;
    return rows[0]
      ? this.state(
          input.target.merchantId,
          rows[0] as { operations_control_version: unknown; operations_restricted: unknown; status: unknown },
        )
      : null;
  }
  async history(ctx: Context, input: { target: AccountControlInput['target']; limit: number }): Promise<AccountControlResult[]> {
    await this.operator(ctx);
    if (input.target.area !== 'merchant') throw new MerchantControlError('target.not_found');
    const merchantId = input.target.merchantId.toLowerCase();
    const rows = await this.sql`
      WITH authorized AS (
        SELECT sequence, result
        FROM pay.account_control_audit
        WHERE merchant_id = ${merchantId}
          AND (
            result->>'outcome' = 'refused'
            AND result->>'code' IN ('operator.denied', 'mfa.required', 'authority.unavailable')
            AND result->'current' = 'null'::jsonb
          ) IS NOT TRUE
        ORDER BY sequence DESC
        LIMIT ${input.limit}
      ),
      unauthorized AS (
        SELECT sequence, result
        FROM pay.account_control_audit
        WHERE merchant_id = ${merchantId}
          AND (
            result->>'outcome' = 'refused'
            AND result->>'code' IN ('operator.denied', 'mfa.required', 'authority.unavailable')
            AND result->'current' = 'null'::jsonb
          ) IS TRUE
        ORDER BY sequence DESC
        LIMIT GREATEST(0, ${input.limit}::int - (SELECT count(*)::int FROM authorized))
      )
      SELECT result
      FROM (
        SELECT sequence, result FROM authorized
        UNION ALL
        SELECT sequence, result FROM unauthorized
      ) combined
      ORDER BY sequence DESC`;
    return rows.map((row) => accountControlResultSchema.parse(row.result));
  }
  async change(ctx: Context, raw: AccountControlInput): Promise<AccountControlResult> {
    const parsed = accountControlInputSchema.parse(raw);
    const input = {
      ...parsed,
      requestId: parsed.requestId.toLowerCase(),
      target: parsed.target.area === 'merchant' ? { ...parsed.target, merchantId: parsed.target.merchantId.toLowerCase() } : parsed.target,
    };
    if (input.target.area !== 'merchant') throw new MerchantControlError('target.not_found');
    if (!isStorableJsonText(input.reason)) throw new MerchantControlError('invalid.reason');
    const merchantId = input.target.merchantId;
    let actor: string | null = ctx.principal?.userId.toLowerCase() ?? null;
    let denial: Extract<AccountControlResult, { outcome: 'refused' }>['code'] | null = null;
    try {
      actor = await this.operator(ctx);
    } catch (error) {
      denial =
        error instanceof MerchantControlError && (error.code === 'operator.denied' || error.code === 'mfa.required')
          ? error.code
          : 'authority.unavailable';
    }
    const fingerprint = createHash('sha256').update(canonical(input)).digest('hex');
    if (denial) {
      const result = accountControlResultSchema.parse({
        auditId: randomUUID(),
        requestId: input.requestId,
        target: input.target,
        action: input.action,
        reason: input.reason,
        occurredAt: new Date().toISOString(),
        outcome: 'refused',
        changed: false,
        actorUserId: actor,
        code: denial,
        current: null,
      });
      await transaction(
        this.sql,
        async (tx) => {
          await tx`SELECT pg_advisory_xact_lock(hashtextextended('pay.control.denial:' || ${merchantId}, 0))`;
          const merchantRows = MerchantOwnerRow.array().parse(await tx`SELECT user_id FROM pay.merchants WHERE id = ${merchantId}`);
          const ownerId = merchantRows[0]?.user_id.toLowerCase();
          if (!ownerId) return;
          const isOwner = actor !== null && actor === ownerId;
          const counts = DenialCountsRow.array().parse(
            await tx`
              SELECT
                count(*) FILTER (WHERE actor_user_id IS DISTINCT FROM ${ownerId}::uuid)::int AS non_owner_total,
                count(*) FILTER (WHERE actor_user_id IS NOT DISTINCT FROM ${actor}::uuid)::int AS for_actor
              FROM pay.account_control_audit
              WHERE merchant_id = ${merchantId}
                AND (
                  result->>'outcome' = 'refused'
                  AND result->>'code' IN ('operator.denied', 'mfa.required', 'authority.unavailable')
                  AND result->'current' = 'null'::jsonb
                ) IS TRUE`,
          );
          const row = counts[0];
          if ((row?.for_actor ?? 0) >= 1) return;
          if (!isOwner && (row?.non_owner_total ?? 0) >= MAX_UNAUTHORIZED_REFUSALS_PER_MERCHANT) return;
          await tx`INSERT INTO pay.account_control_audit(id,request_id,actor_user_id,merchant_id,fingerprint,result) VALUES(${result.auditId},${input.requestId},${actor},${merchantId},${fingerprint},${tx.json(result)})`;
        },
        { isolation: 'read committed' },
      );
      return result;
    }
    return transaction(
      this.sql,
      async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(hashtext('pay.control:'||${input.requestId}))`;
        const base = {
          auditId: randomUUID(),
          requestId: input.requestId,
          target: input.target,
          action: input.action,
          reason: input.reason,
          occurredAt: new Date().toISOString(),
        };
        const record = async (rawResult: unknown, replay: boolean): Promise<AccountControlResult> => {
          const result = accountControlResultSchema.parse(rawResult);
          await tx`INSERT INTO pay.account_control_audit(id,request_id,actor_user_id,merchant_id,fingerprint,result) VALUES(${result.auditId},${input.requestId},${actor},${merchantId},${fingerprint},${tx.json(result)})`;
          if (replay)
            await tx`INSERT INTO pay.account_control_requests(request_id,actor_key,fingerprint,result) VALUES(${input.requestId},${actor ?? 'anonymous'},${fingerprint},${tx.json(result)})`;
          return result;
        };
        const previous = await tx`SELECT * FROM pay.account_control_requests WHERE request_id=${input.requestId}`;
        if (previous[0]) {
          if (previous[0].actor_key === actor && previous[0].fingerprint === fingerprint)
            return accountControlResultSchema.parse(previous[0].result);
          return record(
            { ...base, outcome: 'refused', changed: false, actorUserId: actor, code: 'request.conflict', current: null },
            false,
          );
        }
        const rows =
          await tx`SELECT status,operations_control_version,operations_restricted,operations_restore_status FROM pay.merchants WHERE id=${merchantId} FOR UPDATE`;
        const row = rows[0];
        if (!row)
          return record({ ...base, outcome: 'refused', changed: false, actorUserId: actor, code: 'target.not_found', current: null }, true);
        const before = this.state(
          merchantId,
          row as { operations_control_version: unknown; operations_restricted: unknown; status: unknown },
        );
        if (input.expectedVersion !== before.version)
          return record(
            { ...base, outcome: 'conflict', changed: false, actorUserId: actor, code: 'restriction.version_conflict', current: before },
            true,
          );
        const restricting = input.action === 'restrict';
        if (!restricting && before.restricted && (row.status === 'closed' || row.operations_restore_status === null))
          return record(
            { ...base, outcome: 'refused', changed: false, actorUserId: actor, code: 'restore.not_permitted', current: before },
            true,
          );
        if (before.restricted === restricting)
          return record({ ...base, outcome: 'noop', changed: false, actorUserId: actor, before, after: before }, true);
        if (restricting) {
          const pending = await pendingIdentityIntentCount(tx, merchantId);
          if (pending) {
            if (!this.drain)
              return record(
                { ...base, outcome: 'refused', changed: false, actorUserId: actor, code: 'authority.unavailable', current: before },
                true,
              );
            try {
              await this.drain(tx, merchantId);
              if (await pendingIdentityIntentCount(tx, merchantId)) throw new MerchantControlError('authority.unavailable');
            } catch {
              return record(
                { ...base, outcome: 'refused', changed: false, actorUserId: actor, code: 'authority.unavailable', current: before },
                true,
              );
            }
          }
        }
        const status = restricting ? 'suspended' : String(row.operations_restore_status);
        const version = (BigInt(before.version) + 1n).toString();
        await tx`UPDATE pay.merchants SET status=${status}::pay.merchant_status,operations_restricted=${restricting},operations_control_version=${version},operations_restore_status=${restricting ? String(row.status) : null}::pay.merchant_status,updated_at=now() WHERE id=${merchantId}`;
        await tx`INSERT INTO pay.merchant_status_events(merchant_id,from_status,to_status,reason,actor_id,actor_scope) VALUES(${merchantId},${String(row.status)}::pay.merchant_status,${status}::pay.merchant_status,${input.reason},${actor},'identity.operator_entitlement')`;
        return record(
          {
            ...base,
            outcome: 'changed',
            changed: true,
            actorUserId: actor,
            before,
            after: { ...before, version, restricted: restricting },
          },
          true,
        );
      },
      { isolation: 'read committed' },
    );
  }
}
