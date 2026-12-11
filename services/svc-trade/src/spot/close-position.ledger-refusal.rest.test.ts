import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { InsufficientFundsError, LedgerError } from '@intafaced/ledger-client';
import { attachClosePosition, CLOSE_NOT_FUNDED, CLOSE_NOT_FUNDED_MESSAGE, CloseNotFundedError, SPOT_CLOSE_POSITION_PATH } from './close-position.js';
import { FrozenBeforeEngineError, POSTING_FROZEN, POSTING_FROZEN_MESSAGE, SETTLEMENT_PENDING } from '../ledger-public-code.js';

const SECRET = 'a-trade-close-ledger-refusal-edge-secret-xxxxxx';
const ALICE = '11111111-1111-4111-8111-111111111111';

function signed(): Record<string, string> {
  const raw = encodePrincipal({
    sub: ALICE,
    userId: ALICE,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['trade:read', 'trade:write'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
  } as Principal);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
    'x-intafaced-region': 'DE',
    'content-type': 'application/json',
  };
}

async function closeThatThrows(error: unknown) {
  const app = Fastify();
  attachClosePosition(app, {
    edgeSecret: SECRET,
    serviceName: 'svc-trade',
    closeSpotPosition: async () => {
      throw error;
    },
  });
  await app.ready();
  const res = await app.inject({
    method: 'POST',
    url: SPOT_CLOSE_POSITION_PATH,
    headers: signed(),
    payload: { clientOrderId: 'close-1', symbol: 'BTC/USDT' },
  });
  await app.close();
  return res;
}


describe('the close door when its hold was refused before the engine (#4591)', () => {
  it.each([
    ['insufficient funds', new InsufficientFundsError('TEST-account', 'USDT', '1', '0')],
    ['an entry the ledger refused', new LedgerError('TEST entry refused', 'ledger.invalid_entry')],
  ])('%s is a 400 the caller can act on: nothing traded, nothing held, never the ledger text', async (_name, error) => {
    const res = await closeThatThrows(new CloseNotFundedError(error));
    expect(res.statusCode, res.body).toBe(400);
    expect(res.json()).toEqual({ error: CLOSE_NOT_FUNDED, message: CLOSE_NOT_FUNDED_MESSAGE });
    expect(res.body).not.toContain(SETTLEMENT_PENDING);
    expect(res.body).not.toContain('TEST');
  });

  it('the posting freeze before the engine is posting_frozen (503) in fixed words, never the operator reason', async () => {
    const frozen = new FrozenBeforeEngineError(new LedgerError('Ledger posting is frozen: TEST', 'ledger.frozen'));
    const res = await closeThatThrows(new CloseNotFundedError(frozen));
    expect(res.statusCode, res.body).toBe(503);
    expect(res.json()).toEqual({ error: POSTING_FROZEN, message: POSTING_FROZEN_MESSAGE });
    expect(res.body).not.toContain('TEST');
  });
});
