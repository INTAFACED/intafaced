import type { Sql } from 'postgres';
import type { TokenConfig } from '@intafaced/auth';
import type { ActionApprovalService } from './action-approval-service.js';
import { requirePrivilegedDualControl, PrivilegedDualControlError } from './privileged-dual-control.js';

const LEGACY_KEY_ID = 'legacy';
export const AUTH_KEY_ROTATE_TARGET = 'identity.auth_key_rotate';
export const AUTH_KEY_REMOVE_OLD_TARGET = 'identity.auth_key_remove_old';

export type AuthKeyErrorCode =
  | 'auth_key.material_missing'
  | 'auth_key.already_known'
  | 'auth_key.nothing_to_remove'
  | 'auth_key.invalid_id'
  | 'auth_key.approval_required';

export class AuthKeyError extends Error {
  constructor(
    message: string,
    readonly code: AuthKeyErrorCode,
  ) {
    super(message);
    this.name = 'AuthKeyError';
  }
}

const KEY_ID = /^[a-z0-9][a-z0-9._-]{0,31}$/;

export function parseAuthKeys(raw: string | undefined): Map<string, string> {
  const keys = new Map<string, string>();
  for (const part of (raw ?? '').split(',')) {
    const entry = part.trim();
    if (!entry) continue;
    const at = entry.indexOf(':');
    const id = at < 0 ? '' : entry.slice(0, at);
    const secret = at < 0 ? '' : entry.slice(at + 1);
    if (!KEY_ID.test(id) || id === LEGACY_KEY_ID)
      throw new Error('IDENTITY_AUTH_KEYS: each entry is id:secret with a lowercase id other than "legacy"');
    if (secret.length < 32) throw new Error('IDENTITY_AUTH_KEYS: each secret must be at least 32 characters');
    if (keys.has(id)) throw new Error('IDENTITY_AUTH_KEYS: duplicate key id');
    keys.set(id, secret);
  }
  return keys;
}

export interface AuthKeyState {
  readonly activeKeyId: string;
  readonly previousKeyIds: string[];
  readonly activatedAt: string | null;
  readonly nextRemoval: string[] | null;
  readonly availableKeyIds: string[];
}

interface Row {
  key_id: string;
  state: 'active' | 'verify_only';
  activated_at: Date;
}

