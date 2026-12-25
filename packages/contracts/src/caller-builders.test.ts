import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { SESSION_SCOPES, type Principal, type Scope } from '@intafaced/auth';
import { mountRecord } from './procedure-mount.js';
import { defineProcedure } from './procedure.js';
import {
  anyScopeProcedure,
  operatorProcedure,
  personProcedure,
  protectedProcedure,
  publicJurisdictionProcedure,
  publicProcedure,
  router,
  scopedOrServiceProcedure,
  scopedProcedure,
  serviceProcedure,
  signedInProcedure,
  type Context,
  type OperatorAuthority,
} from './trpc.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');

const USER = '11111111-1111-4111-8111-111111111111';

function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    sub: USER,
    userId: USER,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: [...SESSION_SCOPES],
    tier: 'full',
    mfa: true,
    expiresAt: new Date(TEST_NOW_MS + 60_000),
    ...overrides,
  } as Principal;
}

const OPERATOR_SCOPES: Scope[] = [...SESSION_SCOPES, 'admin:read', 'admin:write'];

function ctx(p: Principal | null, extra: Partial<Context> = {}): Context {
  return { principal: p, service: null, region: 'GB', requestId: 'r', ...extra };
}

const app = router({
  open: publicProcedure.query(() => 'ok'),
  bare: protectedProcedure.query(() => 'ok'),
  scoped: scopedProcedure('identity:read').query(() => 'ok'),
  scopedOrS2s: scopedOrServiceProcedure('identity:read').mutation(({ ctx }) => ctx.caller.kind),
  self: personProcedure().mutation(() => 'ok'),
  selfScoped: personProcedure('identity:write').mutation(() => 'ok'),
  desk: router({ read: operatorProcedure('admin:read').query(() => 'ok') }),
  s2s: serviceProcedure.mutation(() => 'ok'),
});

async function codeOf(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
    return 'ran';
  } catch (err) {
    return (err as { code?: string }).code ?? 'threw';
  }
}

async function refusalOf(run: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await run();
    return undefined;
  } catch (err) {
    return ((err as { cause?: { code?: string } }).cause ?? {}).code;
  }
}

describe('personProcedure: the signed-in person only', () => {
  it('refuses an API key, a sub-account token and a forwarding service, whatever scopes they carry', async () => {
    const callers = [
      ctx(principal({ kid: 'key-1' } as Partial<Principal>)),
      ctx(principal({ sub_account: '33333333-3333-4333-8333-333333333333' } as Partial<Principal>)),
      ctx(principal(), { service: 'svc-pay' }),
    ];
    for (const c of callers) {
      expect(await codeOf(() => app.createCaller(c).self())).toBe('FORBIDDEN');
      expect(await refusalOf(() => app.createCaller(c).self())).toBe('auth.person_session_required');
    }
  });

  it('refuses no principal as UNAUTHORIZED and a missing named scope as FORBIDDEN', async () => {
    expect(await codeOf(() => app.createCaller(ctx(null)).self())).toBe('UNAUTHORIZED');
    expect(await codeOf(() => app.createCaller(ctx(principal({ scopes: ['identity:read'] }))).selfScoped())).toBe('FORBIDDEN');
  });
});

describe('operatorProcedure: operators only', () => {
  const enabled: OperatorAuthority = async () => 'operator';

  it('refuses an ordinary session before the entitlement is read', async () => {
    const authority = vi.fn(enabled);
    const c = ctx(principal(), { operatorAuthority: authority });
    expect(await codeOf(() => app.createCaller(c).desk.read())).toBe('FORBIDDEN');
    expect(authority).not.toHaveBeenCalled();
  });

  it('refuses a key or a service carrying operator scopes', async () => {
    for (const c of [
      ctx(principal({ scopes: OPERATOR_SCOPES, kid: 'key-1' } as Partial<Principal>), { operatorAuthority: enabled }),
      ctx(principal({ scopes: OPERATOR_SCOPES }), { operatorAuthority: enabled, service: 'svc-pay' }),
    ]) {
      expect(await refusalOf(() => app.createCaller(c).desk.read())).toBe('auth.person_session_required');
    }
  });

  it('refuses when the entitlement is withdrawn, unreadable, or no authority is installed', async () => {
    const op = principal({ scopes: OPERATOR_SCOPES });
    expect(await refusalOf(() => app.createCaller(ctx(op, { operatorAuthority: async () => 'not_operator' })).desk.read())).toBe(
      'operator.forbidden',
    );
    const down = ctx(op, { operatorAuthority: async () => 'unavailable' });
    expect(await codeOf(() => app.createCaller(down).desk.read())).toBe('SERVICE_UNAVAILABLE');
    expect(await refusalOf(() => app.createCaller(down).desk.read())).toBe('operator.authority_unavailable');
    expect(await refusalOf(() => app.createCaller(ctx(op)).desk.read())).toBe('operator.authority_unconfigured');
  });
});

