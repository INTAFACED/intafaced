import { useMemo, useRef, useState } from 'react';
import { useFocusStep } from '../../../shared/focus-step';
import { AppScope } from '../../../shared/app-system';
import {
  Coin,
  Column,
  PageHead,
  Fail,
  Icon,
  Key,
  Note,
  Panel,
  PanelLink,
  Row,
  Rows,
  Sheet,
  Skel,
  StatusWord,
  ToolsPage,
  type IconName,
  OnlyOn,
  useAppProduct,
} from '@intafaced/ui/app';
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
import { StatusComponents, StatusHero, StatusIncidents, jump, whenUtc } from './StatusComponents';
import { feedNotices, maintenancePhase, readNotices, type Notice } from '../notices-api';
import { StatusBadgeShare } from './StatusBadgeShare';
import { StatusSubscribe, useStatusEmails } from './StatusSubscribe';
import { DevelopersRoutes, ServiceStatusPart } from '../../developers';
import { useProduct } from '../../../shared/product';
import { NoticesPart } from '../notices/NoticesPart';
import { StatusLinkPart, statusPart, type StatusPart } from './StatusLinkPart';
import { StatusDeskFrame, StatusVerdict } from './StatusDesk';

export type StatusRoomPart = StatusPart | 'api' | 'notices';

export function statusRoomPart(search: string): StatusRoomPart | undefined {
  return new URLSearchParams(search).get('at') === 'api' ? 'api' : statusPart(search);
}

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
  const product = useProduct();
  if (at === 'api' && product !== 'phone') return <DevelopersRoutes path="/developers/status" search="" />;
  return <StatusBoard at={at} noticeId={noticeId} />;
}

function StatusBoard({ at, noticeId }: { at?: StatusRoomPart; noticeId?: string }) {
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
  const noticesSource = useMemo(
    () =>
      env.poller.source<Notice[]>(
        'public-status-notices',
        async (signal) => {
          const read = await readNotices(env.api, signal);
          return read.ok ? { ok: true, data: feedNotices(read.data) } : read;
        },
        { intervalMs: 60_000 },
      ),
    [env],
  );
  const notices = useSource(noticesSource);
  const [badge, setBadge] = useState(false);
  const ready = page.status === 'ready' ? page.data : null;
  const measured = ready !== null && ready.overall !== 'none_defined';
  const emails = useStatusEmails();
  const session = env.userId !== null;
  const asOf = measured ? `${copy.t('pageAsOf')} ${whenUtc(ready.asOf)} · ${copy.t('readEvery')}` : undefined;
  const onBadge = measured ? () => setBadge(true) : null;
  const onEmails = ready && emails.open ? () => jump('subscribe') : null;
  const desktop = useAppProduct() === 'desktop';
  const partShown =
    at === 'api' ? (
      <ServiceStatusPart headingRef={part} />
    ) : at === 'notices' ? (
      <NoticesPart id={noticeId} headingRef={part} />
    ) : at ? (
      <StatusLinkPart at={at} headingRef={part} />
    ) : null;
  const share =
    badge && ready ? (
      <div data-testid="status-share">
        <Sheet title={copy.t('shareTitle')} test={false} onClose={() => setBadge(false)}>
          <StatusBadgeShare components={ready.components} />
        </Sheet>
      </div>
    ) : null;
  if (desktop)
    return (
      <StatusDeskFrame
        side={
          <>
            {ready ? <StatusIncidents page={ready} postmortems={postmortems} /> : null}
            <Maintenance maintenance={maintenance} />
            {at === 'notices' ? null : <Notices notices={notices} />}
            {ready ? <StatusSubscribe components={ready.components} emails={emails} /> : null}
          </>
        }
      >
        <StatusVerdict load={page} maintenance={maintenance} notices={notices} onBadge={onBadge} onEmails={onEmails} />
        {partShown ? <div className="status-part">{partShown}</div> : null}
        <StatusComponents load={page} />
        <MarketModes load={load} />
        {share}
      </StatusDeskFrame>
    );
  return (
    <AppScope label={copy.t('title')}>
      <div data-room="status">
        <ToolsPage label={copy.t('title')}>
          {session ? (
            <PageHead title={copy.t('title')} words={copy.t('lead')} aside={asOf} />
          ) : (
            <div className="app-c12 app-pagehead">
              <h1 className="app-title">{copy.t('title')}</h1>
              <OnlyOn on="desktop">
                <span className="app-label app-t2">{copy.t('lead')}</span>
              </OnlyOn>
              {asOf === undefined ? null : (
                <OnlyOn on="desktop">
                  <span className="app-label app-t3">{asOf}</span>
                </OnlyOn>
              )}
            </div>
          )}
          {partShown}
          <StatusHero load={page} maintenance={maintenance} notices={notices} onBadge={onBadge} onEmails={onEmails} />
          <Column span={8}>
            <StatusComponents load={page} />
            <MarketModes load={load} />
          </Column>
          <Column span={4}>
            {ready ? <StatusSubscribe components={ready.components} emails={emails} /> : null}
            <Maintenance maintenance={maintenance} />
            {at === 'notices' ? null : <Notices notices={notices} />}
            {ready ? <StatusIncidents page={ready} postmortems={postmortems} /> : null}
          </Column>
          {share}
        </ToolsPage>
      </div>
    </AppScope>
  );
}

