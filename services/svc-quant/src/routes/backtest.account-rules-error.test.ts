import { describe, expect, it } from 'vitest';
import { createEdgeContext } from '@intafaced/contracts';
import { createQuantRouter } from '../router.js';

const edgeContext = createEdgeContext({
  secret: 'a-quant-account-rules-test-secret-long-enough',
  serviceName: 'svc-quant',
});

// A blank account rule is the record's declared refusal, never a 500.
describe('backtest.accountRules refusal status', () => {
  it('translates quant.account_rule_unset to declared BAD_REQUEST instead of INTERNAL_SERVER_ERROR', async () => {
    const caller = createQuantRouter({
      wired: true,
      venueVaultSet: false,
      limits: { maxOps: 5_000, maxSource: 8_000 },
    }).createCaller(edgeContext({ headers: { 'x-intafaced-region': 'DE' }, id: 'req-anon' }));

    const refused: unknown = await caller.backtest.accountRules({ symbol: 'BTC/USDT' }).then(
      () => 'answered',
      (err: unknown) => err,
    );
    expect(refused).toMatchObject({
      code: 'BAD_REQUEST',
      message: expect.stringMatching(/^quant\.account_rule_unset — /),
    });
  });
});
