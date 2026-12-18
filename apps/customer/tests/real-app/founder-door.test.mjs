import { describe, expect, it } from 'vitest';
import { founderDoor } from './founder-door.mjs';

// founder-door.mjs on a planted gates module whose operator tokens expire like the stack's (300 s): a staff call made
// after the first token's lifetime still carries a live token, and the founders sign in once per file.
function plantedGates({ failFirstSignIn = false } = {}) {
  let now = 0;
  let signIns = 0;
  let minted = 0;
  const gates = {
    makeContext: async () => ({ edge: {} }),
    approverSessions: async () => {
      signIns += 1;
      if (failFirstSignIn && signIns === 1) throw new Error('TEST sign-in refused');
      return { a: { op: { userId: 'founder-a' }, tradeOpsToken: async () => ({ id: (minted += 1), expiresAt: now + 300 }) } };
    },
  };
  return {
    load: async () => gates,
    advance: (seconds) => (now += seconds),
    live: (token) => token.expiresAt > now,
    signIns: () => signIns,
  };
}

describe('founderDoor', () => {
  it('gives a live token to a staff call made after the first token expired (J-academy-15 #2, run 47580386882)', async () => {
    const planted = plantedGates();
    const door = founderDoor({ gates: planted.load });
    const first = await door();
    expect(planted.live(first.token)).toBe(true);
    planted.advance(330); // the timed-out step's `finally`, five and a half minutes on
    const later = await door();
    expect(planted.live(first.token)).toBe(false);
    expect(planted.live(later.token)).toBe(true);
    expect(planted.signIns()).toBe(1);
    expect(later.sessions).toBe(first.sessions);
  });

  it('keeps no failed sign-in: the next call signs in again', async () => {
    const planted = plantedGates({ failFirstSignIn: true });
    const door = founderDoor({ gates: planted.load });
    await expect(door()).rejects.toThrow('TEST sign-in refused');
    const { token } = await door();
    expect(planted.live(token)).toBe(true);
    expect(planted.signIns()).toBe(2);
  });
});
