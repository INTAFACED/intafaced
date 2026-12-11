import { Button } from '@intafaced/ui/lit';
import { networkLabel } from '../blockers';
import type { ChainGuard } from '../wallet/eip1193';
import type { venueWalletCopy } from './venue-wallet-copy';

type T = ReturnType<typeof venueWalletCopy.useCopy>['t'];

/**
 * The connection is signed on the app's network. A wallet on another one (a venue desk's) gets the switch here, as the
 * wallet panels and the desk give it, so nobody has to change network inside the wallet and back. Nothing when it is right.
 */
export function NetworkSwitch({
  guard,
  problem,
  onSwitch,
  t,
}: {
  guard: ChainGuard | null;
  problem: string | null;
  onSwitch: () => void;
  t: T;
}) {
  if (!guard || guard.ok) return null;
  return (
    <div role="alert" data-venue-network="chain_mismatch">
      <p>{t('networkWrong', { name: networkLabel(guard.configured).name })}</p>
      <Button tone="primary" onClick={onSwitch}>
        {t('switchNetwork')}
      </Button>
      {problem ? <p>{problem}</p> : null}
    </div>
  );
}
