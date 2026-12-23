import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const ME = '22222222-2222-4222-8222-222222222222';
const MERCHANT = '11111111-1111-4111-8111-111111111111';
const answers: { myAccess: unknown; merchant: unknown } = { myAccess: null, merchant: null };
import { PayRoutes } from './PayRoutes';
import betaScreens from '../../app/beta-screens.json';
import { betaRoomList, betaShownHref, setBetaAccess } from '../../app/beta-volt';
import { betaHidden } from '../../app/feature-registry';
import { rooms } from '../../app/navigation';
import { TestSessionProvider } from '../session';
import { TestResourceProvider } from '../../shared/resource';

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

describe('/pay/developer in the beta build', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setBetaAccess({});
  });

  it('draws the developer keys room at /pay/developer, never a blank room, when the beta keeps the keys address off', () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
    setBetaAccess({ business: true });
    expect(betaShownHref('/pay/developer/keys', undefined, betaHidden)).toBe('/pay/developer');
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
    const out = renderToString(
      <TestResourceProvider
        value={(_load, key) => ({
          resource: (key.includes('my-access')
            ? answers.myAccess
            : key.includes('portal:merchant')
              ? answers.merchant
              : { status: 'loading' }) as never,
          reload: () => undefined,
        })}
      >
        <TestSessionProvider value={{ api: {}, userId: ME }}>
          <PayRoutes path="/pay/developer" />
        </TestSessionProvider>
      </TestResourceProvider>,
    );
    expect(out).toContain('Business navigation');
    expect(out).toContain('API keys');
    expect(out).not.toMatch(/Page not found/);
  });
});
