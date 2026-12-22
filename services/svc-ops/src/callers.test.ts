import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import { SESSION_SCOPES, expandScopes, type Principal, type Scope } from '@intafaced/auth';
import { procedureCallers, type Context } from '@intafaced/contracts';
import { OutreachError } from './outreach/config.js';
import { createOpsRouter } from './router.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const PUBLIC = [
  'health',
  'home.config',
  'outreach.addInterests',
  'outreach.answer',
  'outreach.capture',
  'outreach.publicSettings',
  'outreach.resume',
  'protocolListing.hidden',
  'valuation.prices',
];

const NEEDS: Record<string, readonly string[]> = {
  'admin:treasury': [
    'alerts.accept',
    'alerts.resolve',
    'ledgerReversals.execute',
    'ledgerReversals.request',
    'restore.finalize',
    'restore.record',
    'restore.start',
    'restore.step',
    'staffHolds.confirm',
    'staffHolds.place',
    'staffHolds.release',
  ],
  'admin:write': ['alerts.acknowledge', 'alerts.snooze', 'alerts.unsnooze', 'compliance.inboxes.define', 'consoleMode.set'],
  'admin:compliance': [
    'compliance.cases.getById',
    'compliance.cases.list',
    'compliance.cases.next',
    'compliance.cases.open',
    'compliance.inboxes.access',
    'compliance.inboxes.list',
    'compliance.inboxes.setFavourite',
  ],
  'admin:read': [
    'alerts.get',
    'alerts.list',
    'alerts.periods',
    'alerts.platformIncidents',
    'consoleMode.get',
    'ledgerReversals.list',
    'restore.backups',
    'restore.run',
    'restore.runs',
    'restore.watermarks',
    'staffHolds.list',
  ],
  'ops:write': [
    'outreach.privacyAdvance',
    'outreach.privacyBegin',
    'outreach.privacyRetentionReview',
    'outreach.setPublicSettings',
    'outreach.upsertCampaign',
    'outreach.upsertSourceMapping',
  ],
  'ops:read': [
    'outreach.listOpportunities',
    'outreach.metrics',
    'outreach.owners',
    'outreach.privacyPreview',
    'outreach.privacyRetentionReviewStatus',
    'outreach.privacyRetentionStatus',
    'outreach.privacyStatus',
  ],
};
const DOORS = Object.entries(NEEDS).flatMap(([scope, paths]) => paths.map((path) => [path, scope as Scope] as const));
const STAFF_SCOPES = Object.keys(NEEDS) as Scope[];

const USER = '11111111-1111-4111-8111-111111111111';
const session = {
  sub: USER,
  userId: USER,
  sid: '22222222-2222-4222-8222-222222222222',
  scopes: [...SESSION_SCOPES],
  tier: 'full',
  mfa: true,
  expiresAt: new Date(TEST_NOW_MS + 60_000),
} as Principal;
const key = { ...session, kid: 'key-1' } as Principal;

const api = createOpsRouter({
  crm: {} as never,
  authority: async () => {
    throw new OutreachError('ops.crm.operator_forbidden');
  },
});
const rows = procedureCallers(api);

function ctx(principal: Principal): Context {
  return { principal, service: null, region: 'GB', requestId: 'callers', operatorAuthority: async () => 'not_operator' };
}

async function refusal(principal: Principal, path: string, region = 'GB'): Promise<{ code?: string; message?: string }> {
  const caller: unknown = api.createCaller({ ...ctx(principal), region });
  const fn = path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], caller) as (i?: unknown) => Promise<unknown>;
  try {
    await fn(undefined);
    return { code: 'ran' };
  } catch (err) {
    return err as { code?: string; message?: string };
  }
}

async function outcome(principal: Principal, path: string): Promise<string> {
  return (await refusal(principal, path)).code ?? 'threw';
}

describe('svc-ops callers', () => {
  it('every procedure names who may call it', () => {
    expect(rows.length).toBeGreaterThan(40);
    expect(rows.filter((r) => r.caller === undefined).map((r) => r.path)).toEqual([]);
  });

  it('the public doors are exactly the reviewed list', () => {
    expect(rows.filter((r) => r.caller === 'public').map((r) => r.path)).toEqual(PUBLIC);
  });

  it.each(rows.filter((r) => r.caller !== 'public').map((r) => r.path))('%s refuses an ordinary session and an API key', async (path) => {
    expect(await outcome(session, path)).toBe('FORBIDDEN');
    expect(await outcome(key, path)).toBe('FORBIDDEN');
  });

  it('every door that is not public has its permission pinned below', () => {
    expect(DOORS.map(([path]) => path).sort()).toEqual(
      rows
        .filter((r) => r.caller !== 'public')
        .map((r) => r.path)
        .sort(),
    );
  });

  it.each(DOORS)('%s asks for %s, and no other staff permission opens it', async (path, scope) => {
    const others = STAFF_SCOPES.filter((held) => !expandScopes([held]).has(scope));
    expect(await refusal({ ...session, scopes: others }, path)).toMatchObject({
      code: 'FORBIDDEN',
      message: `Scope "${scope}" is required`,
    });
  });

  it.each(NEEDS['admin:treasury']!)('%s refuses a treasurer without a second factor', async (path) => {
    expect(await refusal({ ...session, scopes: ['admin:treasury'], mfa: false }, path)).toMatchObject({
      code: 'UNAUTHORIZED',
      message: 'Scope "admin:treasury" requires two-factor authentication',
    });
  });

  it.each(DOORS.filter(([, scope]) => scope.startsWith('admin:')))('%s refuses a closed region', async (path) => {
    expect(await refusal({ ...session, scopes: STAFF_SCOPES }, path, 'US')).toMatchObject({
      code: 'FORBIDDEN',
      message: 'The United States is not served at launch.',
    });
  });
});
