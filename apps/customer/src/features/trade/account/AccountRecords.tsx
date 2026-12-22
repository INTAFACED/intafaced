import type { ReactNode } from 'react';
import { WalletBar } from '../venue/VenueKit';
import { RecordsFrame } from '../screen/records/RecordsFrame';
import { VenueRecords } from '../screen/records/VenueRecords';
import { TradingAccountRoom } from './TradingAccountSheet';

export default function AccountRecords({ off }: { off: ReactNode }) {
  return (
    <VenueRecords room="account" off={off}>
      {({ status }) => (
        <RecordsFrame
          room="account"
          side={
            <div className="rec-wallet">
              <WalletBar />
            </div>
          }
        >
          <div className="rec-fill">
            <TradingAccountRoom status={status} />
          </div>
        </RecordsFrame>
      )}
    </VenueRecords>
  );
}
