import { describe, expect, it } from 'vitest';
import { loadP2pEnv } from './testing/env-load-fixture.js';

describe('compose passes p2p.disputes SLA clocks into svc-p2p', () => {
  it('env.ts leaves both clocks unset when the host gives none, and reads a published value', async () => {
    for (const host of [{}, { P2P_DISPUTE_SLA_SECONDS: '', P2P_DISPUTE_ESCALATION_RECHECK_SECONDS: '' }]) {
      const env = await loadP2pEnv(host);
      expect(env.P2P_DISPUTE_SLA_SECONDS).toBeNull();
      expect(env.P2P_DISPUTE_ESCALATION_RECHECK_SECONDS).toBeNull();
    }
    const published = await loadP2pEnv({ P2P_DISPUTE_SLA_SECONDS: '604800', P2P_DISPUTE_ESCALATION_RECHECK_SECONDS: '3600' });
    expect(published.P2P_DISPUTE_SLA_SECONDS).toBe(604_800);
    expect(published.P2P_DISPUTE_ESCALATION_RECHECK_SECONDS).toBe(3_600);
  });
});
