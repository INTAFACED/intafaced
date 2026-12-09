import { describe, expect, it, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { MemoryProjectionStore } from './projection/memory-store.js';
import { NullChainSource } from './chain/memory-source.js';
import { Indexer } from './indexer.js';
import { createIndexerRouter } from './router.js';
import { CHAIN_ID } from './testing/conformance.js';

// This file proves the blank-list refusal. Since OWNER 258 (1) a dev or test process with no env list screens with
// the owner's unsigned rows (packages/config screening.ts), so the file keeps them out to stay on the blank list.
process.env.INTAFACED_UNSIGNED_SANCTIONS_ROWS = 'off';

/**
 * THE MOUNT BOUNDARY, for svc-indexer.
 *
 * The context comes from `createEdgeContext` over real headers, exactly as
 * `index.ts` builds it, rather than from a `Context` literal — a literal would
 * keep passing on a service that trusted an unsigned header, which is the bug
 * that decision exists to prevent.
 *
 * Be precise about what is defended here, because it is unusual: NOTHING in
 * this router is gated on a principal, and that is correct. Every fact served
 * is a copy of public chain state. What these tests assert is therefore the
 * §22 property itself — that an anonymous caller gets a real answer — plus the
 * two things that must hold anyway: a forged principal confers nothing (there
 * is nothing to confer), and a signed one is read without changing the answer.
 *
 * If a future edit adds a `scopedProcedure` to this router, the first test here
 * still passes and the reviewer should ask why the procedure exists. A read
 * model of public data that requires a login is a read model that has quietly
 * stopped being §22 infrastructure.
 */

const SECRET = 'an-indexer-mount-test-edge-secret-length';
const USER = '11111111-1111-4111-8111-111111111111';

const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-indexer' });

function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    sub: USER,
    userId: USER,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: [],
    tier: 'none',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
    ...overrides,
  } as Principal;
}

function signed(p: Principal = principal(), region = 'DE') {
  const raw = encodePrincipal(p);
  return edgeContext({
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
      'x-intafaced-region': region,
    },
    id: 'req-signed',
  });
}

describe('svc-indexer mount — §22 permissionless reads', () => {
  it('refuses a signed request with unconfigured screening before reading the projection', async () => {
    const store = new MemoryProjectionStore(CHAIN_ID);
    const read = vi.spyOn(store, 'book');
    const indexer = new Indexer({ source: new NullChainSource(CHAIN_ID), store, finalityDepth: 64, ingestEnabled: () => false });
    const router = createIndexerRouter({
      store,
      indexer,
      chainId: CHAIN_ID,
      finalityDepth: 64,
      ingestEnabled: () => false,
      chainSource: 'memory',
    });
    vi.stubEnv('INTAFACED_SCREENING_FAIL_CLOSED', undefined);
    vi.stubEnv('INTAFACED_REGION_FAIL_CLOSED', undefined);
    try {
      await expect(router.createCaller(signed()).book({ market: 'IFC-USD', depth: 10 })).rejects.toMatchObject({
        code: 'FORBIDDEN',
        cause: { decision: { code: 'denied.screening_unconfigured' } },
      });
      expect(read).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
