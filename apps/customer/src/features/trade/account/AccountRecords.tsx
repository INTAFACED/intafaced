import { useState, type ReactNode } from 'react';
import { WalletBar } from '../venue/VenueKit';
import type { VenueUp } from '../venue-api';
import { RecordsFrame } from '../screen/records/RecordsFrame';
import { VenueRecords } from '../screen/records/VenueRecords';
import { recordsCopy } from '../screen/records/records-copy';
import { TradingAccountRoom } from './TradingAccountSheet';

export default function AccountRecords({ off }: { off: ReactNode }) {
  return (
    <VenueRecords room="account" off={off}>
      {({ status }) => <Account status={status} />}
    </VenueRecords>
  );
}

function Account({ status }: { status: VenueUp }) {
  const { t } = recordsCopy.useCopy();
  const [side, setSide] = useState<HTMLElement | null>(null);
  return (
    <RecordsFrame
      room="account"
      sub={status.venue.practice ? undefined : t('from', { venue: status.venue.displayName })}
      side={
        <div className="rec-side" ref={setSide}>
          <div className="rec-wallet">
            <WalletBar />
          </div>
        </div>
      }
    >
      <TradingAccountRoom status={status} side={side} />
    </RecordsFrame>
  );
}
