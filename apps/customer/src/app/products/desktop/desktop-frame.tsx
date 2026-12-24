import type { ComponentProps, ReactNode } from 'react';
import { BrandBar, DesktopBar, Icon, Key } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/states.css';
import '@intafaced/ui/app/rooms/pages.css';
import { DESK_PATH } from '../../way-in';
import { isHiddenPath } from '../../feature-registry';
import { preloadScreen } from '../../screens';
import { shellCopy } from '../../shell-copy';
import { APP_LINKS } from '../../app-links';
import { appStage, ProductFrame, type FrameParts } from '../ProductFrame';

const PUBLIC_DOORS = [
  ['/home', 'Home', 'home'],
  ['/trade', 'Markets', 'trade'],
  ['/fees', 'Fees', 'fees'],
  ['/help', 'Help', 'help'],
] as const;

type Bar = ComponentProps<typeof DesktopBar>;

function WorkspaceBar({ brand, links, tab, widgets, search, bell, account, guest, labels = {} }: Bar) {
  const { t } = shellCopy.useCopy();
  return (
    <header className="app-topbar-l" data-obscures="top" data-trace-bar="">
      {brand}
      {!guest && (
        <nav aria-label={labels.nav ?? t('Main navigation')}>
          <a
            href={links.home}
            aria-current={tab === 'home' ? 'page' : undefined}
            onPointerEnter={() => preloadScreen('home')}
            onFocus={() => preloadScreen('home')}
          >
            <Icon name="home" small />
            {t('Home')}
          </a>
          <a
            href={links.trade}
            aria-current={tab === 'trade' ? 'page' : undefined}
            onPointerEnter={() => preloadScreen('trade/markets')}
            onFocus={() => preloadScreen('trade/markets')}
          >
            <Icon name="trade" small />
            {t('Trade')}
          </a>
          <a
            href={links.money}
            aria-current={tab === 'money' ? 'page' : undefined}
            onPointerEnter={() => preloadScreen('money')}
            onFocus={() => preloadScreen('money')}
          >
            <Icon name="money" small />
            {t('Money')}
          </a>
          <a
            href={links.account}
            aria-current={tab === 'account' ? 'page' : undefined}
            onPointerEnter={() => preloadScreen('account')}
            onFocus={() => preloadScreen('account')}
          >
            <Icon name="account" small />
            {t('Account')}
          </a>
          {widgets && (
            <Key variant="quiet" data-trace-widgets="" aria-haspopup="dialog" onClick={widgets}>
              <Icon name="sliders" small />
              {t('Widgets')}
            </Key>
          )}
        </nav>
      )}
      {guest && (
        <nav aria-label={t('Public navigation')}>
          {PUBLIC_DOORS.filter(([href]) => !isHiddenPath(href)).map(([href, label, icon]) => (
            <a key={href} href={href} aria-current={tab === icon ? 'page' : undefined}>
              <Icon name={icon} small />
              {t(label)}
            </a>
          ))}
        </nav>
      )}
      {search}
      {!guest && !isHiddenPath(DESK_PATH) && (
        <a
          className="trace-desk-link"
          href={DESK_PATH}
          onPointerEnter={() => preloadScreen('trade/futures')}
          onFocus={() => preloadScreen('trade/futures')}
          onPointerDown={() => preloadScreen('trade/futures')}
        >
          {t('Open the desk')} <span aria-hidden="true">↗</span>
        </a>
      )}
      {!guest && (
        <a className="trace-watch-link" href={links.trade + '?tab=favorites'}>
          <Icon name="star" small />
          {t('Watchlist')}
        </a>
      )}
      {guest && (
        <>
          <a className="trace-desk-link" href={guest.desk}>
            {labels.desk ?? t('Open the desk')} <span aria-hidden="true">↗</span>
          </a>
          <a className="trace-desk-link" href={guest.signIn}>
            {labels.signIn ?? t('Sign in')}
          </a>
          {guest.signUp !== undefined && (
            <Key variant="lime" href={guest.signUp}>
              {labels.signUp ?? t('Sign up')}
            </Key>
          )}
        </>
      )}
      {bell}
      {account}
    </header>
  );
}

/** External: One frame for every desktop room. A room never chooses its own bar. */
export function desktopFrame({ tiles, ...bar }: Bar & { tiles: boolean }): FrameParts {
  return {
    root: 'if-app',
    stage: { ...appStage(bar.workspace), 'data-palette': 'trace' },
    top: <WorkspaceBar {...bar} />,
    main: 'app-main app-main--host',
    room: { className: 'app-room', 'data-panels': tiles ? 'tiles' : undefined },
    foot: null,
  };
}

/** External: The frame a room that could not open keeps: the bar alone, built from nothing that can fail, so a person can go elsewhere. */
export function DesktopRescue({ skip, children }: { skip: string; children: ReactNode }) {
  const parts = desktopFrame({
    brand: (
      <a className="tb-brand" href={APP_LINKS.home} aria-label="INTAFACED">
        <BrandBar />
      </a>
    ),
    links: APP_LINKS,
    search: null,
    bell: null,
    account: null,
    tiles: false,
  });
  return (
    <ProductFrame skip={skip} parts={parts}>
      {children}
    </ProductFrame>
  );
}
import { nothing } from './no-such-file';
nothing();
