import { useMemo, useRef } from 'react';
import { useFocusStep } from '../../../shared/focus-step';
import { AppScope } from '../../../shared/app-system';
import { Column, Fail, Icon, Key, Note, Panel, PanelLink, PFoot, Row, Rows, Skel, StatusWord, ToolsPage } from '@intafaced/ui/app';
import { useDataEnv, useSource } from '../../../data/hooks';
import { refusalCopy, useVenueMarketStates, marketName, sharedNames, venueNote } from '../../../data';
import type { Loadable } from '../../../data/types';
import {
  knownMode,
  maintenanceFetcher,
  marketModesFetcher,
  modesAsOf,
  modesFrom,
  statusPageFetcher,
  statusPostmortemsFetcher,
  type MaintenanceWindow,
  type MarketMode,
  type PublishedPostmortem,
  type StatusPage,
} from '../status';
import { statusCopy } from '../status-copy';
import { StatusComponents, StatusHero, StatusIncidents } from './StatusComponents';
import { StatusBadgeShare } from './StatusBadgeShare';
import { StatusSubscribe } from './StatusSubscribe';
import { ServiceStatusPart } from '../../developers';
import { NoticesPart } from '../notices/NoticesPart';
import { StatusLinkPart, statusPart, type StatusPart } from './StatusLinkPart';

export type StatusRoomPart = StatusPart | 'api' | 'notices';

export function statusRoomPart(search: string): StatusRoomPart | undefined {
  return new URLSearchParams(search).get('at') === 'api' ? 'api' : statusPart(search);
}

const whenUtc = (instant: string) => `${instant.slice(0, 16).replace('T', ' ')} UTC`;

type CopyKey = Parameters<ReturnType<typeof statusCopy.useCopy>['t']>[0];

const MODE_TONE: Record<string, 'done' | 'waiting' | 'plain'> = {
  OPEN: 'done',
  POST_ONLY: 'waiting',
  LIMIT_ONLY: 'waiting',
  REDUCE_ONLY: 'waiting',
  CANCEL_ONLY: 'plain',
  HALTED: 'plain',
  DELISTING: 'plain',
  PRELAUNCH: 'plain',
  REFUSED: 'plain',
};

export function StatusRoom({ at, noticeId }: { at?: StatusRoomPart; noticeId?: string } = {}) {
  const copy = statusCopy.useCopy();
  const part = useRef<HTMLHeadingElement | null>(null);
  useFocusStep([at, noticeId], () => part.current);
  const env = useDataEnv();
  const source = useMemo(
    () => env.poller.source<MarketMode[]>('public-status-modes', marketModesFetcher(env.api), { intervalMs: 30_000 }),
    [env],
  );
  const own = useSource(source);
  const venue = useVenueMarketStates();
  const load = useMemo(() => modesFrom(venue, own), [venue, own]);
  const maintenanceSource = useMemo(
    () => env.poller.source<MaintenanceWindow[]>('public-status-maintenance', maintenanceFetcher(env.api), { intervalMs: 60_000 }),
    [env],
  );
  const maintenance = useSource(maintenanceSource);
  const pageSource = useMemo(
    () => env.poller.source<StatusPage>('public-status-page', statusPageFetcher(env.api), { intervalMs: 30_000 }),
    [env],
  );
  const page = useSource(pageSource);
  const postmortemSource = useMemo(
    () =>
      env.poller.source<PublishedPostmortem[]>('public-status-postmortems', statusPostmortemsFetcher(env.api), {
        intervalMs: 60_000,
      }),
    [env],
  );
  const postmortems = useSource(postmortemSource);
  const ready = page.status === 'ready' ? page.data : null;
  return (
    <AppScope label={copy.t('title')}>
      <div data-room="status">
        <ToolsPage label={copy.t('title')}>
          <div className="app-c12 app-pagehead">
            <h1 className="app-title">{copy.t('title')}</h1>
            <span className="app-label app-t2">{copy.t('lead')}</span>
          </div>
          {at === 'api' ? (
            <ServiceStatusPart headingRef={part} />
          ) : at === 'notices' ? (
            <NoticesPart id={noticeId} headingRef={part} />
          ) : at ? (
            <StatusLinkPart at={at} headingRef={part} />
          ) : null}
          <StatusHero load={page} maintenance={maintenance} />
          <Column span={8}>
            <StatusComponents load={page} />
            <MarketModes load={load} />
          </Column>
          <Column span={4}>
            {ready ? <StatusSubscribe components={ready.components} /> : null}
            <Maintenance maintenance={maintenance} />
            {ready ? <StatusIncidents page={ready} postmortems={postmortems} /> : null}
            {ready ? <StatusBadgeShare components={ready.components} /> : null}
          </Column>
        </ToolsPage>
      </div>
    </AppScope>
  );
}

