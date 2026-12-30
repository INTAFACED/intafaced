import { describe, expect, it } from 'vitest';
import { handInLimit } from './hand-in.js';
import { askOf, stillAsked, type KeeperEvent } from './look.js';

describe('how much one person may hand in', () => {
  // Catches: one signed-in person using up the node that everybody's accounts are read from.
  it('counts each person alone, over the last hour', () => {
    let now = 0;
    const may = handInLimit(2, () => now);
    expect([may('a'), may('a'), may('a'), may('b')]).toEqual([true, true, false, true]);
    now = 3_600_001;
    expect(may('a')).toBe(true);
  });
});

describe('what still waits', () => {
  const token = '0x0000000000000000000000000000000000000001';
  const asked = (id: `0x${string}`): KeeperEvent => ({
    block: 1n,
    tx: '0x00',
    told: { what: 'asked', from: 5, asked: { what: 'leave', to: token } },
    asked: { id, call: '0x' },
  });
  const say = (told: KeeperEvent['told']): KeeperEvent => ({ block: 2n, tx: '0x01', told, asked: null });

  // Catches: a payment that somebody stopped still standing there as if it were coming, or one that is coming not being shown.
  it('is void after a stop, a recovery and a new owner, and stays after another key is named by the owner', () => {
    const named = (byGuardians: boolean) => say({ what: 'named', owner: token, from: 1, byGuardians });
    const ids = (events: KeeperEvent[]) => stillAsked(events).map((one) => one.asked?.id);
    expect(ids([asked('0x01'), named(false), asked('0x02'), asked('0x01')])).toEqual(['0x01', '0x02']);
    for (const end of [say({ what: 'stopped' }), named(true), say({ what: 'taken', before: token, owner: token })])
      expect(ids([asked('0x01'), end, asked('0x02')])).toEqual(['0x02']);
  });

  it('names a call it doesn’t know, and never calls it nothing', () => {
    expect(askOf('0xdeadbeef')).toEqual({ what: 'unknown' });
  });
});
