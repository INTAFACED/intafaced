import { afterEach, describe, expect, it, vi } from 'vitest';
import { betaHides, betaRoomList, setBetaAccess } from './beta-volt';
import { findRoom, rooms } from './navigation';
import betaScreens from './beta-screens.json';
import betaProofHeld from '../../../../tooling/ci/beta-proof-held.json';
// @ts-expect-error: a plain .mjs script with no type declarations
import { roomsOf } from '../../scripts/beta-screens.mjs';

afterEach(() => {
  vi.unstubAllGlobals();
  setBetaAccess({ business: false, venue: false });
});

describe('beta-screens.json, the rooms the launch walks showed (scripts/beta-screens.mjs)', () => {
  it('leaves out every room the proof count holds off the beta, so no beta door opens a room no step there can count (#12352)', () => {
    expect(betaScreens.rooms.filter((route) => betaProofHeld.rooms.includes(route))).toEqual([]);
    const screens = new Map([
      ['/uc/recharge', new Set(['J-a-01'])],
      ['/bank/spaces', new Set(['J-a-01'])],
    ]);
    expect(roomsOf(screens, findRoom, betaProofHeld.rooms)).toEqual(['/bank/spaces']);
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
