import { createContext, useContext, type ReactNode } from 'react';
import { P2P } from './P2P';
import { BusinessPay } from './BusinessPay';
import { MerchantPortal, PortalFrame } from './portal/MerchantPortal';
import { NoBusiness } from './portal/access/NoBusiness';
import { isLegacyTool, parsePortalRoute, portalRedirect } from './portal/routes';
import { Checkout } from './Checkout';
import type { PayBusinessAuthority } from './pay-api';
import { payCopy } from './copy';
import { PortalNotFound, Redirect } from './portal/chrome/PortalNotFound';
import { MerchantAccessProvider, useMerchantAccess } from './portal/access/MerchantAccess';
import { authorityFromAccess } from './portal/access/authority';
import { useSession } from '../session';
import { useResource } from '../../shared/resource';
import { landingOf } from '../../app/location';
import './pay.css';
import { PAY_MERCHANT_STARTER_FEE } from '@intafaced/contracts/pay-merchant-procedures';

const BusinessContext = createContext<PayBusinessAuthority | null>(null);
export function PayBusinessProvider({ authority, children }: { authority: PayBusinessAuthority | null; children: ReactNode }) {
  return <BusinessContext.Provider value={authority}>{children}</BusinessContext.Provider>;
}
export function PayRoutes({ path }: { path: string }) {
  const { languageFor } = payCopy.useCopy();
  return (
    <div lang={languageFor('pay')} style={{ display: 'contents' }}>
      <PayRooms path={path} />
    </div>
  );
}
function PayRooms({ path }: { path: string }) {
  const authority = useContext(BusinessContext);
  const current = path.split('?')[0] ?? '/pay';
  const query = new URLSearchParams(
    path.includes('?') ? path.slice(path.indexOf('?')) : typeof location === 'undefined' ? '' : location.search,
  );
  if (current === '/pay/checkout' && (query.has('token') || query.has('session')))
    return <Checkout key={path + query.toString()} path={path} />;
  if (
    current.startsWith('/p2p') ||
    current === '/ctc' ||
    current === '/chat' ||
    current === '/checkuser' ||
    current === '/uc/order' ||
    current.startsWith('/uc/ad')
  )
    return <P2P key={path} path={path} />;
  const redirect = portalRedirect(path);
  if (redirect && landingOf(redirect) !== redirect) return <PortalEntry key={path} path={redirect} authority={authority} />;
  if (redirect) return <Redirect to={redirect} />;
  if (parsePortalRoute(path)) return <PortalEntry key={path} path={path} authority={authority} />;
  if (isLegacyTool(path))
    return (
      <MerchantAccessProvider>
        <LegacyTools key={path} path={path} authority={authority} />
      </MerchantAccessProvider>
    );
  return <PortalNotFound />;
}

function PortalEntry({ path, authority }: { path: string; authority: PayBusinessAuthority | null }) {
  const { api, userId } = useSession();
  const fee = useResource((signal) => api.call(PAY_MERCHANT_STARTER_FEE, undefined, { signal }), `pay:starter-fee:${userId ?? 'anon'}`);
  const starterFee = fee.resource.status === 'ready' ? (fee.resource.data.starterFee ?? null) : null;
  return <MerchantPortal path={path} authority={authority} starterFee={starterFee} />;
}
export type { PayBusinessAuthority } from './pay-api';

function LegacyTools({ path, authority }: { path: string; authority: PayBusinessAuthority | null }) {
  const { userId } = useSession();
  const { access, sessionScopes } = useMerchantAccess();
  if (access.status === 'none' && !authority)
    return (
      <PortalFrame route={{ room: 'dashboard' }}>
        <NoBusiness />
      </PortalFrame>
    );
  return <BusinessPay path={path} authority={authority ?? authorityFromAccess(access, userId, sessionScopes)} />;
}
