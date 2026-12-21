import type { ComponentProps } from 'react';
import { DesktopBar, Icon, Key } from '@intafaced/ui/app';
import { DESK_PATH } from '../../way-in';
import { isHiddenPath } from '../../feature-registry';
import { shellCopy } from '../../shell-copy';
import { appStage, type FrameParts } from '../ProductFrame';

type Bar = ComponentProps<typeof DesktopBar>;

function WorkspaceBar({ brand, links, tab, widgets, search, bell, account }: Bar) {
  const { t } = shellCopy.useCopy();
  return (
    <header className="app-topbar-l" data-obscures="top" data-trace-bar="">
      {brand}
      <nav aria-label={t('Main navigation')}>
        <a href={links.home} aria-current={tab === 'home' ? 'page' : undefined}>
          <Icon name="home" small />
          {t('Home')}
        </a>
        <a href={links.trade} aria-current={tab === 'trade' ? 'page' : undefined}>
          <Icon name="trade" small />
          {t('Trade')}
        </a>
        <a href={links.money}>{t('Money')}</a>
        <a href={links.account}>{t('Account')}</a>
        {widgets && (
          <Key variant="quiet" data-trace-widgets="" aria-haspopup="dialog" onClick={widgets}>
            <Icon name="sliders" small />
            {t('Widgets')}
          </Key>
        )}
      </nav>
      {search}
      {!isHiddenPath(DESK_PATH) && (
        <a className="trace-desk-link" href={DESK_PATH}>
          {t('Open the desk')} <span aria-hidden="true">↗</span>
        </a>
      )}
      <a className="trace-watch-link" href={links.trade + '?tab=favorites'}>
        <Icon name="star" small />
        {t('Watchlist')}
      </a>
      {bell}
      {account}
    </header>
  );
}
export function desktopFrame({ tiles, trace, ...bar }: Bar & { tiles: boolean; trace?: boolean }): FrameParts {
  const connected = trace && !bar.guest;
  return {
    root: 'if-app',
    stage: connected ? { ...appStage(), 'data-palette': 'trace' } : appStage(bar.workspace),
    top: connected ? <WorkspaceBar {...bar} /> : <DesktopBar {...bar} />,
    main: 'app-main app-main--host',
    room: { className: 'app-room', 'data-panels': tiles ? 'tiles' : undefined },
    foot: null,
  };
}
