import { Button } from '@intafaced/ui/lit';
import { networkLabel } from '../blockers';
import type { ChainGuard } from '../wallet/eip1193';
import type { venueWalletCopy } from './venue-wallet-copy';

type T = ReturnType<typeof venueWalletCopy.useCopy>['t'];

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
