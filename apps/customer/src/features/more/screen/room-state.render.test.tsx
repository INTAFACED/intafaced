import { afterEach, describe, expect, it, vi } from 'vitest';
import { betaRoomList } from '../../../app/beta-volt';
import { rooms } from '../../../app/navigation';
import betaScreens from '../../../app/beta-screens.json';

vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

import { liveRoomHealthModules } from './room-state';

afterEach(() => {
  vi.unstubAllGlobals();
});

// J-more-catalogue-01 #1: the six rooms are listed with their real state, none hidden.
describe('More room states', () => {
  it('polls market and token when shown, and skips both when hidden on the beta', () => {
    expect(liveRoomHealthModules()).toEqual(['market', 'token']);
    vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
    expect(liveRoomHealthModules()).toEqual([]);
  });
});
