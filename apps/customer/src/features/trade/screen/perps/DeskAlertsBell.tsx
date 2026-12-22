import type { RefObject } from 'react';
import { Button } from '@intafaced/ui/lit';
import { useAppProduct } from '@intafaced/ui/product';
import { useEventListener } from '../../../../shared/outside';
import { useSession } from '../../../session';
import { ALERT_FIRED_HERE } from '../../../notifications';
import { reloadVenueReads } from '../../venue/shared-read';
import { deskAlertsCopy } from './alerts-copy';
import { useFiredUnseen } from './alerts-seen';
import { perpsCopy } from './copy';
import { useDeskAlertsOf } from './desk-alerts-read';
import { DeskIcon } from './desk-icons';

export function DeskAlertsBell({ bell, open, toggle }: { bell: RefObject<HTMLButtonElement | null>; open: boolean; toggle: () => void }) {
  const { t } = deskAlertsCopy.useCopy();
  const { t: desk } = perpsCopy.useCopy();
  const { api, userId } = useSession();
  const rows = useDeskAlertsOf(api, userId).data?.items ?? [];
  const fired = useFiredUnseen(rows);
  const unseen = useAppProduct() === 'desktop' ? fired : 0;
  const on = rows.filter((row) => row.kind === 'price' && row.status === 'active').length;
  useEventListener(typeof window === 'undefined' ? null : window, ALERT_FIRED_HERE, () =>
    reloadVenueReads(`desk-alerts:${userId}`, `desk-alert-triggers:${userId}`),
  );
  const label = unseen > 0 ? t('Bell unseen', { count: unseen }) : desk('Alerts');
  return (
    <Button
      ref={bell}
      tone="bare"
      className="topbar-icon pda-bell"
      aria-label={label}
      title={unseen === 0 && on > 0 ? t('Bell on', { count: on }) : label}
      aria-expanded={open}
      aria-pressed={open}
      onClick={toggle}
      data-testid="perps-alerts-bell"
    >
      <DeskIcon name="bell" size={18} />
      {unseen > 0 ? (
        <span className="pda-bell-count" aria-hidden="true" data-testid="perps-alerts-unseen">
          {unseen > 9 ? '9+' : unseen}
        </span>
      ) : null}
    </Button>
  );
}