export class AuthKeyRing {
  private active: { keyId?: string; secret: string } = { secret: '' };
  private verifyOnly: { keyId: string; secret: string }[] = [];
  private activatedAt: Date | null = null;
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly sql: Sql,
    private readonly legacySecret: string,
    private readonly keys: ReadonlyMap<string, string>,
    private readonly approvals: Pick<ActionApprovalService, 'consume'>,
  ) {
    this.active = { secret: legacySecret };
  }

  tokenConfig<T extends object>(base: T): T & Pick<TokenConfig, 'secret' | 'keyId' | 'verifyOnly'> {
    return Object.create(null, {
      ...Object.getOwnPropertyDescriptors(base),
      secret: { enumerable: true, get: () => this.active.secret },
      keyId: { enumerable: true, get: () => this.active.keyId },
      verifyOnly: { enumerable: true, get: () => this.verifyOnly },
    }) as T & Pick<TokenConfig, 'secret' | 'keyId' | 'verifyOnly'>;
  }

  private material(keyId: string): string | undefined {
    return keyId === LEGACY_KEY_ID ? this.legacySecret : this.keys.get(keyId);
  }

  private refreshSeq = 0;
  private appliedSeq = 0;

  async refresh(query: Sql = this.sql): Promise<void> {
    const seq = ++this.refreshSeq;
    const rows = await query<Row[]>`SELECT key_id, state, activated_at FROM auth_signing_keys ORDER BY activated_at`;
    const active = rows.find((r) => r.state === 'active');
    const activeSecret = active ? this.material(active.key_id) : this.legacySecret;
    if (!activeSecret || seq < this.appliedSeq) return;
    this.appliedSeq = seq;
    const verify: { keyId: string; secret: string }[] = [];
    for (const r of rows) {
      if (r.state !== 'verify_only') continue;
      const secret = this.material(r.key_id);
      if (secret) verify.push({ keyId: r.key_id, secret });
    }
    this.active = active ? { keyId: active.key_id, secret: activeSecret } : { secret: this.legacySecret };
    this.verifyOnly = verify;
    this.activatedAt = active?.activated_at ?? null;
  }

  start(everyMs = 5000): void {
    this.timer = setInterval(() => void this.refresh().catch(() => undefined), everyMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async state(): Promise<AuthKeyState> {
    await this.refresh();
    const previous = this.verifyOnly.map((k) => k.keyId);
    return {
      activeKeyId: this.active.keyId ?? LEGACY_KEY_ID,
      previousKeyIds: previous,
      activatedAt: this.activatedAt?.toISOString() ?? null,
      nextRemoval: previous.length > 0 ? previous : null,
      availableKeyIds: [LEGACY_KEY_ID, ...this.keys.keys()],
    };
  }

  private async approve(
    targetId: string,
    fields: Record<string, string>,
    { actorId, approvalId, operationId }: { actorId: string; approvalId: string; operationId: string },
  ) {
    try {
      return await requirePrivilegedDualControl(this.approvals, { actorId, approvalId, operationId, targetId, fields });
    } catch (err) {
      if (err instanceof PrivilegedDualControlError) throw new AuthKeyError(err.message, 'auth_key.approval_required');
      throw err;
    }
  }

  async rotate(input: { keyId: string; actorId: string; approvalId: string; operationId: string }): Promise<AuthKeyState> {
    if (!KEY_ID.test(input.keyId) || input.keyId === LEGACY_KEY_ID) throw new AuthKeyError('Key id is not valid', 'auth_key.invalid_id');
    if (!this.keys.has(input.keyId)) throw new AuthKeyError('No key material for that id on this host', 'auth_key.material_missing');
    await this.approve(AUTH_KEY_ROTATE_TARGET, { keyId: input.keyId }, input);
    await this.sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext('identity.auth_signing_keys'))`;
      const [known] = await tx<Array<{ key_id: string }>>`SELECT key_id FROM auth_signing_keys WHERE key_id = ${input.keyId}`;
      if (known) throw new AuthKeyError('That key id was already used', 'auth_key.already_known');
      const retired = await tx<Array<{ key_id: string }>>`
        UPDATE auth_signing_keys SET state = 'verify_only', retired_at = now() WHERE state = 'active' RETURNING key_id`;
      if (retired.length === 0) {
        await tx`INSERT INTO auth_signing_keys (key_id, state, retired_at, actor_id, approval_id)
          VALUES (${LEGACY_KEY_ID}, 'verify_only', now(), ${input.actorId}, ${input.approvalId})
          ON CONFLICT (key_id) DO NOTHING`;
      }
      await tx`INSERT INTO auth_signing_keys (key_id, state, actor_id, approval_id)
        VALUES (${input.keyId}, 'active', ${input.actorId}, ${input.approvalId})`;
    });
    return this.state();
  }

  async removeOld(input: { actorId: string; approvalId: string; operationId: string }): Promise<AuthKeyState> {
    await this.refresh();
    const ids = this.verifyOnly.map((k) => k.keyId);
    if (ids.length === 0) throw new AuthKeyError('There is no previous key to remove', 'auth_key.nothing_to_remove');
    await this.approve(AUTH_KEY_REMOVE_OLD_TARGET, { keyIds: [...ids].sort().join(',') }, input);
    await this.sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext('identity.auth_signing_keys'))`;
      await tx`UPDATE auth_signing_keys SET state = 'removed', retired_at = now() WHERE state = 'verify_only' AND key_id = ANY(${ids})`;
    });
    return this.state();
  }
}
