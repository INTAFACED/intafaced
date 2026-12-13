import { lazy, Suspense, useState, type ComponentType } from 'react';
import { Bell } from 'lucide-react';
import { Button } from '@intafaced/ui/lit';
import { navigationCopy } from './navigation-copy';

type BellPanel = ComponentType<{ path?: string; openAtStart?: boolean }>;

export function lazyBell(load: () => Promise<{ default: BellPanel }>) {
  const Panel = lazy(load);
  return function LazyBell({ path }: { path?: string }) {
    const { t } = navigationCopy.useCopy();
    const [pressedWhileLoading, setPressedWhileLoading] = useState(false);
    return (
      <Suspense
        fallback={
          <Button
            tone="bare"
            data-testid="tb-bell"
            className="tb-icon-button tb-bell"
            aria-label={t('Notifications')}
            aria-busy={pressedWhileLoading || undefined}
            onClick={() => setPressedWhileLoading(true)}
          >
            <Bell size={18} aria-hidden="true" />
          </Button>
        }
      >
        <Panel path={path} openAtStart={pressedWhileLoading} />
      </Suspense>
    );
  };
}

export const LazyBell = lazyBell(() => import('../features/notifications/screen/BellPopover').then((m) => ({ default: m.BellPopover })));
