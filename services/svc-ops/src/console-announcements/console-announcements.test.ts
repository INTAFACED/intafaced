import { describe, expect, it, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { postgresAvailable } from '@intafaced/db';
import { createEdgeContext, encodePrincipal, signPrincipalHeader, type AnnouncementSaveInput } from '@intafaced/contracts';
import { OpsService } from '../ops-service.js';
import { createOpsRouter } from '../router.js';
import { MemoryAnnouncementStore, type AnnouncementStore } from './store.js';

const SECRET = 'a-ops-mount-test-edge-secret-long-enough';
const USER = '11111111-1111-4111-8111-111111111111';
const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-ops' });

async function signed(scopes: string[]) {
  const raw = encodePrincipal({
    sub: USER,
    userId: USER,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes,
    tier: 'none',
    mfa: true,
    expiresAt: new Date(Date.now() + 60_000),
  } as Principal);
  return edgeContext({
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
      'x-intafaced-region': 'DE',
    },
    id: 'req-signed',
  });
}

const H = 3_600_000;
const T0 = Date.parse('2026-10-24T10:00:00.000Z');
const at = (ms: number) => new Date(ms).toISOString();

function build(store: AnnouncementStore | null = new MemoryAnnouncementStore()) {
  let clock = T0;
  const router = createOpsRouter(new OpsService(), undefined, {
    now: () => at(clock),
    ...(store ? { announcements: store } : {}),
  });
  return {
    store,
    tick: (ms: number) => {
      clock += ms;
    },
    caller: (scopes = ['admin:read', 'admin:write']) => signed(scopes).then((ctx) => router.createCaller(ctx)),
  };
}

let n = 0;
const draft = (over: Partial<AnnouncementSaveInput> = {}): AnnouncementSaveInput => ({
  key: `announcement:${(++n).toString(16).padStart(16, '0')}`,
  kind: 'warning',
  title: 'Ledger upgrade tonight',
  body: 'Expect slower desks for ten minutes.',
  action: { type: 'link', url: '/ledger', label: 'Ledger desk' },
  startsAt: at(T0 - 60_000),
  endsAt: at(T0 + H),
  publish: true,
  ...over,
});

describe('console announcement banner', () => {








  it('with no storage every call sends the refusal its record declares (#11564)', async () => {
    vi.stubEnv('PROCEDURE_REFUSALS_STRICT', '1');
    try {
      const none = await build(null).caller();
      const calls = {
        list: () => none.announcements.list(),
        active: () => none.announcements.active(),
        save: () => none.announcements.save(draft()),
        change: () => none.announcements.change({ id: USER, op: 'publish' }),
      };
      for (const [name, call] of Object.entries(calls)) {
        const err = await call().then(
          () => new Error(`${name} answered with no storage`),
          (e: unknown) => e,
        );
        expect({ name, code: (err as { code?: unknown }).code, message: String((err as Error).message) }).toEqual({
          name,
          code: 'PRECONDITION_FAILED',
          message: expect.stringMatching(/^ops\.announcement_storage_unconfigured/),
        });
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

const announcementsPg = await postgresAvailable();

if (!announcementsPg) {
} else {
}
