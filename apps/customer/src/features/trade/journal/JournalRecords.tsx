import type { ReactNode } from 'react';
import { PaneEmpty } from '@intafaced/ui/app';
import { WalletBar } from '../venue/VenueKit';
import { RecordsFrame } from '../screen/records/RecordsFrame';
import { VenueRecords } from '../screen/records/VenueRecords';
import { recordsCopy } from '../screen/records/records-copy';
import { JournalView } from './Journal';

export default function JournalRecords({ off, path }: { off: ReactNode; path: string }) {
  const { t } = recordsCopy.useCopy();
  return (
    <VenueRecords room="journal" off={off}>
      {({ owner }) => (
        <RecordsFrame
          room="journal"
          side={
            <div className="rec-wallet">
              <WalletBar />
            </div>
          }
        >
          <div className="rec-fill">{owner ? <JournalView owner={owner} path={path} /> : <PaneEmpty>{t('connectBody')}</PaneEmpty>}</div>
        </RecordsFrame>
      )}
    </VenueRecords>
  );
}
