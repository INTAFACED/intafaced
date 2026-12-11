import { CopyService } from '../controls/test-admission.js';
import { describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { MemoryLedger, parseAmount } from '@intafaced/ledger-client';
import { createTradeRouter } from '../router.js';
import type { TradeService } from '../spot/trade-service.js';
import { type LookupFollowerFillFeePort, type LookupLeaderFillPort } from './copy-service.js';
import type { CopyFeeShareLaw, CopyJurisdictionLaw } from './fee-share-law.js';
import { MemoryCopyFollowStore } from './follow-store.js';
import { GateOpenLedger, OPEN_FOLLOW_GATE } from './test/follow-gate.fixture.js';
import { tradeLedgerOver } from '../ledger-client.js';

const SECRET = 'a-trade-copy-mount-test-edge-secret-long';
const FOLLOWER = '00000000-0000-4000-8000-000000000001';
const LEADER = '00000000-0000-4000-8000-000000000002';
const SESSION = '22222222-2222-4222-8222-222222222222';

const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-trade' });




function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    sub: FOLLOWER,
    userId: FOLLOWER,
    sid: SESSION,
    scopes: ['trade:read', 'trade:write'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
    ...overrides,
  } as Principal;
}

function signed(p: Principal = principal()) {
  const raw = encodePrincipal(p);
  return edgeContext({
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'SG'),
      'x-intafaced-region': 'SG',
    },
    id: 'req-copy-signed',
  });
}


function stubTrade() {
  return {} as TradeService;
}






function anyLeaderFill(): LookupLeaderFillPort {
  return async (fillId) => {
    const large = fillId.includes('unfollow') || fillId === 'leader-fill-1';
    return {
      fillId,
      userId: LEADER,
      marketId: 'BTC-USDT',
      side: 'buy',
      qty: parseAmount(large ? '0.1' : '0.001'),
      notional: parseAmount(large ? '100' : '10'),
    };
  };
}

function makeCopy(opts?: {
  fee?: CopyFeeShareLaw;
  jur?: CopyJurisdictionLaw;
  ledger?: MemoryLedger;
  store?: MemoryCopyFollowStore;
  lookupFollowerFillFee?: LookupFollowerFillFeePort;
  lookupLeaderFill?: LookupLeaderFillPort;
}) {
  const ledger = opts?.ledger ?? new GateOpenLedger();
  return new CopyService(ledger, {
    ...OPEN_FOLLOW_GATE,
    feeSharePoster: tradeLedgerOver(ledger),
    store: new MemoryCopyFollowStore(),
    feeShareLaw: opts?.fee ?? { published: false },
    jurisdictionLaw: opts?.jur ?? { published: false },
    ...(opts?.store ? { store: opts.store } : {}),
    ...(opts?.lookupFollowerFillFee ? { lookupFollowerFillFee: opts.lookupFollowerFillFee } : {}),
    lookupLeaderFill: opts?.lookupLeaderFill ?? anyLeaderFill(),
  });
}

describe('trade.copy product mount', () => {
  it('deskStatus is refuse-closed when §8 laws are blank', async () => {
    const router = createTradeRouter(stubTrade(), undefined, makeCopy());
    const status = await router.createCaller(signed()).copy.deskStatus();
    expect(status.feeSharePublished).toBe(false);
    expect(status.leaderShareBps).toBeNull();
    expect(status.jurisdictionPublished).toBe(false);
    expect(status.blockers.map((b) => b.code)).toEqual([
      'trade.copy_fee_share_blank',
      'trade.copy_jurisdiction_blank',
      'trade.copy_place_disabled',
    ]);
    expect(status).not.toHaveProperty('residual');
    expect(status).not.toHaveProperty('statusLine');
    expect(status.sovereign.shape).toBe('sovereign');
    expect(status.sovereign.custody).toBe(false);
    expect(status.sovereign.pnlFeeForbidden).toBe(true);
    expect(status.sovereign.rankingForbidden).toBe(true);
    expect(status.sovereign.killUnfollowReal).toBe(true);
    expect(status).not.toHaveProperty('residuals');
    expect(status.autoMirrorPlace.published).toBe(false);
    expect(status.autoMirrorPlace.socket).toContain('socket.copy-auto-mirror-place');
  });









});
