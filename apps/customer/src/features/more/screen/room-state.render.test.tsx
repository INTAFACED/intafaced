// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { betaRoomList, setBetaAccess } from '../../../app/beta-volt';
import { rooms } from '../../../app/navigation';
import betaScreens from '../../../app/beta-screens.json';
import { MoreHub } from './index';
import { liveRoomHealthModules } from './room-state';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
  setBetaAccess({});
  vi.unstubAllGlobals();
});

describe('More room states', () => {
  it('polls market and token when shown, and skips both when hidden on the beta', () => {
    expect(liveRoomHealthModules()).toEqual(['market', 'token']);
    vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
    expect(liveRoomHealthModules()).toEqual([]);
  });

  // Catches: BetaAccessSync mutating module-global betaAccess without notifying React, leaving MoreHub missing /fees and /trade/positions until an unrelated re-render; types, lint, and static tests miss sibling async access updates.
  it('re-renders MoreHub with venue-gated rooms (/fees, /trade/positions) as soon as setBetaAccess resolves venue access', async () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
    setBetaAccess({ venue: false, business: false });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    const mounted = root;
    await act(async () => mounted.render(<MoreHub states={{}} />));
    expect(host.querySelector('a[href="/fees"]')).toBeNull();
    expect(host.querySelector('a[href="/trade/positions"]')).toBeNull();

    await act(async () => {
      setBetaAccess({ venue: true, business: false });
      await Promise.resolve();
    });
    expect(host.querySelector('a[href="/fees"]'), '/fees must appear once venue access resolves').not.toBeNull();
    expect(host.querySelector('a[href="/trade/positions"]'), '/trade/positions must appear once venue access resolves').not.toBeNull();
  });
});
