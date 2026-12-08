import { createHash, randomUUID } from 'node:crypto';
import type { Sql } from 'postgres';
import { transaction, type Queryable } from '@intafaced/db';
import type {
  CurrentAuthorityInput,
  IdentityOperationDecision,
  IdentityOperationDecisionInput,
  IdentityOperationIntent,
} from '@intafaced/contracts';
import { normalizeIdentityOperationInput, canonicalIdentityOperationIntent } from '@intafaced/contracts/operation-identity-client';
import { identityOperationDecisionInputSchema, identityOperationDecisionSchema } from '@intafaced/contracts/operation-identity-decisions';
import { z } from 'zod';
import { lockFounderControls } from './founder-control-lock.js';

type Refusal =
  | 'auth.account_frozen'
  | 'auth.credential_denied'
  | 'auth.sub_account_denied'
  | 'trade.account_restricted'
  | 'trade.capability_inactive'
  | 'identity.account_frozen_self';
type CredentialCheck = { subject: CurrentAuthorityInput | null; expiresAt: Date | null; refusal: Refusal | null };

/** Immutable identity half of owner admission; owner restriction barriers are mandatory. */
export class OperationIdentityDecisions {
  constructor(private readonly sql: Sql) {}

  private async credential(tx: Queryable, intent: IdentityOperationIntent): Promise<CredentialCheck> {
    let subject: CurrentAuthorityInput | null = null;
    if (intent.authority.kind === 'credential' || intent.authority.kind === 'payfac_credential') subject = intent.authority.subject;
    else if (intent.authority.kind === 'delegation') {
      const [row] = await tx<Array<{ decision: unknown }>>`
        SELECT decision FROM operation_identity_decisions WHERE grant_id = ${intent.authority.parentGrantId}
      `;
      const parent = identityOperationDecisionSchema.safeParse(row?.decision);
      if (
        !parent.success ||
        parent.data.status !== 'granted' ||
        parent.data.intent.operation.service !== intent.operation.service ||
        parent.data.intent.operation.userId !== intent.operation.userId ||
        parent.data.intent.operation.kind !== 'strategy.start' ||
        parent.data.intent.authority.kind !== 'credential'
      ) {
        return { subject: null, expiresAt: null, refusal: 'auth.credential_denied' };
      }
      subject = parent.data.intent.authority.subject;
    }
    // Merchant policy and a standing customer instruction have no session or key to
    // check. The owning service vouches for the policy or instruction; identity still
    // requires an active, unfrozen user (checked by the caller) under the same lock.
    if (subject === null) {
      const unattended = intent.authority.kind === 'merchant_policy' || intent.authority.kind === 'standing_instruction';
      return { subject, expiresAt: null, refusal: unattended ? null : 'auth.credential_denied' };
    }
    if (subject.userId !== intent.operation.userId) {
      // PayFac evidence is vouched for by svc-pay. Identity still checks the
      // original parent's live identity and credential, alongside the child.
      const [actor] = await tx<Array<{ status: string }>>`
        SELECT status FROM users WHERE id = ${subject.userId} FOR SHARE
      `;
      if (!actor || actor.status !== 'active') return { subject, expiresAt: null, refusal: 'auth.account_frozen' };
    }
    const ref = subject.credential;
    const [row] =
      ref.kind === 'session'
        ? await liveSignIn(tx, ref.sessionId)
        : await tx<Array<{ user_id: string; revoked: boolean; expires_at: Date | null; account_id: string | null }>>`
          SELECT user_id, revoked, expires_at, account_id FROM api_keys WHERE id = ${ref.apiKeyId} FOR SHARE
        `;
    if (!row || row.user_id !== subject.userId || row.revoked) return { subject, expiresAt: null, refusal: 'auth.credential_denied' };
    if ('account_id' in row && row.account_id !== null && row.account_id !== subject.subAccountId)
      return { subject, expiresAt: row.expires_at, refusal: 'auth.sub_account_denied' };
    if (subject.subAccountId) {
      const [sub] = await tx<Array<{ parent_user_id: string; revoked: boolean; frozen: number | string }>>`
        SELECT parent_user_id, revoked, frozen FROM sub_accounts WHERE id = ${subject.subAccountId} FOR SHARE
      `;
      if (!sub || sub.parent_user_id !== subject.userId || sub.revoked || Number(sub.frozen) !== 0)
        return { subject, expiresAt: row.expires_at, refusal: 'auth.sub_account_denied' };
    }
    return { subject, expiresAt: row.expires_at, refusal: null };
  }

