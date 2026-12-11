// volt-room: /bank/cards
import type { RoomState } from '@intafaced/ui/lit/templates';
import type { ActionSpec } from '../components';
import { t as copyText } from '../copy';
import { BankSettingsRoom } from '../bank-settings/BankSettingsRoom';
import { cardCopy } from '../card-copy';
import { OwnerCards } from './Cards';

const READY: RoomState = { kind: 'ready' };

export function CardsRoom({ open }: { open: (spec: ActionSpec) => void }) {
  const { t } = cardCopy.useCopy();
  return (
    <BankSettingsRoom
      room="Cards"
      title={copyText('nav.cards')}
      description={copyText('rooms.issuer.connectivity.and.card.outcomes.are.separate')}
      state={READY}
      sectionsLabel={t('sectionsLabel')}
      sections={[]}
      explain={t('explain')}
    >
      <OwnerCards open={open} />
    </BankSettingsRoom>
  );
}
