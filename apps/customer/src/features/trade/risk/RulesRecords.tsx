import type { ReactNode } from 'react';
import { PaneEmpty } from '@intafaced/ui/app';
import { WalletBar } from '../venue/VenueKit';
import { RecordsFrame } from '../screen/records/RecordsFrame';
import { VenueRecords } from '../screen/records/VenueRecords';
import { recordsCopy } from '../screen/records/records-copy';
import { DailyLossRule } from './DailyLossParts';
import { LossCooldownRule } from './CooldownParts';
import { TradeLimitRule } from './TradeLimitParts';

export default function RulesRecords({ off }: { off: ReactNode }) {
  const { t } = recordsCopy.useCopy();
  return (
    <VenueRecords room="rules" off={off}>
      {({ owner }) => (
        <RecordsFrame
          room="rules"
          side={
            <div className="rec-wallet">
              <WalletBar />
            </div>
          }
        >
          <div className="rec-fill">
            {owner ? (
              <>
                <DailyLossRule owner={owner} />
                <LossCooldownRule owner={owner} />
                <TradeLimitRule owner={owner} />
              </>
            ) : (
              <PaneEmpty>{t('connectBody')}</PaneEmpty>
            )}
          </div>
        </RecordsFrame>
      )}
    </VenueRecords>
  );
}
