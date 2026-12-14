import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSION_SCOPES, issueAccessToken, verifyAccessToken, type Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { createBlueprintRouter } from './router.js';
import type { BlueprintService } from './blueprint-service.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

process.env.INTAFACED_UNSIGNED_SANCTIONS_ROWS = 'off';

const SECRET = 'a-blueprint-mount-test-edge-secret-long';
const USER = '11111111-1111-4111-8111-111111111111';
const VICTIM = '99999999-9999-4999-8999-999999999999';

const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-blueprint' });

beforeEach(() => {
  vi.stubEnv('APP_ENV', 'test');
  vi.stubEnv('INTAFACED_SCREENING_FAIL_CLOSED', 'off');
  vi.stubEnv('INTAFACED_SANCTIONS_REGIONS', undefined);
  vi.stubEnv('INTAFACED_SANCTIONS_LIST_SOURCE', undefined);
});

afterEach(() => vi.unstubAllEnvs());

function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    sub: USER,
    userId: USER,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['blueprint:read'],
    tier: 'none',
    mfa: false,
    expiresAt: new Date(TEST_NOW_MS + 60_000),
    ...overrides,
  } as Principal;
}

const anonymous = () => edgeContext({ headers: { 'x-intafaced-region': 'DE' }, id: 'req-anon' });

function signed(p: Principal = principal()) {
  const raw = encodePrincipal(p);
  return edgeContext({
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
      'x-intafaced-region': 'DE',
    },
    id: 'req-signed',
  });
}

function forged(p: Principal = principal()) {
  return edgeContext({
    headers: { 'x-intafaced-principal': encodePrincipal(p), 'x-intafaced-region': 'DE' },
    id: 'req-forged',
  });
}

function stubBlueprint(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    get: async () => null,
    ...overrides,
  } as unknown as BlueprintService;
}