function MarketModes({ load }: { load: Loadable<MarketMode[]> }) {
  const copy = statusCopy.useCopy();
  const at = load.status === 'ready' && load.data.length > 0 ? modesAsOf(load.data) : null;
  const shared = sharedNames(load.status === 'ready' ? load.data.map((row) => row.symbol) : []);
  return (
    <Panel title={copy.t('modesTitle')} headingId="status-modes">
      {load.status === 'loading' ? <Skel rows={3} label={copy.t('loading')} /> : null}
      {load.status === 'empty' || (load.status === 'ready' && load.data.length === 0) ? <Note name={copy.t('none')} /> : null}
      {load.status === 'refused' ? <Fail name={refusalCopy(load.code).title || copy.t('refused')} /> : null}
      {load.status === 'error' ? (
        <Fail
          icon="refresh"
          name={copy.t('failed')}
          action={
            <Key variant="grey" onClick={load.retry}>
              {copy.t('retry')}
            </Key>
          }
        />
      ) : null}
      {load.status === 'ready' && load.data.length > 0 ? (
        <>
          <p className="app-pline" data-testid="status-modes-asof">
            {at ? `${copy.t('modesAsOf')} ${whenUtc(at)}` : copy.t('modesAsOfNone')}
          </p>
          <div data-testid="status-modes">
            <Rows label={copy.t('modesTitle')}>
              {load.data.map((row) => {
                const mode = knownMode(row.state);
                return (
                  <li key={row.symbol} data-testid={`status-mode-${row.symbol}`} data-state={row.state ?? 'none'}>
                    <Row
                      lead={<Icon name="trade" small />}
                      name={marketName(row.symbol)}
                      sub={
                        <>
                          {venueNote(row.symbol, shared)}
                          {mode
                            ? copy.t(`${mode}_effect` as CopyKey)
                            : row.state === null
                              ? copy.t('notReportedEffect')
                              : copy.t('undescribed')}
                          {row.maintenance ? (
                            <span data-testid={`status-maintenance-${row.symbol}`}>
                              {' '}
                              {copy.t('marketMaintenance')}{' '}
                              {row.maintenance.startsAt !== null
                                ? whenUtc(new Date(row.maintenance.startsAt).toISOString())
                                : copy.t('windowNotSet')}{' '}
                              {copy.t('windowTo')}{' '}
                              {row.maintenance.endsAt !== null
                                ? whenUtc(new Date(row.maintenance.endsAt).toISOString())
                                : copy.t('endNotSet')}
                            </span>
                          ) : null}
                        </>
                      }
                      trailing={
                        <StatusWord tone={mode ? (MODE_TONE[mode] ?? 'plain') : 'plain'}>
                          {mode ? copy.t(mode) : row.state === null ? copy.t('notReported') : row.state}
                        </StatusWord>
                      }
                    />
                  </li>
                );
              })}
            </Rows>
          </div>
        </>
      ) : null}
    </Panel>
  );
}

function Maintenance({ maintenance }: { maintenance: Loadable<MaintenanceWindow[]> }) {
  const copy = statusCopy.useCopy();
  return (
    <Panel title={copy.t('maintenanceTitle')} headingId="status-maintenance">
      {maintenance.status === 'loading' ? <Skel rows={1} label={copy.t('maintenanceLoading')} /> : null}
      {maintenance.status === 'refused' ? <Fail name={refusalCopy(maintenance.code).title || copy.t('refused')} /> : null}
      {maintenance.status === 'error' ? (
        <Fail
          icon="refresh"
          name={copy.t('maintenanceFailed')}
          action={
            <Key variant="grey" onClick={maintenance.retry}>
              {copy.t('retry')}
            </Key>
          }
        />
      ) : null}
      {maintenance.status === 'empty' || (maintenance.status === 'ready' && maintenance.data.length === 0) ? (
        <Note name={copy.t('maintenanceNone')} />
      ) : null}
      {maintenance.status === 'ready' && maintenance.data.length > 0 ? (
        <Rows label={copy.t('maintenanceTitle')}>
          {maintenance.data.map((window) => (
            <li key={window.id}>
              <Row
                lead={<Icon name="calendar" small />}
                name={window.title}
                sub={
                  <>
                    {window.startsAt ? whenUtc(window.startsAt) : copy.t('windowNotSet')} {copy.t('windowTo')}{' '}
                    {window.endsAt ? whenUtc(window.endsAt) : copy.t('endNotSet')}
                  </>
                }
              />
            </li>
          ))}
        </Rows>
      ) : null}
      <PFoot>
        <PanelLink href="/notice">{copy.t('noticesLink')}</PanelLink>
      </PFoot>
    </Panel>
  );
}
