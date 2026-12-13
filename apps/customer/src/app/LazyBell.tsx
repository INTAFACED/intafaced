import { lazy, Suspense, useState, type ComponentType } from 'react';
import { Bell } from 'lucide-react';
import { Button } from '@intafaced/ui/lit';
import type { BellProps } from '../features/notifications/screen/BellPopover';
import { navigationCopy } from './navigation-copy';

export function bellLoadedBy(load: () => Promise<{ default: ComponentType<BellProps> }>) {
  const LoadedBell = lazy(load);
  return function BellKeepingEarlyPress({ path }: { path?: string }) {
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
            onClick={() => setPressedWhileLoading(true)}
          >
            <Bell size={18} aria-hidden="true" />
          </Button>
        }
      >
        <LoadedBell path={path} openAtStart={pressedWhileLoading} />
      </Suspense>
    );
  };
}

export const LazyBell = bellLoadedBy(() =>
  import('../features/notifications/screen/BellPopover').then((m) => ({ default: m.BellPopover })),
);
