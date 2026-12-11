import { describe, expect, it } from 'vitest';
import { networkLabel } from './protocol-blockers.js';




describe('network label', () => {


  it('#11353 names the venue’s network (421614) as the Arbitrum Sepolia test network, not INTACHAIN', () => {
    const label = networkLabel(421614);
    expect(label.name).toBe('Arbitrum Sepolia test network');
    expect(label.known).toBe(true);
    expect(`${label.name} ${label.note}`).not.toMatch(/INTACHAIN mainnet|mainnet/i);
  });


});

