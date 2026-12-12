import { ArrivalCard } from '@intafaced/ui/app';
import { BANK_DEPOSITS_PENDING } from '@intafaced/contracts/bank-deposit-procedures';
import type { BankDepositPending } from '@intafaced/contracts/bank-deposit-procedures';
import { useSession } from '../../session';
import { authoredRefusal } from '../../../shared/api';
import { useResource } from '../../../shared/resource';
import { commandCopy } from './command-copy';
import { fmtAmount } from './deps';

export type Arriving = BankDepositPending['items'][number];

export function useArriving(on: boolean): Arriving | null {
  const { api, userId } = useSession();
  const { resource } = useResource(
    async (signal) => (on ? api.call(BANK_DEPOSITS_PENDING, undefined, { signal }) : authoredRefusal('aborted', { key: 'beforeDispatch' })),
    `home-arriving:${userId}:${on ? 'on' : 'off'}`,
  );
  return on && resource.status === 'ready' ? (resource.data.items[0] ?? null) : null;
}

export function Arrival({ item }: { item: Arriving }) {
  const { t } = commandCopy.useCopy();
  return (
    <div data-testid="home-arriving" aria-live="polite">
      <ArrivalCard
        label={t('Arriving')}
        title={t('Arriving title', { amount: fmtAmount(item.amount), asset: item.assetId })}
        sub={
          item.confirmationsRequired === null
            ? t('Arriving waiting', { network: item.networkId })
            : t('Arriving confirmations', {
                network: item.networkId,
                done: String(item.confirmations),
                needed: String(item.confirmationsRequired),
              })
        }
        stages={[
          { label: t('Arrival sent'), state: 'done' },
          { label: t('Arrival confirming'), state: 'now' },
          { label: t('Arrival in'), state: 'next' },
        ]}
      />
    </div>
  );
}
