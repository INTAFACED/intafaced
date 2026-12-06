import type { ReactNode } from 'react';
import { WalletProvider } from '../protocol';
import { venueCopy, type VenueMode } from '../trade';

/**
 * The venue parts /fees and /fees/my-tier draw, from the kit: the same words, test ids and wallet as the trade desk's own
 * (`features/trade/venue/VenueKit.tsx`), which keeps its look for the desk.
 */

/** The TEST label every venue figure carries while the venue is a TEST one. */
export function FeesTestMark({ test }: { test: boolean }) {
  const { t } = venueCopy.useCopy();
  if (!test) return null;
  return (
    <span className="lt-test" data-testid="venue-test" title={t('Venue TEST note')}>
      {t('TEST')}
    </span>
  );
}

/** The venue's own wallet connection, on the network its signatures name, as the desk's frame keeps it. */
export function FeesVenueFrame({ mode, children }: { mode: Extract<VenueMode, { mode: 'on' }>; children: ReactNode }) {
  const status = mode.status;
  const chainId = status.available && status.chainId ? status.chainId : undefined;
  return (
    <WalletProvider chainId={chainId} scope="venue-desk">
      {children}
    </WalletProvider>
  );
}
