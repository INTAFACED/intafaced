import { Button } from '@intafaced/ui/lit';
import { futuresVenueCopy } from './venue-copy';
import type { DeskFrame } from './VenueFuturesDesk';
import { preloadDeskParts } from './DeskContracts';
import { preloadPanelBodies } from '../perps/frame/PanelBody';

// The desk's parts that load when drawn (DeskContracts, desk-reads, the perp desk's panel bodies) are loaded before any
// test draws the desk, so a test sees them as a browser does once they have arrived; this frame has no Suspense of its own.
await Promise.all([preloadDeskParts(), preloadPanelBodies()]);

export const flatFrame: DeskFrame = (parts) => (
  <>
    <div data-testid="venue-contract-list">
      {parts.perps.map((m) => (
        <Button key={m.symbol} aria-label={`${m.symbol} · market`} onClick={() => parts.choose(m.symbol)} />
      ))}
    </div>
    <div data-testid="flat-sides">
      <Button onClick={() => parts.toTicketOn(parts.market)('buy')}>{futuresVenueCopy.t('Long')}</Button>
      <Button onClick={() => parts.toTicketOn(parts.market)('sell')}>{futuresVenueCopy.t('Short')}</Button>
    </div>
    {parts.header}
    {parts.alerts}
    {parts.question}
    {parts.totals}
    {parts.ticket}
    {parts.blotter}
    {parts.specs}
  </>
);
