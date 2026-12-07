/**
 * Hybrid device signatures against Postgres. A trusted device adds an ML-DSA-65 + P-256 signing key; from then
 * on each of the four sensitive actions (a withdrawal or payout address, a new agent key, a new device's sign-in, account
 * recovery) is approved only when its step-up carries that device's signature and both halves verify. A missing or
 * tampered half refuses; a device with no key confirms as it did before.
 */
import { createPrivateKey, generateKeyPairSync, randomBytes, sign as nodeSign, type KeyObject } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { verifyAccessToken } from '@intafaced/auth';
import type { Context, SamePersonActionType } from '@intafaced/contracts';
import { doorForScope } from '@intafaced/contracts/customer-step-up';
import {
  DEVICE_KEY_STEP_UP_PURPOSE,
  DEVICE_KEY_STEP_UP_SCOPE,
  DEVICE_SIGNED_ACTIONS,
  WITHDRAW_TOKEN_APPROVAL,
  HYBRID_ALG,
  deviceApprovalMessage,
  deviceKeyProofMessage,
  hybridKeyFingerprint,
  hybridSignedText,
  type HybridPublicKey,
  type HybridSignature,
} from '@intafaced/contracts/device-signature';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { createActionApprovalRouter } from '../action-approval-router.js';
import { ActionApprovalService } from './action-approval-service.js';
import { SqlActionApprovalStore } from './action-approval-store.js';
import { AuthService } from './auth-service.js';
import { CustomerStepUpService } from './customer-step-up.js';
import { SqlCustomerStepUpStore } from './customer-step-up-store.js';
import { DeviceKeys } from './device-keys.js';
import { hybridFingerprintOf, verifyHybrid } from './hybrid-signature.js';
import { SecurityStepUp, type SecurityStepUpPrincipal } from './security-step-up.js';
import { totp } from './totp.js';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { RankService } from '../rank/rank-service.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const PASSWORD_SESSION = { mfa: false, privileged: false } as const;
const tokenConfig = {
  secret: 'an-identity-device-signature-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};
const webauthnConfig = { rpID: 'localhost', rpName: 'INTAFACED', origin: 'http://localhost:3000' };

const b64 = (bytes: Uint8Array | Buffer) => Buffer.from(bytes).toString('base64url');

/** A hybrid pair made the way a browser makes one, with its signer. */
function hybridPair() {
  const seed = randomBytes(32);
  const mldsa = ml_dsa65.keygen(new Uint8Array(seed));
  const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = ec.publicKey.export({ format: 'jwk' });
  const publicKey: HybridPublicKey = {
    alg: HYBRID_ALG,
    mldsa: b64(mldsa.publicKey),
    p256: { kty: 'EC', crv: 'P-256', x: String(jwk.x), y: String(jwk.y) },
  };
  const sign = (message: string): HybridSignature => {
    const text = Buffer.from(hybridSignedText(HYBRID_ALG, message), 'utf8');
    return {
      alg: HYBRID_ALG,
      mldsa: b64(ml_dsa65.sign(new Uint8Array(text), mldsa.secretKey)),
      p256: b64(nodeSign('sha256', text, { key: ec.privateKey as KeyObject, dsaEncoding: 'ieee-p1363' })),
    };
  };
  return { publicKey, sign };
}

/** The same signature with one half's first byte flipped. */
function flip(signature: HybridSignature, half: 'mldsa' | 'p256'): HybridSignature {
  const bytes = Buffer.from(signature[half], 'base64url');
  bytes[0] = bytes[0]! ^ 0x01;
  return { ...signature, [half]: b64(bytes) };
}

/** Valid step-up fields for each scope a device signs. */
const FIELDS: Record<keyof typeof DEVICE_SIGNED_ACTIONS, Record<string, string>> = {
  'bank.step_up.ramps.setWithdrawDestination': { kind: 'crypto', ref: '0x1111111111111111111111111111111111111111' },
  'pay.step_up.payoutDestination.set': {
    merchantId: 'm-1',
    railId: 'rail-1',
    kind: 'crypto',
    ref: '0x2222222222222222222222222222222222222222',
  },
  'trade.step_up.venue.agentAccount': {
    accountId: '33333333-3333-4333-8333-333333333333',
    owner: '0x4444444444444444444444444444444444444444',
    asset: 'USDC',
    cap: '100',
    fund: '10',
  },
  'trade.step_up.venue.agentConnect': {
    keyId: '55555555-5555-4555-8555-555555555555',
    accountId: '33333333-3333-4333-8333-333333333333',
  },
  'identity.step_up.trusted_device_approve': { flowId: '66666666-6666-4666-8666-666666666666' },
  'identity.step_up.recovery_key_change': { change: 'add', target: 'a'.repeat(64), clientRequestId: 'r-1' },
};

function beginInput(scope: SamePersonActionType, fields: Record<string, string>) {
  const door = doorForScope(scope)!;
  return {
    scope,
    purpose: door.purpose,
    ...(door.amountField ? { amount: fields[door.amountField]! } : {}),
    ...(door.targetField ? { target: fields[door.targetField]! } : {}),
    fields,
  };
}

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((name) => name.endsWith('.sql') && !name.endsWith('.down.sql'))
  .sort()
  .map((name) => readFileSync(join(drizzleDir, name), 'utf8'));

describe('the hybrid verifier', () => {
  const pair = hybridPair();
  const good = pair.sign('hello');

  it('accepts only when both halves verify', () => {
    expect(verifyHybrid(pair.publicKey, 'hello', good)).toBe(true);
    expect(verifyHybrid(pair.publicKey, 'hello!', good)).toBe(false);
    expect(verifyHybrid(pair.publicKey, 'hello', flip(good, 'mldsa'))).toBe(false);
    expect(verifyHybrid(pair.publicKey, 'hello', flip(good, 'p256'))).toBe(false);
  });

  it('another spelling of one key is the same key, so it counts once', async () => {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const last = alphabet.indexOf(pair.publicKey.mldsa.at(-1)!);
    const respelled = { ...pair.publicKey, mldsa: pair.publicKey.mldsa.slice(0, -1) + alphabet[last ^ 1]! };
    expect(respelled.mldsa).not.toBe(pair.publicKey.mldsa);
    expect((await hybridFingerprintOf(respelled))?.fingerprint).toBe((await hybridFingerprintOf(pair.publicKey))?.fingerprint);
  });

  it('refuses a missing half, an unknown algorithm and a key of another pair', () => {
    expect(verifyHybrid(pair.publicKey, 'hello', { alg: good.alg, p256: good.p256 })).toBe(false);
    expect(verifyHybrid(pair.publicKey, 'hello', { alg: good.alg, mldsa: good.mldsa })).toBe(false);
    expect(verifyHybrid(pair.publicKey, 'hello', { ...good, alg: 'p256.v1' })).toBe(false);
    expect(verifyHybrid({ ...pair.publicKey, alg: 'mldsa44+p256.v1' }, 'hello', good)).toBe(false);
    expect(verifyHybrid(hybridPair().publicKey, 'hello', good)).toBe(false);
    // Each half alone, re-labelled, is not a hybrid signature of another key that shares the other half.
    const other = hybridPair();
    expect(verifyHybrid({ ...other.publicKey, p256: pair.publicKey.p256 }, 'hello', good)).toBe(false);
    expect(verifyHybrid({ ...pair.publicKey, p256: other.publicKey.p256 }, 'hello', good)).toBe(false);
  });

  it('a P-256 half signed over the bare message, not the hybrid text, does not verify', () => {
    const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const jwk = ec.publicKey.export({ format: 'jwk' });
    const bare = b64(
      nodeSign('sha256', Buffer.from('hello'), {
        key: createPrivateKey(ec.privateKey.export({ format: 'pem', type: 'pkcs8' })),
        dsaEncoding: 'ieee-p1363',
      }),
    );
    const key = { ...pair.publicKey, p256: { kty: 'EC' as const, crv: 'P-256' as const, x: String(jwk.x), y: String(jwk.y) } };
    expect(verifyHybrid(key, 'hello', { ...good, p256: bare })).toBe(false);
  });
});

if (!(await postgresAvailable(URL))) {
  describe.skip('hybrid device signatures (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity_device_signature',
    url: URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const bus = new MemoryEventBus('svc-identity');
  const rank = new RankService(db.sql, bus);
  const auth = new AuthService(
    db.sql,
    bus,
    rank,
    tokenConfig,
    webauthnConfig,
    randomBytes(32).toString('base64'),
    undefined,
    undefined,
    25,
  );
  await rank.seedTiers();
  const store = new SqlCustomerStepUpStore(db.sql);
  const approvals = new ActionApprovalService(
    new SqlActionApprovalStore(db.sql),
    { ttlSeconds: 60 },
    () => new Date(),
    (row, at) => store.auditConsumed({ ...row, at }),
  );
  const stepUps = new CustomerStepUpService(db.sql, store, auth);
  const guard = new SecurityStepUp({
    sql: db.sql,
    approvals,
    secondFactor: (userId) => auth.customerStepUpMaterial(userId, 'security_change'),
  });
  const deviceKeys = new DeviceKeys(db.sql, guard);

  let n = 0;
  const unique = () => `dsg${process.pid}${++n}`;
  /**
   * A code for each completion that spends one. Enrolment spends the step before now, so the current step and the next (both inside the
   * one-step window) are left for adding a key and then one signed step-up. A refusal for the device signature is decided before the
   * factor is checked, so it spends no code.
   */
  const steps = new Map<string, number>();
  const code = (secret: string) => {
    const at = steps.get(secret) ?? Math.floor(Date.now() / 30_000);
    steps.set(secret, at + 1);
    return totp(secret, { at: new Date(at * 30_000) });
  };

  beforeEach(async () => {
    await db.truncateAll();
    await rank.seedTiers();
  });

  afterAll(async () => {
    await db.drop();
  });

  async function newUser() {
    const handle = unique();
    const session = await auth.register({ handle, email: `${handle}@example.com`, password: 'correct horse battery staple', region: 'DE' });
    const started = await auth.startTotpEnrolment(session.userId, PASSWORD_SESSION);
    await auth.confirmTotpEnrolment(
      session.userId,
      PASSWORD_SESSION,
      started.secret,
      totp(started.secret, { at: new Date(Date.now() - 30_000) }),
    );
    const [row] = await db.sql<Array<{ trusted_device_id: string | null }>>`
      SELECT trusted_device_id FROM sessions WHERE id = ${session.sessionId}`;
    if (!row?.trusted_device_id) {
      const [device] = await db.sql<Array<{ id: string }>>`
        INSERT INTO trusted_devices (user_id, device_key_hash, label, first_seen_at, last_seen_at, trusted_by)
        VALUES (${session.userId}, ${randomBytes(32).toString('hex')}, 'Test browser', now(), now(), 'sign-up') RETURNING id`;
      await db.sql`UPDATE sessions SET trusted_device_id = ${device!.id} WHERE id = ${session.sessionId}`;
    }
    const principal: SecurityStepUpPrincipal = { userId: session.userId, sid: session.sessionId };
    const who = { userId: session.userId, sessionId: session.sessionId };
    return { session, secret: started.secret, principal, who };
  }
  type User = Awaited<ReturnType<typeof newUser>>;

  async function ctxOf(user: User): Promise<Context> {
    return {
      principal: await verifyAccessToken(user.session.accessToken, tokenConfig),
      service: null,
      region: 'DE',
      requestId: 'req-device-signature',
    };
  }

  /** Add a key to the user's device through the real step-up; answers the pair and its id. */
  async function addKey(user: User) {
    const pair = hybridPair();
    const fingerprint = await hybridKeyFingerprint(pair.publicKey);
    const clientRequestId = `device-key:${unique()}`;
    const proof = pair.sign(deviceKeyProofMessage({ fingerprint, clientRequestId }));
    const begun = await stepUps.begin(user.who, {
      scope: DEVICE_KEY_STEP_UP_SCOPE,
      purpose: DEVICE_KEY_STEP_UP_PURPOSE,
      target: fingerprint,
      fields: { fingerprint, clientRequestId },
    });
    expect(begun.device).toEqual({ required: false });
    const done = await stepUps.complete(user.who, { challengeId: begun.challengeId, totpCode: code(user.secret) });
    const view = await deviceKeys.add(user.principal, {
      publicKey: pair.publicKey,
      proof,
      clientRequestId,
      stepUpApprovalId: done.stepUpApprovalId,
    });
    expect(view.key?.fingerprint).toBe(fingerprint);
    expect(view.key?.alg).toBe(HYBRID_ALG);
    return { ...pair, keyId: view.key!.id, fingerprint };
  }

  describe('adding a device key', () => {
    it('refuses a key whose proof has a tampered or missing half before any step-up is asked', async () => {
      const user = await newUser();
      const pair = hybridPair();
      const fingerprint = await hybridKeyFingerprint(pair.publicKey);
      const proof = pair.sign(deviceKeyProofMessage({ fingerprint, clientRequestId: 'r' }));
      for (const bad of [
        flip(proof, 'mldsa'),
        flip(proof, 'p256'),
        { alg: proof.alg, p256: proof.p256 },
        { alg: proof.alg, mldsa: proof.mldsa },
      ]) {
        await expect(deviceKeys.add(user.principal, { publicKey: pair.publicKey, proof: bad, clientRequestId: 'r' })).rejects.toMatchObject(
          {
            code: 'identity.device_key_invalid',
          },
        );
      }
      // A good proof without a step-up asks for one; nothing is stored until it is spent.
      await expect(deviceKeys.add(user.principal, { publicKey: pair.publicKey, proof, clientRequestId: 'r' })).rejects.toMatchObject({
        code: 'identity.step_up_required',
      });
      expect((await deviceKeys.view(user.principal)).key).toBeNull();
    });

    it('adds one key per device: the same key again answers unchanged, another is refused', async () => {
      const user = await newUser();
      const key = await addKey(user);
      const view = await deviceKeys.view(user.principal);
      expect(view).toMatchObject({ trustedDevice: true, key: { id: key.keyId, fingerprint: key.fingerprint, alg: HYBRID_ALG } });
      const [stored] = await db.sql<Array<{ public_key: HybridPublicKey; alg: string }>>`
        SELECT public_key, alg FROM device_signing_keys WHERE id = ${key.keyId}`;
      expect(stored).toEqual({ public_key: key.publicKey, alg: HYBRID_ALG });
      const again = key.sign(deviceKeyProofMessage({ fingerprint: key.fingerprint, clientRequestId: 'again' }));
      await expect(deviceKeys.add(user.principal, { publicKey: key.publicKey, proof: again, clientRequestId: 'again' })).resolves.toEqual(
        view,
      );
      const other = hybridPair();
      const otherPrint = await hybridKeyFingerprint(other.publicKey);
      const otherProof = other.sign(deviceKeyProofMessage({ fingerprint: otherPrint, clientRequestId: 'o' }));
      await expect(
        deviceKeys.add(user.principal, { publicKey: other.publicKey, proof: otherProof, clientRequestId: 'o' }),
      ).rejects.toMatchObject({
        code: 'identity.device_key_exists',
      });
    });

    it('an API key or a sub-account cannot add one', async () => {
      const user = await newUser();
      await expect(deviceKeys.view({ ...user.principal, kid: 'k1' })).rejects.toMatchObject({ code: 'identity.delegated_refused' });
      await expect(
        deviceKeys.add({ ...user.principal, sub_account: 's1' }, { publicKey: {}, proof: {}, clientRequestId: 'r' }),
      ).rejects.toMatchObject({ code: 'identity.delegated_refused' });
    });
  });

  const ACTIONS = Object.entries(DEVICE_SIGNED_ACTIONS) as Array<[keyof typeof DEVICE_SIGNED_ACTIONS, string]>;
  it('covers the four actions: address, agent key, new device and recovery', () => {
    expect(new Set(ACTIONS.map(([, action]) => action))).toEqual(new Set(['address', 'agent-key', 'new-device', 'recovery']));
  });

  describe.each(ACTIONS)('%s (%s)', (scope) => {
    const fields = FIELDS[scope];

    it('a device without a key confirms as before', async () => {
      const user = await newUser();
      const begun = await stepUps.begin(user.who, beginInput(scope, fields));
      expect(begun.device).toEqual({ required: false });
      await expect(stepUps.complete(user.who, { challengeId: begun.challengeId, totpCode: code(user.secret) })).resolves.toMatchObject({
        scope,
      });
    });

    it('with a key: refused when the signature is missing or either half is tampered or missing; approved when both verify', async () => {
      const user = await newUser();
      const key = await addKey(user);
      const begun = await stepUps.begin(user.who, beginInput(scope, fields));
      expect(begun.device).toEqual({ required: true, keyId: key.keyId, alg: HYBRID_ALG });
      const message = deviceApprovalMessage({ keyId: key.keyId, challengeId: begun.challengeId, scope, payloadHash: begun.payloadHash });
      const good = key.sign(message);
      const totpCode = code(user.secret);
      const complete = (deviceApproval?: unknown) =>
        stepUps.complete(user.who, {
          challengeId: begun.challengeId,
          totpCode,
          ...(deviceApproval === undefined ? {} : { deviceApproval: deviceApproval as never }),
        });

      await expect(complete()).rejects.toMatchObject({ code: 'step_up.device_signature_required' });
      for (const bad of [
        flip(good, 'mldsa'),
        flip(good, 'p256'),
        { alg: good.alg, p256: good.p256 },
        { alg: good.alg, mldsa: good.mldsa },
        { ...good, mldsa: '' },
        { ...good, p256: '' },
      ]) {
        await expect(complete({ keyId: key.keyId, signature: bad })).rejects.toMatchObject({ code: 'step_up.device_signature_invalid' });
      }
      // Another key's signature, or this key's over another step-up, is not this step-up's.
      await expect(complete({ keyId: key.keyId, signature: hybridPair().sign(message) })).rejects.toMatchObject({
        code: 'step_up.device_signature_invalid',
      });
      const elsewhere = deviceApprovalMessage({
        keyId: key.keyId,
        challengeId: crypto.randomUUID(),
        scope,
        payloadHash: begun.payloadHash,
      });
      await expect(complete({ keyId: key.keyId, signature: key.sign(elsewhere) })).rejects.toMatchObject({
        code: 'step_up.device_signature_invalid',
      });
      await expect(complete({ keyId: crypto.randomUUID(), signature: good })).rejects.toMatchObject({
        code: 'step_up.device_signature_invalid',
      });
      // Nothing was minted by any refusal.
      const [pending] = await db.sql<
        Array<{ status: string }>
      >`SELECT status FROM customer_step_ups WHERE challenge_id = ${begun.challengeId}`;
      expect(pending?.status).toBe('pending');

      const done = await complete({ keyId: key.keyId, signature: good });
      expect(done.scope).toBe(scope);
      const [row] = await db.sql<Array<{ status: string; device_key_id: string; device_signature_alg: string; device_signature: unknown }>>`
        SELECT status, device_key_id, device_signature_alg, device_signature FROM customer_step_ups WHERE challenge_id = ${begun.challengeId}`;
      expect(row).toEqual({ status: 'minted', device_key_id: key.keyId, device_signature_alg: HYBRID_ALG, device_signature: good });
    });
  });

  it('the withdrawal token, which changes a withdrawal address, needs both halves over an unused challenge', async () => {
    const user = await newUser();
    expect(await deviceKeys.challenge(user.principal)).toEqual({ required: false });
    const key = await addKey(user);
    const totpCode = code(user.secret);
    const stepUp = (deviceApproval?: unknown) =>
      auth.stepUp({ ...user.who, totpCode, ...(deviceApproval ? { deviceApproval: deviceApproval as never } : {}) });
    const asked = async () => {
      const challenge = await deviceKeys.challenge(user.principal);
      if (!challenge.required) throw new Error('a device with a key is asked to sign');
      const { keyId, challengeId } = challenge;
      const good = key.sign(deviceApprovalMessage({ keyId, challengeId, ...WITHDRAW_TOKEN_APPROVAL }));
      return { keyId, challengeId, good };
    };
    await expect(stepUp()).rejects.toMatchObject({ code: 'auth.device_signature_required' });
    for (const spoil of [
      (s: HybridSignature) => flip(s, 'mldsa'),
      (s: HybridSignature) => flip(s, 'p256'),
      (s: HybridSignature) => ({ ...s, mldsa: '' }),
      (s: HybridSignature) => ({ ...s, p256: '' }),
    ]) {
      const { good, ...rest } = await asked();
      await expect(stepUp({ ...rest, signature: spoil(good) })).rejects.toMatchObject({ code: 'auth.device_signature_invalid' });
    }
    const { good, ...rest } = await asked();
    const token = await stepUp({ ...rest, signature: good });
    expect(token.scopes).toContain('trade:withdraw');
    await expect(stepUp({ ...rest, signature: good })).rejects.toMatchObject({ code: 'auth.device_signature_invalid' });
  });

  // A key id is a uuid, and both paths judge it through one helper, so an upper-case spelling approves on each.
  // Each outcome is read as a value, what was approved or the refusal's code, so a refusal fails the test's own expect.
  it('the withdrawal token takes an upper-case spelling of the key id', async () => {
    const user = await newUser();
    const key = await addKey(user);
    const challenge = await deviceKeys.challenge(user.principal);
    if (!challenge.required) throw new Error('a device with a key is asked to sign');
    const signature = key.sign(deviceApprovalMessage({ keyId: key.keyId, challengeId: challenge.challengeId, ...WITHDRAW_TOKEN_APPROVAL }));
    const outcome = await auth
      .stepUp({
        ...user.who,
        totpCode: code(user.secret),
        deviceApproval: { keyId: key.keyId.toUpperCase(), challengeId: challenge.challengeId, signature } as never,
      })
      .then(
        (token) => token.scopes,
        (refused: { code?: string }) => [refused.code],
      );
    expect(outcome).toContain('trade:withdraw');
  });

  it('a device-signed step-up takes an upper-case spelling of the key id', async () => {
    const user = await newUser();
    const key = await addKey(user);
    const [scope] = Object.keys(DEVICE_SIGNED_ACTIONS) as Array<keyof typeof DEVICE_SIGNED_ACTIONS>;
    const begun = await stepUps.begin(user.who, beginInput(scope!, FIELDS[scope!]));
    const message = deviceApprovalMessage({
      keyId: key.keyId,
      challengeId: begun.challengeId,
      scope: scope!,
      payloadHash: begun.payloadHash,
    });
    const outcome = await stepUps
      .complete(user.who, {
        challengeId: begun.challengeId,
        totpCode: code(user.secret),
        deviceApproval: { keyId: key.keyId.toUpperCase(), signature: key.sign(message) } as never,
      })
      .then(
        (done) => done.scope,
        (refused: { code?: string }) => refused.code,
      );
    expect(outcome).toBe(scope);
  });

  it('actionApproval.createSamePerson approves on a keyed device only with its signature over this action and payload (#13842)', async () => {
    const user = await newUser();
    const key = await addKey(user);
    const { actionApproval } = createActionApprovalRouter(approvals, {
      privilegedUserIds: [],
      verifyFactor: async (input) => void (await auth.stepUp(input)),
    }).createCaller(await ctxOf(user));
    const actionType = 'pay.step_up.payoutDestination.set';
    const payloadHash = `sha256:${'a'.repeat(64)}`;
    const signed = async (binding: { scope: string; payloadHash: string }) => {
      const challenge = await deviceKeys.challenge(user.principal);
      if (!challenge.required) throw new Error('a device with a key is asked to sign');
      const { keyId, challengeId } = challenge;
      return { keyId, challengeId, signature: key.sign(deviceApprovalMessage({ keyId, challengeId, ...binding })) };
    };
    // A device refusal is decided before the factor, so the refused calls carry a code that is never checked.
    const UNSPENT = '000000';
    const approved = async () => db.sql`SELECT 1 FROM action_approvals WHERE action_type = ${actionType} AND payload_hash = ${payloadHash}`;

    // Unsigned on a keyed device: refused before the code is spent, nothing approved.
    await expect(actionApproval.createSamePerson({ actionType, payloadHash, totpCode: UNSPENT })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(await approved()).toHaveLength(0);

    // Signed for another payload, or for the withdrawal token: refused.
    for (const binding of [{ scope: actionType, payloadHash: `sha256:${'b'.repeat(64)}` }, WITHDRAW_TOKEN_APPROVAL]) {
      const deviceApproval = await signed(binding);
      await expect(actionApproval.createSamePerson({ actionType, payloadHash, totpCode: UNSPENT, deviceApproval })).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
    }
    // Either half spoiled: refused.
    for (const half of ['mldsa', 'p256'] as const) {
      const { signature, ...rest } = await signed({ scope: actionType, payloadHash });
      await expect(
        actionApproval.createSamePerson({
          actionType,
          payloadHash,
          totpCode: UNSPENT,
          deviceApproval: { ...rest, signature: flip(signature, half) },
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    }
    expect(await approved()).toHaveLength(0);

    // Both halves over this action and payload: approved, once.
    const deviceApproval = await signed({ scope: actionType, payloadHash });
    const approval = await actionApproval.createSamePerson({ actionType, payloadHash, totpCode: code(user.secret), deviceApproval });
    expect(approval).toMatchObject({ actionType, payloadHash, status: 'APPROVED' });
    expect(await approved()).toHaveLength(1);
    // The same challenge never approves twice.
    await expect(actionApproval.createSamePerson({ actionType, payloadHash, totpCode: UNSPENT, deviceApproval })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('a removed device holds no key, so its key no longer signs and is no longer asked for', async () => {
    const user = await newUser();
    const key = await addKey(user);
    const [session] = await db.sql<
      Array<{ trusted_device_id: string }>
    >`SELECT trusted_device_id FROM sessions WHERE id = ${user.session.sessionId}`;
    await db.sql`UPDATE trusted_devices SET removed_at = now() WHERE id = ${session!.trusted_device_id}`;
    expect(await deviceKeys.view(user.principal)).toEqual({ key: null, trustedDevice: false });
    const scope = 'identity.step_up.recovery_key_change' as const;
    const begun = await stepUps.begin(user.who, beginInput(scope, FIELDS[scope]));
    expect(begun.device).toEqual({ required: false });
    void key;
  });
}