  async decide(raw: IdentityOperationDecisionInput, authenticatedOwner: string): Promise<IdentityOperationDecision> {
    const input = identityOperationDecisionInputSchema.parse(normalizeIdentityOperationInput(raw));
    const intent = input.intent;
    if (authenticatedOwner !== intent.operation.service) throw new Error('identity.operation_owner_denied');
    const fingerprint = createHash('sha256').update(canonicalIdentityOperationIntent(intent)).digest('hex');
    try {
      return await transaction(
        this.sql,
        async (tx) => {
          // Same ordering as whole-identity controls. A successful freeze and a
          // fresh grant cannot commit independently from stale snapshots.
          await lockFounderControls(tx);
          const [existing] = await tx<Array<{ fingerprint: string; decision: unknown }>>`
          SELECT fingerprint, decision FROM operation_identity_decisions
          WHERE service = ${intent.operation.service} AND kind = ${intent.operation.kind} AND business_id = ${intent.businessId}
        `;
          if (existing)
            return existing.fingerprint === fingerprint
              ? identityOperationDecisionSchema.parse(existing.decision)
              : { status: 'conflict', code: 'operation.conflict' };

          let refusal: Refusal | 'admission.cancelled' | null = input.mode === 'resolve_or_cancel' ? 'admission.cancelled' : null;
          let identityVersion = '0';
          let credentialExpiry: Date | null = null;
          // A staff close with a grace date (J-identity-14 #1): the account may still withdraw, but trades no more.
          let closing = false;
          if (refusal === null) {
            const [user] = await tx<Array<{ status: string; version: string; closing: boolean }>>`
            SELECT status, identity_control_version::text AS version, COALESCE(close_grace_until <= now(), false) AS closing
            FROM users WHERE id = ${intent.operation.userId} FOR SHARE
          `;
            closing = user?.closing === true;
            if (!user || user.status !== 'active') refusal = 'auth.account_frozen';
            else {
              identityVersion = user.version;
              const proof = await this.credential(tx, intent);
              refusal = proof.refusal;
              credentialExpiry = proof.expiresAt;
            }
          }
          const [clock] = await tx<Array<{ at: Date }>>`SELECT clock_timestamp() AS at`;
          const decidedAt = clock!.at.toISOString();
          if (refusal === null && credentialExpiry !== null && credentialExpiry <= clock!.at) refusal = 'auth.credential_denied';
          // Founder controls' trading restriction (`FounderControls.changeTrading`, under the same founder lock): a fresh
          // svc-trade operation adds exposure, so each is refused while it holds. Earlier grants stay, as on a freeze. The
          // one exception is a futures stop or take-profit the customer armed in svc-trade: it fires one reduce-only order,
          // which only cuts exposure. An svc-bank schedule (auto-invest) buys, so it is refused like any other order.
          const reduceOnly = intent.authority.kind === 'standing_instruction' && intent.authority.ownerService === 'svc-trade';
          if (refusal === null && intent.operation.service === 'svc-trade' && !reduceOnly) {
            const [trading] = await tx<Array<{ restricted: boolean }>>`
            SELECT restricted FROM trading_restrictions WHERE user_id = ${intent.operation.userId} FOR SHARE
          `;
            if (trading?.restricted || closing) refusal = 'trade.account_restricted';
          }
          if (refusal === null && intent.operation.service === 'svc-trade' && !reduceOnly) {
            const capOff = CapabilityRow.array().parse(
              await tx`
            SELECT capability FROM kyc_capabilities
            WHERE user_id = ${intent.operation.userId} AND capability = 'trade_crypto' AND state = 'inactive'
          `,
            );
            if (capOff[0]) refusal = 'trade.capability_inactive';
          }
          // The owner's own freeze (J-wallet-13 #1 #2): INTAFACED takes no trading action for the person while it holds, a
          // reduce-only stop included (svc-trade refuses those by the same freeze). Read after the user row's share lock,
          // which the freeze takes FOR UPDATE, so a freeze and a fresh grant never both commit from stale reads.
          if (refusal === null && intent.operation.service === 'svc-trade') {
            const [own] = await tx<Array<{ id: string }>>`
            SELECT id FROM account_self_freezes WHERE user_id = ${intent.operation.userId} AND state = 'frozen'
          `;
            if (own) refusal = 'identity.account_frozen_self';
          }
          const decision: IdentityOperationDecision =
            refusal !== null
              ? { status: 'cancelled', intent, decidedAt, code: refusal }
              : { status: 'granted', intent, decidedAt, grantId: randomUUID(), identityVersion };
          const validated = identityOperationDecisionSchema.parse(decision);
          await tx`
          INSERT INTO operation_identity_decisions (service, kind, business_id, fingerprint, grant_id, decision)
          VALUES (${intent.operation.service}, ${intent.operation.kind}, ${intent.businessId}, ${fingerprint},
            ${validated.status === 'granted' ? validated.grantId : null}, ${tx.json(validated as never)})
        `;
          return validated;
        },
        { isolation: 'read committed' },
      );
    } catch {
      return { status: 'unavailable', code: 'authority.unavailable' };
    }
  }
}

