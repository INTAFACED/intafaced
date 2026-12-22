import { useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import { Button } from '@intafaced/ui/lit';
import { dec } from '../../../../data/decimal';
import { displayAmount } from '../../../../shared/money';
import type { VenueMarket } from '../../venue-api';
import { useFreshAsOf } from '../../venue/shared-read';
import type { RunAction, VenueAccount } from '../../venue/VenueKit';
import { useBalance } from './desk-view';
import { coverSince, type HeldNow, type SentOrder, type StopReads } from './stop-cover';
import { stopCoverCopy } from './stop-cover-copy';
import { useCoverWords } from './StopCover';
import { ProtectDialog } from './VenueProtect';
import { stopKindOn } from './venue-protect-logic';
import { venueProtectCopy } from './venue-protect-copy';

export function StopReceipt({
  sent,
  asked,
  held,
  reads,
  account,
  market,
  owner,
  venueName,
  run,
}: {
  sent: SentOrder;
  asked: string;
  held: HeldNow;
  reads: StopReads;
  account: VenueAccount;
  market: VenueMarket;
  owner: string;
  venueName: string;
  run: RunAction;
}) {
  const { t } = stopCoverCopy.useCopy();
  const p = venueProtectCopy.useCopy().t;
  const shown = useBalance();
  const base = market.baseAsset;
  const words = useCoverWords(base);
  const [editing, setEditing] = useState(false);
  const positions = useFreshAsOf(account.positions.data);
  const orders = useFreshAsOf(account.openOrders.data);
  const cover = coverSince(sent, held, reads, { positions, orders });
  const state = cover === 'checking' ? 'checking' : cover.kind !== 'held' ? cover.kind : cover.bare === '0' ? 'whole' : 'short';
  const position = account.positions.data?.value.find((x) => x.symbol === sent.symbol) ?? null;
  const filled = { filled: shown(displayAmount(sent.filled)), base };
  return (
    <div className="sm-cover" data-testid="venue-stop-receipt" data-cover={state}>
      <p role="status">
        <span>
          {dec(sent.filled)! < dec(asked)! ? t('Filled part', { ...filled, asked: shown(displayAmount(asked)) }) : t('Filled', filled)}
        </span>
        <span className="sm-cover-said">
          {state === 'short' ? <TriangleAlert size={12} aria-hidden="true" /> : null}
          {words(cover)}
        </span>
      </p>
      {position && (state === 'short' || state === 'unknown') ? (
        <Button tone="secondary" size="sm" onClick={() => setEditing(true)}>
          {p('Protect key')}
        </Button>
      ) : null}
      {editing && position ? (
        <ProtectDialog
          market={market}
          position={position}
          side={position.side}
          owner={owner}
          venueName={venueName}
          run={run}
          onClose={() => setEditing(false)}
          fills={account.fills.data?.value ?? null}
          resting={reads.orders}
          initialKind={stopKindOn(market)}
        />
      ) : null}
    </div>
  );
}