describe('svc-blueprint mount — authorisation', () => {
  it('refuses a signed caller before reading with blank sanctions and the default strict screening posture', async () => {
    vi.stubEnv('INTAFACED_SCREENING_FAIL_CLOSED', undefined);
    const get = vi.fn(async () => null);

    await expect(createBlueprintRouter(stubBlueprint({ get })).createCaller(signed()).me()).rejects.toMatchObject({
      code: 'FORBIDDEN',
      cause: { code: 'denied.screening_unconfigured' },
    });
    expect(get).not.toHaveBeenCalled();
  });

  it('refuses an anonymous caller on a scoped procedure, and reads nothing', async () => {
    let read = false;
    const blueprint = stubBlueprint({
      get: async () => {
        read = true;
        return null;
      },
    });

    await expect(createBlueprintRouter(blueprint).createCaller(anonymous()).me()).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    expect(read).toBe(false);
  });

  it('refuses a self-asserted principal naming another user, and reads nothing', async () => {
    let readFor: string | null = null;
    const blueprint = stubBlueprint({
      get: async ({ userId }: { userId: string }) => {
        readFor = userId;
        return null;
      },
    });

    const ctx = forged(principal({ sub: VICTIM, userId: VICTIM, scopes: ['blueprint:read', 'blueprint:write'] }));
    expect(ctx.principal).toBeNull();

    await expect(createBlueprintRouter(blueprint).createCaller(ctx).me()).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    expect(readFor).toBeNull();
  });

  it('refuses an anonymous caller on cardOf, and reads nothing', async () => {
    let called = false;
    const blueprint = stubBlueprint({
      cardFor: async () => {
        called = true;
        return {
          size: 'portrait' as const,
          width: 1080,
          height: 1350,
          svg: '<svg/>',
          raster: { status: 'unavailable' as const, code: 'blueprint.card_renderer_unconfigured' as const, reason: 'x' },
          shareMode: 'svg' as const,
        };
      },
    });
    await expect(
      createBlueprintRouter(blueprint).createCaller(anonymous()).cardOf({ userId: VICTIM, size: 'portrait' }),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(called).toBe(false);
  });

  it('accepts a principal the edge signed, and reads that principal own Blueprint', async () => {
    let readFor: string | null = null;
    const blueprint = stubBlueprint({
      get: async ({ userId }: { userId: string }) => {
        readFor = userId;
        return null;
      },
    });

    await expect(createBlueprintRouter(blueprint).createCaller(signed()).me()).resolves.toBeNull();
    expect(readFor).toBe(USER);
  });
});

describe('svc-blueprint mount — a real session, on the real router', () => {
  const authConfig = {
    secret: 'a-blueprint-session-signing-secret-long',
    issuer: 'intafaced',
    audience: 'intafaced.api',
    accessTtlSeconds: 900,
  };

  async function loggedIn() {
    const { token } = await issueAccessToken(
      { userId: USER, sessionId: '22222222-2222-4222-8222-222222222222', scopes: SESSION_SCOPES, tier: 'none' },
      authConfig,
    );
    const verified = await verifyAccessToken(token, authConfig);
    const raw = encodePrincipal(verified);
    return edgeContext({
      headers: {
        'x-intafaced-principal': raw,
        'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
        'x-intafaced-region': 'DE',
      },
      id: 'req-real-session',
    });
  }

  it('mints blueprint scopes into a session at all', async () => {
    expect(SESSION_SCOPES).toContain('blueprint:read');
    expect(SESSION_SCOPES).toContain('blueprint:write');
  });

  it('reaches every procedure on this router — no scope is issued to nobody', async () => {
    const emptyExport = {
      exportedAt: new Date(TEST_NOW_MS).toISOString(),
      schemaVersion: 2 as const,
      blueprint: null,
      card: null,
      crew: null,
      membership: null,
      crewmates: [],
      matchRuns: [],
      mentorMatches: [],
      mentoringOthers: [],
      shares: [],
      cardsOpened: [],
    };
    let exports = 0;
    const caller = createBlueprintRouter(
      stubBlueprint({
        get: async () => null,
        card: async () => ({
          size: 'portrait',
          width: 1080,
          height: 1350,
          svg: '<svg/>',
          raster: { status: 'unavailable', code: 'blueprint.card_renderer_unconfigured', reason: 'no renderer' },
          shareMode: 'svg' as const,
        }),
        cardFor: async () => ({
          size: 'portrait',
          width: 1080,
          height: 1350,
          svg: '<svg/>',
          raster: { status: 'unavailable', code: 'blueprint.card_renderer_unconfigured', reason: 'no renderer' },
          shareMode: 'svg' as const,
        }),
        setVisibility: async () => ({
          id: '33333333-3333-4333-8333-333333333333',
          userId: USER,
          engineVersion: 'test',
          profile: {
            decisionStyle: 'analytical',
            riskTemperament: 'measured',
            energyRhythm: 'steady',
            learningMode: 'systematic',
            crewRole: 'anchor',
            curriculumPath: 'foundations',
            toneRegister: 'direct',
            guardrails: {
              maxLeverage: 1,
              dailyLossPromptPct: 5,
              confirmBeforeMarketOrder: true,
              copyTradingVisible: false,
            },
          },
          cardAssetUrl: null,
          visibility: 'public' as const,
          createdAt: new Date(TEST_NOW_MS).toISOString(),
        }),
        mentors: async () => [],
        export: async () => {
          exports += 1;
          return emptyExport;
        },
        erase: async () => ({
          userId: USER,
          erasedAt: new Date(TEST_NOW_MS).toISOString(),
          removed: { blueprints: 0, crewMemberships: 0, matchRuns: 0, mentorMatches: 0, emptiedCrews: 0, shares: 0, cardOpens: 0 },
        }),
        createShare: async () => ({
          id: '44444444-4444-4444-8444-444444444444',
          size: 'portrait' as const,
          createdAt: new Date(TEST_NOW_MS).toISOString(),
          revokedAt: null,
          state: 'active' as const,
          openCount: 0,
        }),
        listShares: async () => [],
        revokeShare: async () => ({
          id: '44444444-4444-4444-8444-444444444444',
          size: 'portrait' as const,
          createdAt: new Date(TEST_NOW_MS).toISOString(),
          revokedAt: new Date(TEST_NOW_MS).toISOString(),
          state: 'revoked' as const,
          openCount: 0,
        }),
        shareOpeners: async () => [],
      }),
    ).createCaller(await loggedIn());

    await expect(caller.me()).resolves.toBeNull();
    await expect(caller.card({ size: 'portrait' })).resolves.toMatchObject({ width: 1080 });
    await expect(caller.cardOf({ userId: VICTIM, size: 'portrait' })).resolves.toMatchObject({ width: 1080 });
    await expect(caller.setVisibility({ visibility: 'public' })).resolves.toMatchObject({ visibility: 'public' });
    await expect(caller.mentors()).resolves.toEqual([]);
    await expect(caller.export()).resolves.toBeDefined();
    await expect(caller.erase()).resolves.toMatchObject({ userId: USER });
    await expect(caller.shares.create({ size: 'portrait' })).resolves.toMatchObject({ state: 'active' });
    await expect(caller.shares.list()).resolves.toEqual([]);
    await expect(caller.shares.openers({ shareId: '44444444-4444-4444-8444-444444444444' })).resolves.toEqual([]);
    await expect(caller.shares.revoke({ shareId: '44444444-4444-4444-8444-444444444444' })).resolves.toMatchObject({
      state: 'revoked',
    });

    expect(exports).toBe(1);
  });

  it('acts on the token’s own userId, never on one the caller could choose', async () => {
    let readFor: string | null = null;
    const caller = createBlueprintRouter(
      stubBlueprint({
        get: async ({ userId }: { userId: string }) => {
          readFor = userId;
          return null;
        },
      }),
    ).createCaller(await loggedIn());

    await caller.me();
    expect(readFor).toBe(USER);
  });

  it('cardOf uses the signed principal as viewer, and the input only as subject', async () => {
    let seen: { viewerId: string; subjectUserId: string } | null = null;
    const caller = createBlueprintRouter(
      stubBlueprint({
        cardFor: async (input: { viewerId: string; subjectUserId: string }) => {
          seen = { viewerId: input.viewerId, subjectUserId: input.subjectUserId };
          return {
            size: 'portrait' as const,
            width: 1080,
            height: 1350,
            svg: '<svg/>',
            raster: { status: 'unavailable' as const, code: 'blueprint.card_renderer_unconfigured' as const, reason: 'no renderer' },
            shareMode: 'svg' as const,
          };
        },
      }),
    ).createCaller(await loggedIn());

    await caller.cardOf({ userId: VICTIM, size: 'portrait' });
    expect(seen).toEqual({ viewerId: USER, subjectUserId: VICTIM });
  });

  it('still refuses that same real token once the edge signature is stripped', async () => {
    const { token } = await issueAccessToken(
      { userId: USER, sessionId: '22222222-2222-4222-8222-222222222222', scopes: SESSION_SCOPES, tier: 'none' },
      authConfig,
    );
    const raw = encodePrincipal(await verifyAccessToken(token, authConfig));
    const unsigned = edgeContext({ headers: { 'x-intafaced-principal': raw, 'x-intafaced-region': 'DE' }, id: 'req-unsigned' });

    await expect(createBlueprintRouter(stubBlueprint()).createCaller(unsigned).card({ size: 'portrait' })).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
  });
});

describe('svc-blueprint mount — the public surface', () => {
  it('serves health to an anonymous caller', async () => {
    await expect(createBlueprintRouter(stubBlueprint()).createCaller(anonymous()).health()).resolves.toEqual({
      ok: true,
      service: 'svc-blueprint',
    });
  });
});
