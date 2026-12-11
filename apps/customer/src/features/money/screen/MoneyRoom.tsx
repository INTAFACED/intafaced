// volt-room: /money
import type { ReactNode } from 'react';
import { PageColumn, PageGrid } from '@intafaced/ui/lit';
import { OverviewTemplate, type OverviewProps } from '@intafaced/ui/lit/templates';
import { useVenueMode } from '../../trade';
import { usePreferences } from '../../../shared/preferences';
import { isHiddenPath } from './deps';
import Portfolio from './Portfolio';
import { WhereItSits } from './WhereItSits';
import { whereCopy } from './where-it-sits-copy';

export function MoneyRoom() {
  const venue = useVenueMode();
  if (venue.mode === 'on' && venue.status.available) return <WhereItSits status={venue.status} />;
  return <Portfolio />;
}

export type MoneyOverviewProps = Omit<OverviewProps, 'state' | 'mode'> & {
  state?: OverviewProps['state'];
  hero: ReactNode;
};

export function MoneyRoomLinks() {
  const { t } = whereCopy.useCopy();
  if (isHiddenPath('/uc/assets')) return null;
  return (
    <a className="lt-hint" href="/uc/assets" aria-label={t('Supported assets')}>
      {t('Supported assets short')}
    </a>
  );
}

export function MoneyOverview({ state = { kind: 'ready' }, ...props }: MoneyOverviewProps) {
  const { layoutMode } = usePreferences();
  return <OverviewTemplate {...props} state={state} mode={layoutMode === 'pro' ? 'pro' : 'simple'} />;
}

export function AssetsPage({
  title,
  titleHidden,
  description,
  roomAction,
  hero,
  sections,
  watching,
}: {
  title: string;
  titleHidden?: boolean;
  description?: ReactNode;
  roomAction?: ReactNode;
  hero: ReactNode;
  sections?: ReactNode;
  watching?: ReactNode;
}) {
  return (
    <PageGrid layout="split" data-template="assets">
      <PageColumn span="all">
        {titleHidden ? (
          <h1 className="lt-sr">{title}</h1>
        ) : (
          <header className="lt-title-row">
            <div>
              <h1 className="lt-title">{title}</h1>
              {description ? <p className="lt-description">{description}</p> : null}
            </div>
            {roomAction ? <div className="lt-room-action">{roomAction}</div> : null}
          </header>
        )}
        {hero}
      </PageColumn>
      <PageColumn>{sections}</PageColumn>
      <PageColumn>{watching}</PageColumn>
    </PageGrid>
  );
}
