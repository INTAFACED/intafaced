import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AuthError, verifyAccessToken, type Principal, type TokenConfig } from '@intafaced/auth';
import { mergeRouters, type Context } from '@intafaced/contracts';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { postgresAvailable, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { partial } from '@intafaced/service-kit/testing';
import { createTestDatabase } from '../fixture-truncate.testkit.js';
import { AuthService } from '../auth/auth-service.js';
import { totp } from '../auth/totp.js';
import { stubActionApprovals } from '../auth/privileged-dual-control.js';
import { assertStaffSessionLive, createSqlTradeIdentityStore } from '../auth/trade-identity-auth.js';
import { RankService } from '../rank/rank-service.js';
import { FreezeService } from '../affiliates/freeze-service.js';
import { SqlAccrualStore } from '../affiliates/accrual-store.js';
import { ReferralService } from '../affiliates/referral-service.js';
import { createIdentityRouter } from '../router.js';
import { createActionApprovalRouter } from '../action-approval-router.js';
import type { ActionApprovalService } from '../auth/action-approval-service.js';
import { FounderControls, parseFounderPair } from './founder-controls.js';
import { createFounderControlsRouter } from './founder-controls-router.js';
import { createIdentityRequestContext } from './founder-context.js';

/** Loaded at runtime so the identity test project does not pull svc-edge into rootDir. */
const edgeAdminApiHref = new URL('../../../svc-edge/src/admin-api.ts', import.meta.url).href;
const edgeControlPlaneHref = new URL('../../../svc-edge/src/control-plane.ts', import.meta.url).href;
const edgeKillSwitchHref = new URL('../../../svc-edge/src/kill-switch.ts', import.meta.url).href;
const edgeLiveAuthorityHref = new URL('../../../svc-edge/src/live-authority.ts', import.meta.url).href;

interface EdgeModules {
  readonly KillSwitchState: new () => unknown;
  readonly createAdminApi: (
    state: unknown,
    deps: {
      tokens: TokenConfig;
      ledger: null;
      sessionLive: (principal: Principal) => Promise<void>;
    },
  ) => unknown;
  readonly registerAdminRoutes: (app: FastifyInstance, admin: unknown) => void;
  readonly readEdgeAuthority: (
    principal: Principal,
    options: {
      identityUrl: string;
      identityOwnershipSecret: string;
      timeoutMs?: number;
      positiveCacheMs?: number;
    },
  ) => Promise<{ readonly status: 'eligible' | 'refused' | 'unavailable'; readonly code?: string }>;
  readonly resetEdgeAuthorityState: () => void;
}

async function loadEdgeModules(): Promise<EdgeModules> {
  const [adminApi, controlPlane, killSwitch, liveAuthority] = await Promise.all([
    import(edgeAdminApiHref),
    import(edgeControlPlaneHref),
    import(edgeKillSwitchHref),
    import(edgeLiveAuthorityHref),
  ]);
  return {
    KillSwitchState: killSwitch.KillSwitchState,
    createAdminApi: adminApi.createAdminApi,
    registerAdminRoutes: controlPlane.registerAdminRoutes,
    readEdgeAuthority: liveAuthority.readEdgeAuthority,
    resetEdgeAuthorityState: liveAuthority.resetEdgeAuthorityState,
  };
}

const PASSWORD = 'correct horse battery staple';
const NO_FACTOR = { mfa: false, privileged: false } as const;
const EDGE_PRINCIPAL_SECRET = 'an-entitlement-revoke-edge-principal-secret-long';
const EDGE_AUTHORITY_SECRET = 'an-entitlement-revoke-edge-authority-secret-long';
const INTERNAL_SECRET = 'an-entitlement-revoke-internal-service-secret-ok';

const tokenConfig = {
  secret: 'an-entitlement-revoke-jwt-access-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};
const webauthnConfig = { rpID: 'localhost', rpName: 'INTAFACED', origin: 'http://localhost:3000' };

const url = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const migrationDirectory = join(dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const migrations = readdirSync(migrationDirectory)
  .filter((file) => file.endsWith('.sql') && !file.endsWith('.down.sql'))
  .sort()
  .map((file) => readFileSync(join(migrationDirectory, file), 'utf8'));

const available = await postgresAvailable(url);

if (!available) {
  describe.skip('operator entitlement revoke ends admin token access (Postgres unavailable)', () => {
    it('requires isolated Postgres evidence', () => undefined);
  });
} else {
  const db: TestDatabase = await createTestDatabase({ service: 'identity', url, migrations });
  const bus = new MemoryEventBus('svc-identity');
  const rank = new RankService(db.sql, bus);
  const keyMaterial = randomBytes(32).toString('base64');

  let edgeMods: EdgeModules;
  let controls: FounderControls;
  let auth: AuthService;
  let identityServer: FastifyInstance;
  let identityUrl: string;
  let edgeApp: FastifyInstance;
  let counter = 0;

  let firstId: string;
  let secondId: string;
  let secondHandle: string;
  let secondRecoveryCodes: string[];
  let firstCtx: Context;
  let secondAccessToken: string;
  let secondRefreshToken: string;
  let secondPrincipal: Principal;

  const enrolTotp = async (userId: string): Promise<{ secret: string; recoveryCodes: string[] }> => {
    const { secret, recoveryCodes } = await auth.startTotpEnrolment(userId, NO_FACTOR);
    await auth.confirmTotpEnrolment(userId, NO_FACTOR, secret, totp(secret));
    return { secret, recoveryCodes };
  };

  const registerFounder = async () => {
    const handle = `op${process.pid}x${++counter}`;
    const reg = await auth.register({ handle, email: `${handle}@example.com`, password: PASSWORD });
    const enrolled = await enrolTotp(reg.userId);
    return { userId: reg.userId, handle, secret: enrolled.secret, recoveryCodes: enrolled.recoveryCodes };
  };

  const loginWithCode = (handle: string, code: string) => auth.login({ identifier: handle, password: PASSWORD, totpCode: code });

  const makeCallerContext = (principal: Principal): Context => ({
    principal,
    service: null,
    region: 'DE',
    requestId: randomUUID(),
  });

  const makeIdentityCaller = () => {
    const approvals = stubActionApprovals(firstId);
    const liveStaff = (sessionId: string, userId: string) => assertStaffSessionLive(createSqlTradeIdentityStore(db.sql), sessionId, userId);
    const merged = mergeRouters(
      createIdentityRouter(auth, rank, {
        freeze: new FreezeService(db.sql),
        accruals: new SqlAccrualStore(db.sql),
        referral: new ReferralService(db.sql),
        programmeDepth: 3,
        accrualTierLaw: {
          published: true,
          tiers: [{ hop: 1, rate: '0.10' }],
        },
        actionApprovals: approvals,
        founderControls: controls,
        assertStaffSessionLive: liveStaff,
      }),
      createActionApprovalRouter(partial<ActionApprovalService>(approvals), {
        privilegedUserIds: [firstId, secondId],
        verifyFactor: async () => undefined,
        assertStaffSessionLive: liveStaff,
      }),
    );
    return (principal: Principal) => merged.createCaller(makeCallerContext(principal));
  };

  let prevAppEnv: string | undefined;

  beforeAll(async () => {
    prevAppEnv = process.env.APP_ENV;
    process.env.APP_ENV = 'test';
    edgeMods = await loadEdgeModules();
  });

  beforeEach(async () => {
    edgeMods.resetEdgeAuthorityState();
    if (edgeApp) await edgeApp.close();
    if (identityServer) await identityServer.close();

    bus.reset();
    await db.truncateAll();
    await rank.seedTiers();

    auth = new AuthService(db.sql, bus, rank, tokenConfig, webauthnConfig, keyMaterial, undefined, undefined, 25);
    const op1 = await registerFounder();
    const op2 = await registerFounder();
    firstId = op1.userId;
    secondId = op2.userId;
    secondHandle = op2.handle;
    secondRecoveryCodes = [...op2.recoveryCodes];

    controls = new FounderControls(db.sql, parseFounderPair(firstId, secondId));
    expect(await controls.bootstrap()).toBe(true);

    auth.useFounderDirectory({ isFounder: (userId, query) => controls.isLiveFounder(userId, query) });
    auth.useFounderSessionScopes({
      scopes: ['admin:read', 'admin:write', 'admin:compliance'],
      configValue: 'admin:read,admin:write,admin:compliance',
    });

    const firstLogin = await loginWithCode(op1.handle, op1.recoveryCodes[0]!);
    firstCtx = makeCallerContext(await verifyAccessToken(firstLogin.accessToken, tokenConfig));

    const secondLogin = await loginWithCode(secondHandle, secondRecoveryCodes.shift()!);
    secondAccessToken = secondLogin.accessToken;
    secondRefreshToken = secondLogin.refreshToken;
    secondPrincipal = await verifyAccessToken(secondAccessToken, tokenConfig);
    expect(secondPrincipal.scopes).toContain('admin:write');
    expect(secondPrincipal.scopes).toContain('admin:read');

    // Mount real svc-identity accountControls HTTP door using createIdentityRequestContext (exact index.ts wiring).
    const identityCtx = createIdentityRequestContext({
      secret: EDGE_PRINCIPAL_SECRET,
      serviceName: 'svc-identity',
      internalSecret: INTERNAL_SECRET,
      edgeAuthoritySecret: EDGE_AUTHORITY_SECRET,
      bodyBindMode: 'require',
    });
    identityServer = Fastify();
    retainRawBody(identityServer);
    await identityServer.register(fastifyTRPCPlugin, {
      prefix: '/trpc',
      trpcOptions: {
        router: createFounderControlsRouter(controls),
        createContext: ({ req }: { req: FastifyRequest }) => identityCtx(req),
      },
    });
    identityUrl = await identityServer.listen({ host: '127.0.0.1', port: 0 });

    // Mount real svc-edge admin routes with sessionLive calling identity's currentAuthority (exact svc-edge/src/index.ts wiring).
    const sessionLive = async (principal: Principal) => {
      if (
        principal.kid ||
        principal.sub_account ||
        (
          await edgeMods.readEdgeAuthority(principal, {
            identityUrl,
            identityOwnershipSecret: EDGE_AUTHORITY_SECRET,
            timeoutMs: 3000,
            positiveCacheMs: 0,
          })
        ).status !== 'eligible'
      ) {
        throw new AuthError('Operator session is not live', 'token.invalid');
      }
    };
    const admin = edgeMods.createAdminApi(new edgeMods.KillSwitchState(), {
      tokens: tokenConfig,
      ledger: null,
      sessionLive,
    });
    edgeApp = Fastify();
    edgeMods.registerAdminRoutes(edgeApp, admin);
    await edgeApp.ready();
  });

  afterAll(async () => {
    if (prevAppEnv === undefined) delete process.env.APP_ENV;
    else process.env.APP_ENV = prevAppEnv;
    if (edgeApp) await edgeApp.close();
    if (identityServer) await identityServer.close();
    await db.drop();
  });

  it('refuses a revoked operator on edge admin doors and identity admin:write doors, then restores access after fresh sign-in (#12421)', async () => {
    const beneficiary = await auth.register({
      handle: `ben${process.pid}x${++counter}`,
      email: `ben${process.pid}x${counter}@example.com`,
      password: PASSWORD,
    });
    const beneficiaryId = beneficiary.userId;
    const callIdentity = makeIdentityCaller();

    // 1. Before revoke: operator's token opens edge admin doors and identity admin:write doors.
    const statusBefore = await edgeApp.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: `Bearer ${secondAccessToken}` },
    });
    expect(statusBefore.statusCode, statusBefore.body).toBe(200);

    await expect(
      callIdentity(secondPrincipal).affiliates.freeze({
        beneficiaryId,
        reason: 'pre-revoke check',
        approvalId: 'appr-pre-1',
        operationId: 'op-pre-1',
      }),
    ).resolves.toMatchObject({ beneficiaryId, frozenBy: secondId });

    await expect(
      callIdentity(secondPrincipal).affiliates.unfreeze({
        beneficiaryId,
        approvalId: 'appr-pre-2',
        operationId: 'op-pre-2',
      }),
    ).resolves.toMatchObject({ beneficiaryId });

    // 2. Owner revokes the second operator's entitlement.
    const revoked = await controls.changeEntitlement(firstCtx, {
      requestId: randomUUID(),
      userId: secondId,
      action: 'revoke',
      expectedVersion: '1',
      reason: 'Operator access revoked',
    });
    expect(revoked).toMatchObject({ outcome: 'changed', entitlement: { status: 'revoked', version: '2' } });

    // 3. Edge admin doors refuse the revoked operator's existing token immediately.
    const statusAfterRevoke = await edgeApp.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: `Bearer ${secondAccessToken}` },
    });
    expect(statusAfterRevoke.statusCode).toBe(401);

    const queueAfterRevoke = await edgeApp.inject({
      method: 'GET',
      url: '/admin/compliance/queue',
      headers: { authorization: `Bearer ${secondAccessToken}` },
    });
    expect(queueAfterRevoke.statusCode).toBe(401);

    // currentAuthority denies the revoked operator's session.
    expect(
      await controls.currentAuthority({
        userId: secondId,
        credential: { kind: 'session', sessionId: secondPrincipal.sid },
      }),
    ).toMatchObject({ status: 'denied', code: 'auth.credential_revoked' });

    // Refreshing the revoked operator's session is refused too.
    await expect(auth.refresh(secondRefreshToken)).rejects.toMatchObject({ code: 'auth.session_invalid' });

    // 4. Identity's own admin:write doors refuse the revoked operator's existing principal too.
    await expect(
      callIdentity(secondPrincipal).affiliates.freeze({
        beneficiaryId,
        reason: 'post-revoke attempt',
        approvalId: 'appr-post-1',
        operationId: 'op-post-1',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    await expect(
      callIdentity(secondPrincipal).affiliates.unfreeze({
        beneficiaryId,
        approvalId: 'appr-post-2',
        operationId: 'op-post-2',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    await expect(
      callIdentity(secondPrincipal).affiliates.accrue({
        feeEventId: 'fee-post-revoke',
        userId: beneficiaryId,
        feeAmount: '10',
        asset: 'USDC',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    await expect(
      callIdentity(secondPrincipal).affiliates.payout({
        feeEventId: 'fee-post-revoke',
        dryRun: true,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    await expect(
      callIdentity(secondPrincipal).actionApproval.consumeForEdge({
        approvalId: 'appr-edge-1',
        operationId: 'op-edge-1',
        payloadHash: 'a'.repeat(64),
        targetService: 'svc-edge',
        targetId: 'kill:trade',
        expectedVersion: '1',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    // A fresh sign-in while still revoked mints no admin scopes and cannot pass edge admin doors.
    const whileRevokedLogin = await loginWithCode(secondHandle, secondRecoveryCodes.shift()!);
    const whileRevokedPrincipal = await verifyAccessToken(whileRevokedLogin.accessToken, tokenConfig);
    expect(whileRevokedPrincipal.scopes).not.toContain('admin:write');
    expect(whileRevokedPrincipal.scopes).not.toContain('admin:read');
    const statusWhileRevoked = await edgeApp.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: `Bearer ${whileRevokedLogin.accessToken}` },
    });
    expect(statusWhileRevoked.statusCode).toBe(403);

    // 5. Restoring the entitlement leaves the old token dead, and lets a newly signed-in operator through again.
    const restored = await controls.changeEntitlement(firstCtx, {
      requestId: randomUUID(),
      userId: secondId,
      action: 'restore',
      expectedVersion: '2',
      reason: 'Operator access restored',
    });
    expect(restored).toMatchObject({ outcome: 'changed', entitlement: { status: 'enabled', version: '3' } });

    // Old pre-revoke token stays refused (revoked sessions are never revived).
    const oldTokenAfterRestore = await edgeApp.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: `Bearer ${secondAccessToken}` },
    });
    expect(oldTokenAfterRestore.statusCode).toBe(401);

    // Fresh sign-in after restore gets admin scopes and passes both edge admin and identity admin:write doors.
    const restoredLogin = await loginWithCode(secondHandle, secondRecoveryCodes.shift()!);
    const restoredPrincipal = await verifyAccessToken(restoredLogin.accessToken, tokenConfig);
    expect(restoredPrincipal.scopes).toContain('admin:write');
    expect(restoredPrincipal.scopes).toContain('admin:read');

    const statusAfterRestore = await edgeApp.inject({
      method: 'GET',
      url: '/admin/status',
      headers: { authorization: `Bearer ${restoredLogin.accessToken}` },
    });
    expect(statusAfterRestore.statusCode).toBe(200);

    await expect(
      callIdentity(restoredPrincipal).affiliates.freeze({
        beneficiaryId,
        reason: 'post-restore check',
        approvalId: 'appr-restore-1',
        operationId: 'op-restore-1',
      }),
    ).resolves.toMatchObject({ beneficiaryId, frozenBy: secondId });
  });
}
