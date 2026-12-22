import { useMemo } from 'react';
import type { DeskAsk } from '../../../../shared/desk-ask';
import type { VenueMarket, VenueUp } from '../../venue-api';
import { saidBy } from '../../venue/last-said';
import { ReadProblem, type RunAction, type VenueAccount } from '../../venue/VenueKit';
import { VenueCancelMany } from './VenueOrderChanges';

export type CancelAsk = Extract<DeskAsk, { kind: 'cancel' }>;

export function CancelAsked({
  status,
  market,
  markets,
  owner,
  run,
  account,
  asked,
  onClose,
}: {
  status: VenueUp;
  market: VenueMarket;
  markets: readonly VenueMarket[];
  owner: string;
  run: RunAction;
  account: Pick<VenueAccount, 'openOrders' | 'reload'>;
  asked: CancelAsk;
  onClose: () => void;
}) {
  const { failure } = account.openOrders;
  const { data } = saidBy(account.openOrders);
  const scope = useMemo(
    () =>
      'symbol' in asked ? { kind: 'market' as const, symbol: asked.symbol } : { kind: 'asked' as const, name: asked.name, ids: asked.ids },
    [asked],
  );
  if (!data) return <ReadProblem failure={failure} venueName={status.venue.displayName} />;
  return (
    <VenueCancelMany
      orders={data.value}
      market={market}
      markets={markets}
      status={status}
      owner={owner}
      run={run}
      selected={[]}
      onDone={account.reload}
      asked={{ scope, onClose }}
    />
  );
}
