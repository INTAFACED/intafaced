import { matchWeb3Route } from './routes';
import { WalletHomeRoom } from './wallet/WalletHomeRoom';
import { SendRoom } from './wallet/SendRoom';
import { VenueWalletPage } from './venue-wallet/VenueWalletRoom';
import { EmbeddedWalletRoom } from './embedded-wallet/EmbeddedWalletRoom';
import { OwnFreezeNotice } from '../account';

export function ProtocolRoutes({ path }: { path: string }) {
  const found = matchWeb3Route(path);
  if (!found) return null;
  return (
    <>
      <OwnFreezeNotice />
      {routeBody(found.route.wallet)}
    </>
  );
}

function routeBody(wallet: NonNullable<ReturnType<typeof matchWeb3Route>>['route']['wallet']) {
  if (wallet === 'venue') return <VenueWalletPage />;
  if (wallet === 'embedded') return <EmbeddedWalletRoom />;
  if (wallet === 'send') return <SendRoom />;
  return <WalletHomeRoom />;
}