const CapabilityRow = z.object({ capability: z.string() });

const SignInRow = z.object({
  id: z.string(),
  user_id: z.string(),
  revoked: z.boolean(),
  expires_at: z.date().nullable(),
  rotated_at: z.date().nullable(),
  successor_id: z.string().nullable(),
});
const ChainTip = z.object({ id: z.string() });

/**
 * The sign-in a stored session id belongs to, as it is now. A refresh rotates a sign-in: the old row is revoked with a
 * rotation stamp and names its successor. A grant kept on the old id (a copy follow's, a grid's start) follows that
 * chain to the live tip, locked, so the tip's own revoke and expiry decide. A revoke with no rotation stamp (sign-out,
 * a reuse burn, an operator ending it) ends the chain there. A sign-in still rotating after three reads is denied.
 */
async function liveSignIn(
  tx: Queryable,
  sessionId: string,
): Promise<Array<{ user_id: string; revoked: boolean; expires_at: Date | null }>> {
  let from = sessionId;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const [tip] = ChainTip.array().parse(
      await tx`
      WITH RECURSIVE chain AS (
        SELECT id, revoked, rotated_at, successor_id, 0 AS depth FROM sessions WHERE id = ${from}
        UNION ALL
        SELECT s.id, s.revoked, s.rotated_at, s.successor_id, chain.depth + 1
          FROM chain JOIN sessions s ON s.id = chain.successor_id
         WHERE chain.revoked AND chain.rotated_at IS NOT NULL AND chain.depth < 10000
      )
      SELECT id FROM chain ORDER BY depth DESC LIMIT 1
    `,
    );
    if (!tip) return [];
    const [row] = SignInRow.array().parse(
      await tx`
      SELECT id, user_id, revoked, expires_at, rotated_at, successor_id FROM sessions WHERE id = ${tip.id} FOR SHARE
    `,
    );
    if (!row) return [];
    if (!(row.revoked && row.rotated_at !== null && row.successor_id !== null)) {
      return [{ user_id: row.user_id, revoked: row.revoked, expires_at: row.expires_at }];
    }
    from = row.id;
  }
  return [];
}
