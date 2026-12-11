import { describe, expect, it } from 'vitest';
import { loadP2pEnv } from './testing/env-load-fixture.js';


describe('P2P_FEE_BPS unset refuse', () => {

  it('env.ts leaves the house take unset when the host gives none — never 30', async () => {
    expect((await loadP2pEnv()).P2P_FEE_BPS).toBeNull();
    expect((await loadP2pEnv({ P2P_FEE_BPS: '' })).P2P_FEE_BPS).toBeNull();
    expect((await loadP2pEnv({ P2P_FEE_BPS: '0' })).P2P_FEE_BPS).toBe(0);
    expect((await loadP2pEnv({ P2P_FEE_BPS: '30' })).P2P_FEE_BPS).toBe(30);
  });


});
