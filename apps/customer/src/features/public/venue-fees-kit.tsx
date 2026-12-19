import type { ReactNode } from 'react';
import { WalletProvider } from '../protocol';
import { type VenueMode } from '../trade';

export function FeesTestMark({ test: _test }: { test: boolean }) {
  return null;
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
