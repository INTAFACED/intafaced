import { afterEach, describe, expect, it, vi } from 'vitest';
import { betaHides, betaRoomList, setBetaAccess } from './beta-volt';
import { rooms } from './navigation';
import betaScreens from './beta-screens.json';
import betaProofHeld from '../../../../tooling/ci/beta-proof-held.json';

afterEach(() => {
  vi.unstubAllGlobals();
  setBetaAccess({ business: false, venue: false });
});

describe('beta-screens.json, the rooms the beta shows', () => {
  it('leaves out every room the proof count holds off the beta, so no beta door opens a room no step there can count (#12352)', () => {
    expect(betaScreens.rooms.filter((route) => betaProofHeld.rooms.includes(route))).toEqual([]);
  });
});

describe('betaHides', () => {
  it('never hides sign-in or the public pages', () => {
    const list = betaRoomList(betaScreens.rooms, rooms);
    expect(betaHides('/login', list)).toBe(false);
    expect(betaHides('/register', list)).toBe(false);
    expect(list.some(([route]) => route.startsWith('portal:'))).toBe(false);
  });
});
