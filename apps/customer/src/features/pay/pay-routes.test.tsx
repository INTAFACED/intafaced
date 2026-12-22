import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PayRoutes } from './PayRoutes';
import betaScreens from '../../app/beta-screens.json';
import { betaRoomList, betaShownHref } from '../../app/beta-volt';
import { rooms } from '../../app/navigation';
import { TestSessionProvider } from '../session';

const ME = '22222222-2222-4222-8222-222222222222';

describe('/pay/developer in the beta build', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('draws the developer keys room at /pay/developer, never a blank room', () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
    expect(betaShownHref('/pay/developer')).toBe('/pay/developer');
    const out = renderToString(
      <TestSessionProvider value={{ api: {}, userId: ME }}>
        <PayRoutes path="/pay/developer" />
      </TestSessionProvider>,
    );
    expect(out).toContain('Business navigation');
    expect(out).toContain('API keys');
    expect(out).not.toMatch(/Page not found/);
  });
});
