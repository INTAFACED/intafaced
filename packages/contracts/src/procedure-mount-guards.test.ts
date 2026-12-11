import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from './index.js';
import { defineProcedure, NO_INPUT, type Access } from './procedure.js';
import { mountRecords, type ServiceParts } from './procedure-mount.js';
import {
  anyScopeProcedure,
  personProcedure,
  protectedProcedure,
  router,
  scopedProcedure,
  TRPCError,
  type GuardOptions,
  type ServiceCheck,
} from './trpc.js';

const SECRET = 'a-procedure-mount-guards-test-edge-secret-long';
const USER = '11111111-1111-4111-8111-111111111111';
const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-quant' });

interface Caller {
  readonly scopes: string[];
  readonly kid?: string;
  readonly sub_account?: string;
  readonly region?: string;
  readonly mfa?: boolean;
  readonly tier?: string;
}

async function contextOf(c: Caller) {
  const principal = {
    sub: USER,
    userId: USER,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: c.scopes,
    tier: c.tier ?? 'none',
    mfa: c.mfa ?? false,
    expiresAt: new Date(Date.now() + 60_000),
    ...(c.kid === undefined ? {} : { kid: c.kid }),
    ...(c.sub_account === undefined ? {} : { sub_account: c.sub_account }),
  } as Principal;
  const raw = encodePrincipal(principal);
  const region = c.region ?? 'DE';
  return edgeContext({
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, region),
      'x-intafaced-region': region,
    },
    id: 'signed',
  });
}

const output = z.object({ ok: z.literal(true) });

function both(
  access: Access & { caller: 'scope' | 'person' | 'anyScope' | 'signedIn' },
  hand: ReturnType<typeof scopedProcedure> | ReturnType<typeof personProcedure> | typeof protectedProcedure,
  parts: ServiceParts = () => undefined,
) {
  const RECORD = defineProcedure({
    service: 'svc-quant',
    module: 'quant',
    transport: 'trpc',
    name: 'example.guarded',
    kind: 'query',
    path: 'guarded',
    access,
    refusals: {},
    input: NO_INPUT,
    output,
    samples: [{ verdict: 'accept' }],
  });
  const fromRecord = mountRecords([RECORD] as const, { 'example.guarded': () => ({ ok: true as const }) }, parts);
  const byHand = router({ guarded: hand.output(output).query(() => ({ ok: true as const })) });
  type Ctx = Awaited<ReturnType<typeof contextOf>>;
  return {
    fromRecord: (ctx: Ctx) => fromRecord.createCaller(ctx).guarded(),
    byHand: (ctx: Ctx) => byHand.createCaller(ctx).guarded(),
  };
}

async function verdict(call: ReturnType<typeof both>['fromRecord'], c: Caller) {
  try {
    return await call(await contextOf(c));
  } catch (err) {
    if (err instanceof TRPCError) return { refused: err.code, message: err.message };
    throw err;
  }
}

const KEY = 'key-1';
const SUB = '33333333-3333-4333-8333-333333333333';

