import { describe, expect, it, vi } from 'vitest';
import type { Sql } from 'postgres';
import { mergeRouters, router, scopedProcedure } from '@intafaced/contracts';
import { createFounderAuthority } from '../founder-authority.js';
import { createPayNamespaces, findUnguardedFounderProcedures } from '../namespaces/index.js';
import { unwiredApprovalConsumer } from '../action-approval-consume.js';

const untouchable = new Proxy(
  {},
  {
    get: () => {
      throw new Error('the registries touched the database for an unauthorised caller');
    },
  },
) as Sql;



const identity = { identityUrl: 'https://identity.invalid', serviceSecret: 's'.repeat(32) };

function build(fetcher: typeof fetch) {
  return createPayNamespaces({
    founderAuthority: createFounderAuthority({ ...identity, fetcher }),
    registries: { sql: untouchable, approvals: unwiredApprovalConsumer() },
  });
}

describe('registries procedure inventory', () => {


  it('sits beside the W0 founderAdmin procedures, and is absent when no deps are supplied', () => {
    // That the booted service gives the namespaces its registries (the pay database and the approvals consumer) is
    // index.db.test.ts ("src/index.ts still composes the routers this fixture mirrors").
    const authority = createFounderAuthority({ ...identity, fetcher: vi.fn() });
    const all = (r: unknown) => Object.keys((r as { _def: { procedures: Record<string, unknown> } })._def.procedures);
    expect(all(build(vi.fn()))).toContain('founderAdmin.merchants.list');
    expect(all(createPayNamespaces({ founderAuthority: authority })).filter((p) => p.includes('registries'))).toEqual([]);
    const merged = mergeRouters(build(vi.fn()), router({ extra: scopedProcedure('pay:read').query(() => 1) }));
    expect(findUnguardedFounderProcedures(merged, ['founderAdmin.'])).toEqual([]);
  });

});