const baseOf = (symbol: string) => symbol.split(/[-/]/)[0] ?? symbol;

function MarketModes({ load }: { load: Loadable<MarketMode[]> }) {
  const copy = statusCopy.useCopy();
  const at = load.status === 'ready' && load.data.length > 0 ? modesAsOf(load.data) : null;
  const shared = sharedNames(load.status === 'ready' ? load.data.map((row) => row.symbol) : []);
  const shown = load.status === 'ready' && load.data.length > 0;
  return (
    <Panel
      title={copy.t('modesTitle')}
      count={copy.t('modesCount')}
      countSaid={false}
      headingId="status-modes"
      action={
        shown ? (
          <span className="app-label app-t3" data-testid="status-modes-asof">
            {at ? <time dateTime={at}>{`${copy.t('modesAsOf')} ${whenUtc(at)}`}</time> : copy.t('modesAsOfNone')}
          </span>
        ) : undefined
      }
    >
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
        <div className="app-modes" data-testid="status-modes">
          <OnlyOn on="desktop">
            <div className="app-modes__head" aria-hidden="true">
              <span>{copy.t('colMarket')}</span>
              <span>{copy.t('colMode')}</span>
              <span>{copy.t('colEffect')}</span>
            </div>
          </OnlyOn>
          <ul className="app-rows" aria-label={copy.t('modesTitle')}>
            {load.data.map((row) => {
              const mode = knownMode(row.state);
              return (
                <li key={row.symbol} className="app-modes__row" data-testid={`status-mode-${row.symbol}`} data-state={row.state ?? 'none'}>
                  <span className="app-modes__market">
                    <Coin asset={baseOf(row.symbol)} />
                    <span className="app-row__name">{marketName(row.symbol)}</span>
                  </span>
                  <span className="app-modes__mode">
                    <StatusWord tone={mode ? (MODE_TONE[mode] ?? 'plain') : 'plain'}>
                      {mode ? copy.t(mode) : row.state === null ? copy.t('notReported') : row.state}
                    </StatusWord>
                  </span>
                  <span className="app-modes__effect">
                    {venueNote(row.symbol, shared)}
                    {mode ? copy.t(`${mode}_effect` as const) : row.state === null ? copy.t('notReportedEffect') : copy.t('undescribed')}
                    {row.maintenance ? (
                      <span data-testid={`status-maintenance-${row.symbol}`}>
                        {' '}
                        {copy.t('marketMaintenance')}{' '}
                        {row.maintenance.startsAt !== null
                          ? whenUtc(new Date(row.maintenance.startsAt).toISOString())
                          : copy.t('windowNotSet')}{' '}
                        {copy.t('windowTo')}{' '}
                        {row.maintenance.endsAt !== null ? whenUtc(new Date(row.maintenance.endsAt).toISOString()) : copy.t('endNotSet')}
                      </span>
                    ) : null}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </Panel>
  );
}

const endOf = (start: string | null, end: string) =>
  start !== null && start.slice(0, 10) === end.slice(0, 10) ? `${end.slice(11, 16)} UTC` : whenUtc(end);

const PHASE_TONE = { scheduled: 'plain', in_progress: 'waiting', completed: 'done', end_unset: 'waiting', time_unset: 'plain' } as const;

function Maintenance({ maintenance }: { maintenance: Loadable<MaintenanceWindow[]> }) {
  const copy = statusCopy.useCopy();
  const now = Date.now();
  return (
    <Panel surface="ledger" title={copy.t('maintenanceTitle')} headingId="status-maintenance">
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
          {maintenance.data.map((window) => {
            const phase = maintenancePhase({ kind: 'maintenance', startsAt: window.startsAt, endsAt: window.endsAt }, now);
            return (
              <li key={window.id}>
                <Row
                  lead={<Icon name="calendar" small />}
                  name={window.title}
                  sub={
                    <>
                      {window.startsAt ? whenUtc(window.startsAt) : copy.t('windowNotSet')} {copy.t('windowTo')}{' '}
                      {window.endsAt ? endOf(window.startsAt, window.endsAt) : copy.t('endNotSet')}
                    </>
                  }
                  trailing={phase ? <StatusWord tone={PHASE_TONE[phase]}>{copy.t(`phase_${phase}` as const)}</StatusWord> : undefined}
                />
              </li>
            );
          })}
        </Rows>
      ) : null}
    </Panel>
  );
}

const NOTICE_ICON: Record<Notice['kind'], IconName> = {
  announcement: 'bell',
  maintenance: 'calendar',
  incident: 'alert',
  changelog: 'code',
  fee_change: 'fees',
};
const NOTICES_SHOWN = 3;
const dayOf = (instant: string | null) => (instant ? instant.slice(0, 10) : null);

function Notices({ notices }: { notices: Loadable<Notice[]> }) {
  const copy = statusCopy.useCopy();
  return (
    <Panel
      surface="ledger"
      title={copy.t('noticesTitle')}
      headingId="status-notices-latest"
      id="notices"
      testId="status-notices-latest"
      action={<PanelLink href="/notice">{copy.t('noticesAll')}</PanelLink>}
    >
      {notices.status === 'loading' ? <Skel rows={2} label={copy.t('noticesLoading')} /> : null}
      {notices.status === 'refused' ? <Fail name={refusalCopy(notices.code).title || copy.t('noticesFailed')} /> : null}
      {notices.status === 'error' ? (
        <Fail
          icon="refresh"
          name={copy.t('noticesFailed')}
          action={
            <Key variant="grey" onClick={notices.retry}>
              {copy.t('retry')}
            </Key>
          }
        />
      ) : null}
      {notices.status === 'empty' || (notices.status === 'ready' && notices.data.length === 0) ? (
        <Note name={copy.t('noticesNone')} />
      ) : null}
      {notices.status === 'ready' && notices.data.length > 0 ? (
        <Rows label={copy.t('noticesTitle')}>
          {notices.data.slice(0, NOTICES_SHOWN).map((notice) => (
            <li key={notice.id}>
              <Row
                lead={<Icon name={NOTICE_ICON[notice.kind]} small />}
                name={notice.title}
                sub={[copy.t(`kind_${notice.kind}` as const), notice.category?.name, dayOf(notice.publishedAt)].filter(Boolean).join(' · ')}
                href={`/notice/${notice.id}`}
                chevron
              />
            </li>
          ))}
        </Rows>
      ) : null}
    </Panel>
  );
}
