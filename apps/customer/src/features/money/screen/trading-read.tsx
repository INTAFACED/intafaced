import { Fragment, useState, type ReactNode } from 'react';
import { Col, Fail, Grid, Key, PageHead, Pane, Skel, useAppProduct, Workspace } from '@intafaced/ui/app';
import { useTimeout } from '../../../shared/outside';
import { useSession } from '../../session';
import { askVenueModeAgain, VenueReconnecting, type VenueMode, type VenueUp } from '../../trade';
import { AppFrame } from './activity-app';
import { whereCopy } from './where-it-sits-copy';

export type TradingRead = { state: 'up'; status: VenueUp } | { state: 'none' } | { state: 'reading' } | { state: 'unread' };

const SAID_UNREAD_AFTER_MS = 3_000;

export function useTradingRead(venue: VenueMode): TradingRead {
  const retrying = venue.mode === 'checking' && venue.retrying === true;
  const [late, setLate] = useState(false);
  useTimeout(() => setLate(true), retrying ? SAID_UNREAD_AFTER_MS : null);
  if (venue.mode === 'on') return venue.status.available ? { state: 'up', status: venue.status } : { state: 'unread' };
  if (venue.mode === 'off') return { state: venue.unread ? 'unread' : 'none' };
  return { state: retrying && late ? 'unread' : 'reading' };
}

export function AskedAgain({ children }: { children: (askAgain: () => void) => ReactNode }) {
  const { api, userId } = useSession();
  const [round, setRound] = useState(0);
  return (
    <Fragment key={round}>
      {children(() => {
        askVenueModeAgain(api, userId);
        setRound((n) => n + 1);
      })}
    </Fragment>
  );
}

function Room({ title, children }: { title: string; children: ReactNode }) {
  const desktop = useAppProduct() === 'desktop';
  return (
    <AppFrame>
      <div data-testid="if-money">
        {desktop ? (
          <Workspace label={title}>
            <Pane title={title} level={1}>
              {children}
            </Pane>
          </Workspace>
        ) : (
          <Grid>
            <PageHead title={title} />
            <Col span={12} stack>
              {children}
            </Col>
          </Grid>
        )}
      </div>
    </AppFrame>
  );
}

export function TradingReading({ title, mode }: { title: string; mode: VenueMode }) {
  const { t } = whereCopy.useCopy();
  return (
    <Room title={title}>
      <VenueReconnecting mode={mode} />
      <Skel rows={8} label={t('Reading')} />
    </Room>
  );
}

export function TradingUnread({ title, onRetry }: { title: string; onRetry: () => void }) {
  const { t } = whereCopy.useCopy();
  return (
    <Room title={title}>
      <div data-testid="trading-unread">
        <Fail
          name={t('Trading unread')}
          action={
            <Key variant="grey" onClick={onRetry}>
              {t('Try again')}
            </Key>
          }
        />
      </div>
    </Room>
  );
}
