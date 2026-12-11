import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { type TestDatabase } from '@intafaced/db';
import { createTestDatabase } from '../fixture-truncate.testkit.js';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context, IdentityOperationDecisionInput, IdentityOperationIntent } from '@intafaced/contracts';
import { FounderControls, parseFounderPair } from './founder-controls.js';
import { approvedUnfreeze } from './unfreeze-approval.testkit.js';
import { OperationIdentityDecisions } from './operation-identity-decisions.js';

const url = process.env.TEST_DATABASE_URL;
const migrationDirectory = join(dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const migrations = readdirSync(migrationDirectory)
  .filter((name) => name.endsWith('.sql') && !name.endsWith('.down.sql'))
  .sort()
  .map((name) => readFileSync(join(migrationDirectory, name), 'utf8'));
const tokens = {
  secret: 'synthetic-operation-tests-signing-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};

describe.runIf(Boolean(url))('durable identity operation decisions', () => {
  let db: TestDatabase;
  let controls: FounderControls;
  let secondFounder: string;
  let decisions: OperationIdentityDecisions;
  let founder: Context;
  let target: Context;

  async function seed(): Promise<Context> {
    const userId = randomUUID(),
      sessionId = randomUUID();
    await db.sql`INSERT INTO users (id,handle,email,password_hash,totp_secret,totp_enrolled_at) VALUES
      (${userId},${userId.replaceAll('-', '').slice(0, 20)},${`${userId}@example.test`},'synthetic-hash','synthetic-verified-factor',now())`;
    await db.sql`INSERT INTO sessions(id,user_id,refresh_hash,mfa,expires_at) VALUES
      (${sessionId},${userId},${`synthetic:${sessionId}`},true,now()+interval '1 day')`;
    const issued = await issueAccessToken(
      { userId, sessionId, scopes: ['identity:read', 'identity:write', 'ops:read', 'ops:write'], mfa: true },
      tokens,
    );
    return { principal: await verifyAccessToken(issued.token, tokens), service: null, region: 'DE', requestId: randomUUID() };
  }
  function intent(kind: 'order.place' | 'strategy.start' = 'order.place'): IdentityOperationIntent {
    return {
      operation: { service: 'svc-trade', kind, userId: target.principal!.userId },
      businessId: randomUUID(),
      payloadHash: 'sha256:' + 'a'.repeat(64),
      authority: {
        kind: 'credential',
        subject: { userId: target.principal!.userId, credential: { kind: 'session', sessionId: target.principal!.sid } },
      },
    };
  }
  const grant = (value: IdentityOperationIntent): IdentityOperationDecisionInput => ({ mode: 'grant', intent: value });
  const cancel = (value: IdentityOperationIntent): IdentityOperationDecisionInput => ({ mode: 'resolve_or_cancel', intent: value });
  const change = async (action: 'restrict' | 'restore', expectedVersion: string) =>
    controls.change(founder, {
      requestId: randomUUID(),
      target: { area: 'identity', userId: target.principal!.userId },
      action,
      reason: 'Synthetic concurrency proof',
      expectedVersion,
      ...(action === 'restore'
        ? {
            approvalId: await approvedUnfreeze(db.sql, {
              requesterId: founder.principal!.userId,
              approverId: secondFounder,
              userId: target.principal!.userId,
              reason: 'Synthetic concurrency proof',
              expectedVersion,
            }),
          }
        : {}),
    });

  beforeEach(async () => {
    if (!db) db = await createTestDatabase({ service: 'identity', url, migrations });
    await db.truncateAll();
    founder = await seed();
    const second = await seed();
    secondFounder = second.principal!.userId;
    target = await seed();
    controls = new FounderControls(db.sql, parseFounderPair(founder.principal!.userId, second.principal!.userId));
    expect(await controls.bootstrap()).toBe(true);
    decisions = new OperationIdentityDecisions(db.sql);
  });
  afterAll(async () => {
    await db?.drop();
  });






  it("refuses every fresh trading operation while the owner's own freeze holds, a bot's child, a copy and a standing order included, and grants again once lifted (J-wallet-13 #2)", async () => {
    const userId = target.principal!.userId;
    const before = intent();
    const original = await decisions.decide(grant(before), 'svc-trade');
    const bot = await decisions.decide(grant(intent('strategy.start')), 'svc-trade');
    expect(bot).toMatchObject({ status: 'granted' });
    await db.sql`INSERT INTO account_self_freezes (user_id, reason) VALUES (${userId}, 'compromise')`;
    expect(await decisions.decide(grant(before), 'svc-trade')).toEqual(original);
    const during = intent();
    const refused = await decisions.decide(grant(during), 'svc-trade');
    expect(refused).toMatchObject({ status: 'cancelled', code: 'identity.account_frozen_self', intent: during });
    expect(await decisions.decide(grant(intent('strategy.start')), 'svc-trade')).toMatchObject({ code: 'identity.account_frozen_self' });
    const child: IdentityOperationIntent = {
      ...intent(),
      operation: { service: 'svc-trade', kind: 'algo.child', userId },
      authority: { kind: 'delegation', parentGrantId: (bot as { grantId: string }).grantId },
    };
    expect(await decisions.decide(grant(child), 'svc-trade')).toMatchObject({ code: 'identity.account_frozen_self' });
    for (const ownerService of ['svc-trade', 'svc-bank'] as const) {
      const standing: IdentityOperationIntent = {
        businessId: `${ownerService}:${randomUUID()}`,
        payloadHash: 'sha256:' + 'a'.repeat(64),
        operation: { service: 'svc-trade', kind: 'order.place', userId },
        authority: { kind: 'standing_instruction', instructionId: randomUUID(), ownerService },
      };
      expect(await decisions.decide(grant(standing), 'svc-trade')).toMatchObject({ code: 'identity.account_frozen_self' });
    }
    const other = await seed();
    const theirs: IdentityOperationIntent = {
      ...intent(),
      operation: { service: 'svc-trade', kind: 'order.place', userId: other.principal!.userId },
      authority: {
        kind: 'credential',
        subject: { userId: other.principal!.userId, credential: { kind: 'session', sessionId: other.principal!.sid } },
      },
    };
    expect(await decisions.decide(grant(theirs), 'svc-trade')).toMatchObject({ status: 'granted' });
    await db.sql`UPDATE account_self_freezes SET state = 'lifted', lifted_at = now() WHERE user_id = ${userId}`;
    expect(await decisions.decide(grant(during), 'svc-trade')).toEqual(refused);
    expect(await decisions.decide(grant(intent()), 'svc-trade')).toMatchObject({ status: 'granted' });
  });

  it('refuses every fresh trading operation while a staff close with a grace date waits for its date (J-identity-14 #1)', async () => {
    const userId = target.principal!.userId;
    const before = intent();
    const original = await decisions.decide(grant(before), 'svc-trade');
    expect(original).toMatchObject({ status: 'granted' });
    await db.sql`UPDATE users SET closed_reason = 'other', close_grace_until = now() + interval '14 days' WHERE id = ${userId}`;
    expect(await decisions.decide(grant(before), 'svc-trade')).toEqual(original);
    expect(await decisions.decide(grant(intent()), 'svc-trade')).toMatchObject({ status: 'cancelled', code: 'trade.account_restricted' });
    expect(await decisions.decide(grant(intent('strategy.start')), 'svc-trade')).toMatchObject({ code: 'trade.account_restricted' });
    await db.sql`UPDATE users SET closed_reason = NULL, close_grace_until = NULL WHERE id = ${userId}`;
    expect(await decisions.decide(grant(intent()), 'svc-trade')).toMatchObject({ status: 'granted' });
  });







  it('refuses fresh admission on a frozen sub-account as currentAuthority does, keeps an earlier grant, and grants again once unfrozen (#10101)', async () => {
    const subId = randomUUID();
    const userId = target.principal!.userId;
    await db.sql`INSERT INTO sub_accounts(id,parent_user_id,label) VALUES (${subId},${userId},'Paused partition')`;
    const onSub = (): IdentityOperationIntent => ({
      ...intent(),
      authority: {
        kind: 'credential',
        subject: { userId, credential: { kind: 'session', sessionId: target.principal!.sid }, subAccountId: subId },
      },
    });
    const earlier = onSub();
    const admitted = await decisions.decide(grant(earlier), 'svc-trade');
    expect(admitted).toMatchObject({ status: 'granted' });
    await db.sql`UPDATE sub_accounts SET frozen=1 WHERE id=${subId}`;
    const during = onSub();
    const subject = during.authority.kind === 'credential' ? during.authority.subject : null;
    expect(await controls.currentAuthority(subject!)).toMatchObject({ status: 'denied', code: 'auth.sub_account_denied' });
    expect(await decisions.decide(grant(during), 'svc-trade')).toMatchObject({ status: 'cancelled', code: 'auth.sub_account_denied' });
    expect(await decisions.decide(cancel(earlier), 'svc-trade')).toEqual(admitted);
    await db.sql`UPDATE sub_accounts SET frozen=0 WHERE id=${subId}`;
    expect(await decisions.decide(grant(onSub()), 'svc-trade')).toMatchObject({ status: 'granted' });
  });



  function payfacIntent(actor: Context, explicit = false): IdentityOperationIntent {
    const actorMerchantId = randomUUID(),
      subjectMerchantId = randomUUID();
    return {
      businessId: randomUUID(),
      payloadHash: 'sha256:' + 'a'.repeat(64),
      operation: { service: 'svc-pay', kind: 'payment.create', userId: target.principal!.userId, merchantId: subjectMerchantId },
      authority: {
        kind: 'payfac_credential',
        subject: { userId: actor.principal!.userId, credential: { kind: 'session', sessionId: actor.principal!.sid } },
        area: 'payment',
        proof: explicit
          ? { kind: 'explicit_grant', actorMerchantId, subjectMerchantId, grantEventId: randomUUID(), grantSequence: '7' }
          : { kind: 'root_relation', actorMerchantId, subjectMerchantId },
      },
    };
  }



  it('grants payment.refund with area payment.refund and cancels revoked or foreign credentials (#4538)', async () => {
    const actor = await seed();
    const actorMerchantId = randomUUID();
    const subjectMerchantId = randomUUID();
    const refundIntent: IdentityOperationIntent = {
      businessId: `payment.refund:${randomUUID()}:rf-1`,
      payloadHash: 'sha256:' + 'b'.repeat(64),
      operation: { service: 'svc-pay', kind: 'payment.refund', userId: target.principal!.userId, merchantId: subjectMerchantId },
      authority: {
        kind: 'payfac_credential',
        subject: { userId: actor.principal!.userId, credential: { kind: 'session', sessionId: actor.principal!.sid } },
        area: 'payment.refund',
        proof: { kind: 'explicit_grant', actorMerchantId, subjectMerchantId, grantEventId: randomUUID(), grantSequence: '9' },
      },
    };
    const admitted = await decisions.decide(grant(refundIntent), 'svc-pay');
    expect(admitted).toMatchObject({ status: 'granted', intent: refundIntent });

    await db.sql`UPDATE sessions SET revoked=true WHERE id=${actor.principal!.sid}`;
    expect(await decisions.decide(grant({ ...refundIntent, businessId: `payment.refund:${randomUUID()}:rf-2` }), 'svc-pay')).toMatchObject({
      status: 'cancelled',
      code: 'auth.credential_denied',
    });
    expect(await decisions.decide(cancel(refundIntent), 'svc-pay')).toEqual(admitted);
  });




  it('cancels fresh svc-trade operations with trade.capability_inactive when trade_crypto is inactive, while reduce-only stops stay open', async () => {
    await db.sql`
      INSERT INTO kyc_capabilities (user_id, capability, state, decided_by, reason_code)
      VALUES (${target.principal!.userId}, 'trade_crypto', 'inactive', 'reviewer', 'compliance_hold')`;
    expect(await decisions.decide(grant(intent()), 'svc-trade')).toMatchObject({
      status: 'cancelled',
      code: 'trade.capability_inactive',
    });
    const reduceOnly: IdentityOperationIntent = {
      ...intent('order.place'),
      authority: { kind: 'standing_instruction', instructionId: randomUUID(), ownerService: 'svc-trade' },
    };
    expect(await decisions.decide(grant(reduceOnly), 'svc-trade')).toMatchObject({ status: 'granted' });
  });
});
