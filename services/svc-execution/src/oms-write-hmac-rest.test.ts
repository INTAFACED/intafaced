import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { SealedHouseTenantRegistry } from '@intafaced/execution-house-tenant';
import { createExecutionRouter } from './router.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const SECRET = 'a-execution-oms-hmac-rest-test-edge-secret';
const OP = '33333333-3333-4333-8333-333333333333';
const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-execution' });

function principal(): Principal {
  return {
    sub: OP,
    userId: OP,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['admin:read', 'admin:write'],
    tier: 'none',
    mfa: false,
    expiresAt: new Date(TEST_NOW_MS + 60_000),
  } as Principal;
}

function signed() {
  return signedAs(principal());
}

function signedAs(p: Principal) {
  const raw = encodePrincipal(p);
  return edgeContext({
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
      'x-intafaced-region': 'DE',
    },
    id: 'req-session',
  });
}

function field(node: unknown, key: string): unknown {
  return node !== null && (typeof node === 'object' || typeof node === 'function') ? Reflect.get(node, key) : undefined;
}

describe('leftover OMS writes require HMAC as svc-execution', () => {
  it('oms tRPC block has no leftover admin:write — #3967 rest mill', async () => {
    const router = createExecutionRouter(new SealedHouseTenantRegistry());
    const caller: object = router.createCaller(signed());
    const mutations = Object.entries(router._def.procedures)
      .filter(([, procedure]) => field(field(procedure, '_def'), 'type') === 'mutation')
      .map(([path]) => path);
    const outcome = async (path: string, as: object = caller): Promise<string> => {
      const call = path.split('.').reduce<unknown>((node, key) => field(node, key), as) as (input: unknown) => Promise<unknown>;
      try {
        await call({});
        return 'ok';
      } catch (err) {
        return (err as { code?: string }).code ?? 'thrown';
      }
    };

    const outsideOps = mutations.filter((path) => !path.startsWith('execution.ops.'));
    for (const prefix of ['execution.oms.', 'execution.tenant.', 'execution.arb.', 'execution.mm.']) {
      expect(
        outsideOps.some((path) => path.startsWith(prefix)),
        prefix,
      ).toBe(true);
    }
    for (const path of outsideOps) expect(await outcome(path), path).toBe('UNAUTHORIZED');

    const scoped = (scopes: string[]): object => router.createCaller(signedAs({ ...principal(), scopes }));
    const writeOnly = scoped(['admin:write']);
    const noScope = scoped([]);
    for (const path of Object.keys(router._def.procedures).filter((p) => !p.startsWith('execution.ops.'))) {
      expect(await outcome(path, writeOnly), path).toBe(await outcome(path, noScope));
    }

    const ops = mutations.filter((path) => path.startsWith('execution.ops.'));
    expect(ops.length).toBeGreaterThan(0);
    for (const path of ops) expect(['UNAUTHORIZED', 'FORBIDDEN'], path).not.toContain(await outcome(path));
  });
});
