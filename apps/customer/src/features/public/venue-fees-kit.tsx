import type { ReactNode } from 'react';
import { WalletProvider } from '../protocol';
import { venueCopy, type VenueMode } from '../trade';

export function FeesTestMark({ test }: { test: boolean }) {
  const { t } = venueCopy.useCopy();
  if (!test) return null;
  return (
    <span className="lt-test" data-testid="venue-test" title={t('Venue TEST note')}>
      {t('TEST')}
    </span>
  );
}

export function FeesVenueFrame({ mode, children }: { mode: VenueMode; children: ReactNode }) {
  const status = mode.mode === 'on' ? mode.status : null;
  const chainId = status?.available && status.chainId ? status.chainId : undefined;
  return (
    <WalletProvider chainId={chainId} scope="venue-desk">
      {children}
    </WalletProvider>
  );
}