describe('scopedOrServiceProcedure: scoped principal or authenticated service', () => {
  it('refuses a signed-out caller as UNAUTHORIZED and a principal missing the scope as FORBIDDEN', async () => {
    expect(await codeOf(() => app.createCaller(ctx(null)).scopedOrS2s())).toBe('UNAUTHORIZED');
    expect(await codeOf(() => app.createCaller(ctx(principal({ scopes: [] }))).scopedOrS2s())).toBe('FORBIDDEN');
    expect(await refusalOf(() => app.createCaller(ctx(principal({ scopes: [] }))).scopedOrS2s())).toBe('scope.denied');
  });
});

describe('a door that names its module, while the sanctions list is blank', () => {
  afterEach(() => void vi.unstubAllEnvs());

  // Catches: a builder that stops asking the sanctions check, or lets a blank list through; every service's own tests
  // switch the strict setting off, and the settings package tests the rule without a door in front of it.
  it('refuses a signed-in person before the handler runs, whichever builder made it', async () => {
    for (const name of ['SCREENING_FAIL_CLOSED', 'SANCTIONS_REGIONS', 'SANCTIONS_LIST_SOURCE']) vi.stubEnv(`INTAFACED_${name}`, undefined);
    vi.stubEnv('INTAFACED_UNSIGNED_SANCTIONS_ROWS', 'off');
    const ran = vi.fn(() => 'ok');
    const doors = router({
      open: publicJurisdictionProcedure('support').query(ran),
      signedIn: signedInProcedure({ module: 'support' }).query(ran),
      scoped: scopedProcedure('identity:read', { module: 'support' }).query(ran),
      anyScoped: anyScopeProcedure(['identity:read'], { module: 'support' }).query(ran),
      scopedOrS2s: scopedOrServiceProcedure('identity:read', { module: 'support' }).query(ran),
      self: personProcedure(null, { module: 'support' }).query(ran),
    }).createCaller(ctx(principal()));

    for (const name of ['open', 'signedIn', 'scoped', 'anyScoped', 'scopedOrS2s', 'self'] as const) {
      expect(await refusalOf(() => doors[name]()), name).toBe('denied.screening_unconfigured');
    }
    expect(ran).not.toHaveBeenCalled();
  });
});

describe('mountRecord public output memoization', () => {
  // Catches: skipping output validation on private doors, caching non-frozen/invalid public outputs, or failing to strip extra keys from memoized frozen public snapshots; types and existing tests do not exercise frozen output memoization.
  it('memoizes validated frozen snapshots only on public doors and always re-validates private, unfrozen, or invalid outputs', async () => {
    let publicChecks = 0;
    const publicOutput = z.object({ price: z.string() }).refine((v) => {
      publicChecks += 1;
      return /^\d+$/.test(v.price);
    });
    const publicRecord = defineProcedure({
      name: 'test.public.snapshot',
      service: 'svc-trade',
      transport: 'trpc',
      kind: 'query',
      path: 'snapshot',
      access: { caller: 'public' },
      output: publicOutput,
    });

    let privateChecks = 0;
    const privateOutput = z.object({ price: z.string() }).refine((v) => {
      privateChecks += 1;
      return /^\d+$/.test(v.price);
    });
    const privateRecord = defineProcedure({
      name: 'test.private.snapshot',
      service: 'svc-trade',
      transport: 'trpc',
      kind: 'query',
      path: 'privateSnapshot',
      access: { caller: 'scope', scope: 'trade:read' },
      output: privateOutput,
    });

    const rawWithExtra = { price: '42', extra: 'strip-me' };
    const frozenFirst: { readonly price: string } = Object.freeze(rawWithExtra);
    const frozenSecond = Object.freeze({ price: '99' });
    const frozenInvalid = Object.freeze({ price: 'bad' });
    const unfrozen = { price: '100' };
    let nextPublic: { readonly price: string } = frozenFirst;

    const noRefusal = () => undefined;
    const doors = router({
      snapshot: mountRecord(publicRecord, () => nextPublic, noRefusal),
      privateSnapshot: mountRecord(privateRecord, () => frozenFirst, noRefusal),
    }).createCaller(ctx(principal()));

    const first = await doors.snapshot();
    const second = await doors.snapshot();
    expect(first).toEqual({ price: '42' });
    expect('extra' in first).toBe(false);
    expect(second).toBe(first);
    expect(publicChecks).toBe(1);

    nextPublic = frozenSecond;
    expect(await doors.snapshot()).toEqual({ price: '99' });
    expect(publicChecks).toBe(2);

    nextPublic = unfrozen;
    expect(await doors.snapshot()).toEqual({ price: '100' });
    expect(await doors.snapshot()).toEqual({ price: '100' });
    expect(publicChecks).toBe(4);

    nextPublic = frozenInvalid;
    expect(await codeOf(() => doors.snapshot())).toBe('INTERNAL_SERVER_ERROR');
    expect(await codeOf(() => doors.snapshot())).toBe('INTERNAL_SERVER_ERROR');
    expect(publicChecks).toBe(6);

    expect(await doors.privateSnapshot()).toEqual({ price: '42' });
    expect(await doors.privateSnapshot()).toEqual({ price: '42' });
    expect(privateChecks).toBe(2);
  });
});
