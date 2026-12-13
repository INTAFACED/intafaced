import { describe, expect, it } from 'vitest';
import { MONEY_KILL_RESIDUAL_DOOR_IDS, assertMoneyKillResidualsPresent, assertMoneyRoutesHaveKillMapping } from './index.js';

const LIVE_MONEY_UPSTREAMS = [
  { prefix: '/api/trade', module: 'trade' },
  { prefix: '/api/v1', module: 'trade' },
  { prefix: '/api/token', module: 'token' },
  { prefix: '/api/agents', module: 'agents' },
  { prefix: '/api/bank', module: 'bank' },
  { prefix: '/api/p2p', module: 'p2p' },
  { prefix: '/api/pay', module: 'pay' },
  { prefix: '/api/market', module: 'market' },
  { prefix: '/api/mining', module: 'mining-pool' },
] as const;

describe('money kill surface (D26-P2-10)', () => {
  it('residual money families stay catalogued (deepen after #1683)', () => {
    expect(assertMoneyKillResidualsPresent()).toEqual([]);
    expect(MONEY_KILL_RESIDUAL_DOOR_IDS.length).toBeGreaterThan(10);
  });

  it('refuses a mistyped edge module even when other money doors still match', () => {
    const failures = assertMoneyRoutesHaveKillMapping([...LIVE_MONEY_UPSTREAMS, { prefix: '/api/payy', module: 'payy' }]);
    expect(failures).toContain('money route prefix "/api/payy" names unknown module "payy" — no kill mapping');
  });
});
