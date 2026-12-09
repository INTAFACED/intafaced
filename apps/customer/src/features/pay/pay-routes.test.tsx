import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

// TEST data only: nobody here is real. The two reads the access provider makes are answered from `answers`.
const ME = '22222222-2222-4222-8222-222222222222';
const MERCHANT = '11111111-1111-4111-8111-111111111111';
const answers: { myAccess: unknown; merchant: unknown } = { myAccess: null, merchant: null };
vi.mock('../session/session', () => ({ useSession: () => ({ api: {}, userId: ME }) }));
vi.mock('../../shared/resource', () => ({
  useResource: (_load: unknown, key: string) => ({
    resource: key.includes('my-access') ? answers.myAccess : key.includes('portal:merchant') ? answers.merchant : { status: 'loading' },
    reload: () => undefined,
  }),
}));

import { PayRoutes } from './PayRoutes';
import betaScreens from '../../app/beta-screens.json';
import { betaRoomList, betaShownHref } from '../../app/beta-volt';
import { rooms } from '../../app/navigation';

const ready = <T,>(data: T) => ({ status: 'ready' as const, data });
const owner = {
  merchantId: MERCHANT,
  role: 'owner',
  status: 'active',
  kybStatus: 'approved',
  verified: true,
  sessionInteractive: true,
  mode: 'gateway',
  displayName: 'TEST Coffee',
  legalName: 'TEST Coffee Ltd',
  capabilities: { 'payments.read': true },
  pricingVisibility: 'full',
};

/**
 * The beta shows `/pay/developer` (Business search offers it as Pay > Developer) but keeps `/pay/developer/keys` off, so
 * sending the browser to the keys address lands back on `/pay/developer`: the address must draw the keys room itself.
 */
describe('/pay/developer in the beta build', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('draws the developer keys room at /pay/developer, never a blank room, when the beta keeps the keys address off', () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
    expect(betaShownHref('/pay/developer/keys')).toBe('/pay/developer');
    answers.myAccess = ready({ memberships: [owner] });
    answers.merchant = ready({
      id: MERCHANT,
      userId: ME,
      mode: 'gateway',
      status: 'active',
      kybStatus: 'approved',
      kybRef: null,
      feeBps: null,
    });
    const out = renderToString(<PayRoutes path="/pay/developer" />);
    expect(out).toContain('Business navigation');
    expect(out).toContain('API keys');
    expect(out).not.toMatch(/Page not found/);
  });
});
