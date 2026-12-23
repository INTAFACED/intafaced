import type { ReactNode } from 'react';
import { Icon, Key, Notice, Skel, Stats, Workspace, type Stat } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/help.css';
import { refusalCopy } from '../../../data';
import type { Loadable } from '../../../data/types';
import type { MaintenanceWindow, StatusPage } from '../status';
import { statusCopy } from '../status-copy';
import { OVERALL_ICON, jump, nextWindow, platformDaysUp, whenUtc } from './StatusComponents';
import { statusDeskCopy } from './status-desk-copy';

export function StatusDeskFrame({ side, children }: { side: ReactNode; children: ReactNode }) {
  const copy = statusCopy.useCopy();
  const desk = statusDeskCopy.useCopy();
  return (
    <div data-system="app" className="app-shell app-scope status-desk" data-room="status" aria-label={copy.t('title')}>
      <Workspace side={side} sideLabel={desk.t('side')}>
        {children}
      </Workspace>
    </div>
  );
}

export function StatusVerdict({
  load,
  maintenance,
  notices,
  onBadge,
  onEmails,
}: {
  load: Loadable<StatusPage>;
  maintenance: Loadable<MaintenanceWindow[]>;
  notices: Loadable<readonly unknown[]>;
  onBadge: (() => void) | null;
  onEmails: (() => void) | null;
}) {
  const copy = statusCopy.useCopy();
  const page = load.status === 'ready' ? load.data : null;
  const overall = page === null || page.overall === 'none_defined' ? null : page.overall;
  const open = page ? page.incidents.filter((incident) => incident.resolvedAt === null).length : 0;
  const up = page ? platformDaysUp(page.components) : { up: 0, read: 0 };
  const days = page ? page.settings.uptimeDays : null;
  const figures: Stat[] = [
    ...(days === null
      ? []
      : [
          {
            key: 'up',
            label: copy.t('figUp', { days: String(days) }),
            value: up.read === 0 ? copy.t('upNone') : copy.t('upDays', { up: String(up.up), days: String(up.read) }),
          },
        ]),
    { key: 'open', label: copy.t('figOpenIncidents'), value: String(open), trend: open > 0 ? 'loss' : undefined },
    { key: 'next', label: copy.t('figNextMaintenance'), value: nextWindow(maintenance, copy.t) },
    {
      key: 'notices',
      label: copy.t('figNotices'),
      value: notices.status === 'ready' ? String(notices.data.length) : notices.status === 'empty' ? '0' : copy.t('nextNotRead'),
    },
  ];
  return (
    <section
      className="status-verdict"
      aria-label={copy.t('heroLabel')}
      data-testid={overall ? 'status-overall' : undefined}
      data-state={overall ?? undefined}
    >
      <header className="status-verdict__head">
        <h1 className="app-title">{copy.t('title')}</h1>
        <span className="status-verdict__lead">{copy.t('lead')}</span>
        <nav className="status-verdict__acts" aria-label={copy.t('actions')}>
          {onEmails ? (
            <a
              href="#subscribe"
              onClick={(event) => {
                event.preventDefault();
                onEmails();
              }}
            >
              <Icon name="mail" small />
              {copy.t('actEmails')}
            </a>
          ) : null}
          <a
            href="#notices"
            onClick={(event) => {
              event.preventDefault();
              jump('notices');
            }}
          >
            <Icon name="bell" small />
            {copy.t('actNotices')}
          </a>
          <a href="/status?at=api">
            <Icon name="code" small />
            {copy.t('actFeed')}
          </a>
          {onBadge ? (
            <Key variant="quiet" onClick={onBadge}>
              <Icon name="copy" small />
              {copy.t('actBadge')}
            </Key>
          ) : null}
        </nav>
      </header>
      {load.status === 'loading' ? <Skel rows={2} label={copy.t('componentsLoading')} /> : null}
      {load.status !== 'loading' && load.status !== 'ready' ? (
        <Notice
          icon="refresh"
          role="alert"
          name={load.status === 'refused' ? refusalCopy(load.code).title || copy.t('componentsFailed') : copy.t('componentsFailed')}
          action={
            load.status === 'error' ? (
              <Key variant="grey" onClick={load.retry}>
                {copy.t('retry')}
              </Key>
            ) : undefined
          }
        />
      ) : null}
      {page && overall ? (
        <div className="status-verdict__now" data-overall={overall}>
          <p className="status-verdict__word">
            <Icon name={OVERALL_ICON[overall]} small />
            <strong>{copy.t(`overall_${overall}` as const)}</strong>
          </p>
          <p className="status-verdict__when">
            <time dateTime={page.asOf} data-testid="status-asof">
              {`${copy.t('pageAsOf')} ${whenUtc(page.asOf)}`}
            </time>
            {` · ${copy.t('readEvery')}`}
            {overall === 'no_data' && <> · {copy.t('overall_no_data_body')}</>}
          </p>
        </div>
      ) : null}
      {overall ? (
        <div className="status-verdict__figs">
          <Stats items={figures} label={copy.t('figuresLabel')} />
        </div>
      ) : null}
    </section>
  );
}
