import { lazy, Suspense, useState } from 'react';
import { Bell } from 'lucide-react';
import { Button } from '@intafaced/ui/lit';
import { navigationCopy } from './navigation-copy';

const BellPopover = lazy(() => import('../features/notifications/screen/BellPopover').then((m) => ({ default: m.BellPopover })));

// The bell's popover is its own chunk; until it arrives the bar draws a stand-in bell. A press on the stand-in is kept and
// opens the inbox as soon as the popover loads, so a press right after a page opens is never lost.
export function LazyBell({ path }: { path?: string }) {
  const { t } = navigationCopy.useCopy();
  const [pressed, setPressed] = useState(false);
  return (
    <Suspense
      fallback={
        <Button
          tone="bare"
          data-testid="tb-bell"
          className="tb-icon-button tb-bell"
          aria-label={t('Notifications')}
          onClick={() => setPressed(true)}
        >
          <Bell size={18} aria-hidden="true" />
        </Button>
      }
    >
      <BellPopover path={path} openAtStart={pressed} />
    </Suspense>
  );
}
