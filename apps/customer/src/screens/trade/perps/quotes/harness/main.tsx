// Dev harness only (`pnpm --filter @intafaced/customer slice:quotes`): the desk contract's quotes slice on our real
// back end, with no app shell. svc-trade's public venue reads answer through /api (CUSTOMER_EDGE_URL) and svc-ws's
// stream through /ws (CUSTOMER_WS_URL), the same proxies `pnpm dev` uses. `?symbols=BTC-PERP,ETH-PERP` picks the rows.
import '../../../../../shared/styles.css';
import '../../../../../app/redesign.css';
import '../../../../../app/lit-look-styles';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { liveMarket } from '../../../../../features/trade/venue/live-market';
import { createApiClient } from '../../../../../shared/api';
import { deskQuotesBackend } from '../desk-quotes-adapter';
import { DeskQuotes } from '../DeskQuotes';

const symbols = (new URLSearchParams(location.search).get('symbols') ?? 'BTC-PERP,ETH-PERP,SOL-PERP').split(',').filter(Boolean);
const backend = deskQuotesBackend(createApiClient({ credentials: 'omit' }), liveMarket);
const root = document.getElementById('root');
if (root)
  createRoot(root).render(
    <StrictMode>
      <DeskQuotes symbols={symbols} backend={backend} />
    </StrictMode>,
  );
