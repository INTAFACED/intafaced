// volt-room: /uc/ad
import { FlowTemplate } from '@intafaced/ui/lit/templates';
import { usePreferences } from '../../../shared/preferences';
import { payCopy } from '../copy';
import { P2PTabs } from '../p2p-tabs';
import type { PersonalPayApi } from '../pay-api';
import { P2POffers } from '../P2POffers';

export function P2PMine({ pay, userId }: { pay: PersonalPayApi; userId: string | null }) {
  const { layoutMode } = usePreferences();
  return (
    <FlowTemplate
      title={payCopy.t('personToPerson')}
      section={<P2PTabs current="/uc/ad" />}
      state={{ kind: 'ready' }}
      mode={layoutMode === 'pro' ? 'pro' : 'simple'}
      step={<P2POffers pay={pay} userId={userId} mine />}
    />
  );
}
