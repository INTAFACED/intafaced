// volt-room: /bank/ramps
import type { RoomState } from '@intafaced/ui/lit/templates';
import type { ActionSpec } from '../components';
import { t as copyText } from '../copy';
import { BankSettingsRoom } from '../bank-settings/BankSettingsRoom';
import { Panel } from '../bank-settings/parts';
import { railCopy } from '../rail-copy';
import { rampDepthCopy } from '../ramp-depth-copy';
import { OwnerRailRecords } from './RailRecords';
import { RampJourneys } from './RampJourneys';

const READY: RoomState = { kind: 'ready' };

export function RampsRoom({ open }: { open: (spec: ActionSpec) => void }) {
  const { t } = railCopy.useCopy();
  const depth = rampDepthCopy.useCopy();
  return (
    <BankSettingsRoom
      room="Ramps"
      title={copyText('nav.ramps')}
      description={t('description')}
      state={READY}
      sectionsLabel={depth.t('sectionsLabel')}
      sections={[]}
      explain={depth.t('explain')}
    >
      <RampJourneys open={open} />
      <Panel id="ramps-history" title={depth.t('historyTitle')} lead={depth.t('historyLead')}>
        <OwnerRailRecords />
      </Panel>
    </BankSettingsRoom>
  );
}
