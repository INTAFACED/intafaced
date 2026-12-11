// volt-room: /bank/business
import type { RoomState } from '@intafaced/ui/lit/templates';
import type { ActionSpec } from '../components';
import { BankSettingsRoom } from '../bank-settings/BankSettingsRoom';
import { businessCopy } from '../business-copy';
import { BusinessSections } from './BusinessAccounts';

const READY: RoomState = { kind: 'ready' };

export function BusinessBankRoom({ open }: { open: (spec: ActionSpec) => void }) {
  const { t } = businessCopy.useCopy();
  return (
    <BankSettingsRoom
      room="Business"
      title={t('pageTitle')}
      description={t('lead')}
      state={READY}
      sectionsLabel={t('sectionsLabel')}
      sections={[
        ['business-open', t('openTitle')],
        ['business-accounts', t('accountsTitle')],
      ]}
      explain={t('explain')}
    >
      <BusinessSections open={open} />
    </BankSettingsRoom>
  );
}