describe('a guard copied onto its record refuses as the hand guard did', () => {
  it("svc-identity's personProcedure(): the person's own session passes and a key or a sub-account is refused, through the record", async () => {
    const { fromRecord, byHand } = both({ caller: 'person' }, personProcedure());
    const callers: Caller[] = [{ scopes: [] }, { scopes: ['admin:read'], kid: KEY }, { scopes: [], sub_account: SUB }];
    for (const c of callers) expect(await verdict(fromRecord, c), JSON.stringify(c)).toEqual(await verdict(byHand, c));
    expect(await verdict(fromRecord, { scopes: [] })).toEqual({ ok: true });
    expect(await verdict(fromRecord, { scopes: [], kid: KEY })).toEqual({
      refused: 'FORBIDDEN',
      message: 'Sign in yourself; an API key, a sub-account or a service cannot do this',
    });
  });

  it('personProcedure(scope, guards): the scope and the jurisdiction hold through the record as by hand', async () => {
    const { fromRecord, byHand } = both(
      { caller: 'person', scope: 'admin:read', module: 'core-ops', plane: 'fiat' },
      personProcedure('admin:read', { module: 'core-ops', plane: 'fiat' }),
    );
    const callers: Caller[] = [
      { scopes: ['admin:read'] },
      { scopes: [] },
      { scopes: ['admin:read'], kid: KEY },
      ...['US', 'KP', 'IR', 'RU'].map((region) => ({ scopes: ['admin:read'], region })),
    ];
    const seen: unknown[] = [];
    for (const c of callers) {
      const got = await verdict(fromRecord, c);
      expect(got, JSON.stringify(c)).toEqual(await verdict(byHand, c));
      seen.push(got);
    }
    expect(seen[0]).toEqual({ ok: true });
    expect(seen[1]).toEqual({ refused: 'FORBIDDEN', message: 'Scope "admin:read" is required' });
  });



  it("svc-agents' personReadProcedure(): an API key holding agents:read reaches the call's own code, through the record", async () => {
    const hand = scopedProcedure('agents:read', { module: 'agents', person: true }).use(({ ctx, next }) => {
      if (ctx.principal.kid || ctx.principal.sub_account) throw new TRPCError({ code: 'FORBIDDEN', message: 'agents.select_person_only' });
      return next();
    });
    const { fromRecord, byHand } = both(
      { caller: 'scope', scope: 'agents:read', module: 'agents', person: true, ownSession: 'agents.select_person_only' },
      hand,
    );
    for (const c of [{ scopes: ['agents:read'] }, { scopes: ['agents:read'], kid: KEY }, { scopes: ['agents:read'], sub_account: SUB }])
      expect(await verdict(fromRecord, c), JSON.stringify(c)).toEqual(await verdict(byHand, c));
    expect(await verdict(fromRecord, { scopes: ['agents:read'] })).toEqual({ ok: true });
    expect(await verdict(fromRecord, { scopes: ['agents:read'], kid: KEY })).toEqual({
      refused: 'FORBIDDEN',
      message: 'agents.select_person_only',
    });
    expect(await verdict(fromRecord, { scopes: ['agents:read'], sub_account: SUB })).toEqual({
      refused: 'FORBIDDEN',
      message: 'agents.select_person_only',
    });
  });

  it("svc-ops' guards const ({ module: 'core-ops', plane: 'fiat' }): the jurisdiction check holds through the record", async () => {
    const guards: GuardOptions = { module: 'core-ops' as const, plane: 'fiat' as const };
    const { fromRecord, byHand } = both(
      { caller: 'scope', scope: 'admin:read', module: 'core-ops', plane: 'fiat' },
      scopedProcedure('admin:read', guards),
    );
    const regions = ['DE', 'US', 'GB', 'KP', 'IR', 'CU', 'SY', 'RU'];
    const seen: unknown[] = [];
    for (const region of regions) {
      const c = { scopes: ['admin:read'], region };
      const got = await verdict(fromRecord, c);
      expect(got, region).toEqual(await verdict(byHand, c));
      seen.push(got);
    }
    expect(seen).toContainEqual({ ok: true });
    expect(seen.some((v) => typeof v === 'object' && v !== null && 'refused' in v)).toBe(true);
  });


  it("svc-pay's team-member write (anyScopeProcedure and a check): a session on pay:onboard alone is refused unless it is a member, through the record", async () => {
    let member = true;
    const refused = { refused: 'FORBIDDEN', message: 'Scope "pay:write" is required' };
    const teamMember: ServiceCheck = ({ principal }) => {
      if (!principal.scopes.includes('pay:write') && !member) throw new TRPCError({ code: 'FORBIDDEN', message: refused.message });
    };
    const hand = anyScopeProcedure(['pay:write', 'pay:onboard'], { module: 'pay' }).use(async ({ ctx, next }) => {
      await teamMember(ctx);
      return next();
    });
    const { fromRecord, byHand } = both(
      { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' },
      hand,
      { refusalOf: () => undefined, checks: { teamMember } },
    );
    const callers: Caller[] = [
      { scopes: ['pay:write'] },
      { scopes: ['pay:onboard'], tier: 'full' },
      { scopes: ['pay:onboard'], mfa: true },
      { scopes: ['pay:read'] },
      { scopes: ['pay:onboard'], region: 'KP' },
    ];
    for (const m of [true, false]) {
      member = m;
      for (const c of callers) expect(await verdict(fromRecord, c), `${m} ${JSON.stringify(c)}`).toEqual(await verdict(byHand, c));
    }
    member = false;
    expect(await verdict(fromRecord, { scopes: ['pay:onboard'], mfa: true, tier: 'full' })).toEqual(refused);
    expect(await verdict(fromRecord, { scopes: ['pay:write'], mfa: true, tier: 'full' })).toEqual({ ok: true });
    member = true;
    expect(await verdict(fromRecord, { scopes: ['pay:onboard'], mfa: true, tier: 'full' })).toEqual({ ok: true });
  });

  it("svc-pay's membership exit (signedInProcedure and a check): no pay scope is refused by the service's own check, through the record", async () => {
    const message = 'Scope "pay:write" is required';
    const membershipExit: ServiceCheck = ({ principal }) => {
      if (!principal.scopes.some((s) => s === 'pay:write' || s === 'pay:onboard')) throw new TRPCError({ code: 'FORBIDDEN', message });
    };
    const hand = protectedProcedure.use(async ({ ctx, next }) => {
      await membershipExit(ctx);
      return next();
    });
    const { fromRecord, byHand } = both({ caller: 'signedIn', check: 'membershipExit' }, hand, {
      refusalOf: () => undefined,
      checks: { membershipExit },
    });
    for (const c of [{ scopes: ['pay:onboard'] }, { scopes: ['pay:read'] }] satisfies Caller[])
      expect(await verdict(fromRecord, c), JSON.stringify(c)).toEqual(await verdict(byHand, c));
    expect(await verdict(fromRecord, { scopes: ['pay:read'] })).toEqual({ refused: 'FORBIDDEN', message });
    expect(await verdict(fromRecord, { scopes: ['pay:onboard'] })).toEqual({ ok: true });
  });

});
