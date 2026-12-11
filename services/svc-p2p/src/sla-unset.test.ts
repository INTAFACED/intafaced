import { describe, expect, it } from 'vitest';
import { loadP2pEnv } from './testing/env-load-fixture.js';



describe('P2P payment/release/sweep/dispute SLA unset refuse', () => {

  it('env.ts leaves payment/release/sweep/dispute clocks unset when the host gives none', async () => {
    const names = [
      'P2P_PAYMENT_DEADLINE_SECONDS',
      'P2P_RELEASE_DEADLINE_SECONDS',
      'P2P_SWEEP_INTERVAL_SECONDS',
      'P2P_DISPUTE_SLA_SECONDS',
      'P2P_DISPUTE_ESCALATION_RECHECK_SECONDS',
    ] as const;
    for (const host of [{}, Object.fromEntries(names.map((name) => [name, '   ']))]) {
      const env = await loadP2pEnv(host);
      for (const name of names) expect(env[name], name).toBeNull();
    }
  });






});
