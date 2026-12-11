import { describe, expect, it } from 'vitest';
import { loadP2pEnv } from './testing/env-load-fixture.js';



describe('P2P escrow / retention unset refuse', () => {

  it('env.ts leaves the escrow clock and the retention unset when the host gives none', async () => {
    for (const host of [{}, { P2P_ESCROW_DEADLINE_SECONDS: '', P2P_INSTRUMENT_RETENTION_DAYS: '' }]) {
      const env = await loadP2pEnv(host);
      expect(env.P2P_ESCROW_DEADLINE_SECONDS).toBeNull();
      expect(env.P2P_INSTRUMENT_RETENTION_DAYS).toBeNull();
    }
    const published = await loadP2pEnv({ P2P_ESCROW_DEADLINE_SECONDS: '120', P2P_INSTRUMENT_RETENTION_DAYS: '90' });
    expect(published.P2P_ESCROW_DEADLINE_SECONDS).toBe(120);
    expect(published.P2P_INSTRUMENT_RETENTION_DAYS).toBe(90);
  });




});
