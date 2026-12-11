import { describe, expect, it } from 'vitest';
import { wiringSocketReason } from './catalog.js';
import { buildBusCompletenessInventory } from './socket-inventory.js';


describe('D26-P2-05 bus completeness inventory (ADR D-S-13)', () => {
  const inventory = buildBusCompletenessInventory();

  it('no longer inventories the two closed findings as sockets or broken promises', () => {
    expect(wiringSocketReason('xpEarned', 'subscriber')).toBeNull();
    expect(wiringSocketReason('userCreated', 'subscriber')).toBeNull();
    expect(inventory.presumedFullyWired).toContain('userCreated');
    expect(wiringSocketReason('bankMarginCalled', 'publisher')).toBeNull();
    expect(wiringSocketReason('agentActionRejected', 'subscriber')).toBeNull();
    expect(wiringSocketReason('agentActionCompleted', 'subscriber')).toBeNull();
    expect(inventory.presumedFullyWired).toContain('xpEarned');
    expect(inventory.presumedFullyWired).toContain('bankMarginCalled');
    expect(inventory.presumedFullyWired).toContain('agentActionRejected');
    expect(inventory.presumedFullyWired).toContain('agentActionCompleted');

    const closed = inventory.ends.filter(
      (r) =>
        r.event === 'xpEarned' || r.event === 'bankMarginCalled' || r.event === 'agentActionRejected' || r.event === 'agentActionCompleted',
    );
    expect(closed.every((r) => r.disposition.kind === 'live')).toBe(true);
  });
});

