import { Suspense } from 'react';
import { lazyPart, STAY_ON_PAGE } from '../../shared/lazy-room';
import { matchWeb3Route } from './routes';
import { WalletHomeRoom } from './wallet/WalletHomeRoom';
import { OwnFreezeNotice } from '../account';

const SendRoom = lazyPart(() => import('./wallet/SendRoom').then((m) => ({ default: m.SendRoom })), STAY_ON_PAGE);
const VenueWalletPage = lazyPart(
  () => import('./venue-wallet/VenueWalletRoom').then((m) => ({ default: m.VenueWalletPage })),
  STAY_ON_PAGE,
);
const EmbeddedWalletRoom = lazyPart(
  () => import('./embedded-wallet/EmbeddedWalletRoom').then((m) => ({ default: m.EmbeddedWalletRoom })),
  STAY_ON_PAGE,
);

export function ProtocolRoutes({ path }: { path: string }) {
  const found = matchWeb3Route(path);
  if (!found) return null;
  return (
    <>
      <OwnFreezeNotice />
      <Suspense fallback={null}>{routeBody(found.route.wallet)}</Suspense>
    </>
  );
}

function routeBody(wallet: NonNullable<ReturnType<typeof matchWeb3Route>>['route']['wallet']) {
  if (wallet === 'venue') return <VenueWalletPage />;
  if (wallet === 'embedded') return <EmbeddedWalletRoom />;
  if (wallet === 'send') return <SendRoom />;
  return <WalletHomeRoom />;
}
