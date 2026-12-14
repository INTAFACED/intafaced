import { lazy, Suspense, useState, type ComponentType } from 'react';
import { Icon, Key } from '@intafaced/ui/app';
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
          <Key
            variant="quiet"
            data-testid="tb-bell"
            aria-label={t('Notifications')}
            aria-busy={pressedWhileLoading || undefined}
            onPress={() => setPressedWhileLoading(true)}
          >
            <Icon name="bell" small />
          </Key>
        }
      >
        <Panel path={path} openAtStart={pressedWhileLoading} />
      </Suspense>
    );
  };
}

export const LazyBell = lazyBell(() => import('../features/notifications/screen/BellPopover').then((m) => ({ default: m.BellPopover })));
