import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

import { MoreHub } from './index';
import { LIVE_ROOMS, PARKED_ROOMS, type LiveState, type RoomState } from './room-state';

afterEach(() => {
  vi.unstubAllGlobals();
});

const states = (live: Partial<Record<keyof typeof LIVE_ROOMS, LiveState>> = {}): Record<string, RoomState> => ({
  ...Object.fromEntries(Object.keys(LIVE_ROOMS).map((id) => [id, { kind: 'live', state: live[id as keyof typeof LIVE_ROOMS] ?? 'open' }])),
  ...Object.fromEntries(Object.entries(PARKED_ROOMS).map(([id, blocker]) => [id, { kind: 'parked', blocker }])),
});
const stateOf = (out: string, id: string) =>
  out.match(new RegExp(`data-tile="${id}"[\\s\\S]*?<span data-testid="more-tile__state"([^>]*)>([\\s\\S]*?)</span></span></a>`));

// J-more-catalogue-01 #1: the six rooms are listed with their real state, none hidden.
describe('More room states', () => {
  it('Predict, Mining and Blueprint are listed as parked, each with what it waits on', () => {
    const out = renderToStaticMarkup(<MoreHub states={states()} />);
    expect(stateOf(out, 'predict')?.[1]).toContain('data-state="parked" data-blocker="owner.decision"');
    expect(stateOf(out, 'predict')?.[2]).toBe('Parked: how a result settles waits on an owner decision');
    for (const id of ['mining', 'blueprint']) {
      expect(stateOf(out, id)?.[1]).toContain('data-state="parked" data-blocker="after.launch"');
      expect(stateOf(out, id)?.[2]).toBe('Parked until after launch');
    }
    expect(out.match(/data-blocker=/g)).toHaveLength(3);
  });
});
