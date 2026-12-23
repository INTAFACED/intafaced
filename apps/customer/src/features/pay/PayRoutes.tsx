import { P2P } from './P2P';
import { MerchantPortal } from './portal/MerchantPortal';
import { payCopy } from './copy';
import './pay.css';

export function PayRoutes({ path }: { path: string }) {
  const { languageFor } = payCopy.useCopy();
  return (
    <div lang={languageFor('pay')} style={{ display: 'contents' }}>
      {(path.split('?')[0] ?? path) === '/pay/developer' ? (
        <MerchantPortal key={path} route={{ room: 'developer-keys' }} />
      ) : (
        <P2P key={path} path={path} />
      )}
    </div>
  );
}
