import { describe, expect, it } from 'vitest';
import { loadP2pEnv } from './testing/env-load-fixture.js';

const KEY = 'P2P_INSTRUMENT_RETENTION_DAYS';

describe('compose passes p2p.payment-instruments retention into svc-p2p', () => {
  it('env.ts leaves the retention unset when the host gives none — no git-default 90', async () => {
    expect((await loadP2pEnv()).P2P_INSTRUMENT_RETENTION_DAYS).toBeNull();
    expect((await loadP2pEnv({ [KEY]: '' })).P2P_INSTRUMENT_RETENTION_DAYS).toBeNull();
    expect((await loadP2pEnv({ [KEY]: '90' })).P2P_INSTRUMENT_RETENTION_DAYS).toBe(90);
    await expect(loadP2pEnv({ [KEY]: '29' })).rejects.toThrow(/P2P_INSTRUMENT_RETENTION_DAYS/);
  });
});
