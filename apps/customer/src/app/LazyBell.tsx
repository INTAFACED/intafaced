import { lazy, Suspense } from 'react';
import { Bell } from 'lucide-react';
import { Button } from '@intafaced/ui/lit';
import { navigationCopy } from './navigation-copy';

const BellPopover = lazy(() => import('../features/notifications/screen/BellPopover').then((m) => ({ default: m.BellPopover })));

export function LazyBell({ path }: { path?: string }) {
  const { t } = navigationCopy.useCopy();
  return (
    <Suspense
      fallback={
        <Button tone="bare" data-testid="tb-bell" className="tb-icon-button tb-bell" aria-label={t('Notifications')}>
          <Bell size={18} aria-hidden="true" />
        </Button>
      }
    >
      <BellPopover path={path} />
    </Suspense>
  );
}
