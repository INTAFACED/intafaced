import { useMemo } from 'react';
import {
  BigState,
  Figures,
  Icon,
  Key,
  Note,
  Notice,
  Panel,
  PFoot,
  Row,
  Rows,
  Skel,
  StatusWord,
  Timeline,
  UptimeRow,
  UptimeRows,
  type IconName,
  type UptimeMark,
} from '@intafaced/ui/app';
import { refusalCopy } from '../../../data';
import type { Loadable } from '../../../data/types';
import type { MaintenanceWindow, PublishedPostmortem, StatusPage } from '../status';
import { statusCopy } from '../status-copy';

type CopyKey = Parameters<ReturnType<typeof statusCopy.useCopy>['t']>[0];
type Component = StatusPage['components'][number];
type Incident = StatusPage['incidents'][number];
type State = Component['state'];
const STATE_TONE: Record<State, 'done' | 'waiting' | 'plain'> = {
  operational: 'done',
  degraded: 'waiting',
  maintenance: 'waiting',
  partial_outage: 'plain',
  major_outage: 'plain',
  no_data: 'plain',
};

const DAY_MARK: Record<State, UptimeMark> = {
  operational: 'up',
  degraded: 'part',
  maintenance: 'part',
  partial_outage: 'down',
  major_outage: 'down',
  no_data: 'none',
};

const OVERALL_ICON: Record<Exclude<StatusPage['overall'], 'none_defined'>, IconName> = {
  operational: 'check',
  degraded: 'alert',
  partial_outage: 'alert',
  major_outage: 'alert',
  maintenance: 'calendar',
  no_data: 'pulse',
};
const PHONE_DAYS = 60;

const whenUtc = (instant: string) => `${instant.slice(0, 16).replace('T', ' ')} UTC`;
export function StatusHero({ load, maintenance }: { load: Loadable<StatusPage>; maintenance: Loadable<MaintenanceWindow[]> }) {
  const copy = statusCopy.useCopy();
  if (load.status === 'loading') return <Skel rows={2} label={copy.t('componentsLoading')} />;
  if (load.status !== 'ready')
    return (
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
    );
  const page = load.data;
  if (page.overall === 'none_defined')
    return (
      <section className="app-balance" aria-label={copy.t('title')}>
        <BigState icon="pulse" title={copy.t('notMeasured')} />
        <div className="app-balance__change">
          <span className="app-balance__when">{copy.t('noneWhen')}</span>
        </div>
      </section>
    );
  const open = page.incidents.filter((i) => i.resolvedAt === null).length;
  return (
    <>
      <section className="app-balance" aria-label={copy.t('title')} role="status" data-testid="status-overall" data-state={page.overall}>
        <BigState icon={OVERALL_ICON[page.overall]} title={copy.t(`overall_${page.overall}` as CopyKey)} />
        <div className="app-balance__change">
          <span className="app-balance__when">
            {page.overall === 'no_data' ? copy.t('overall_no_data_body') : `${copy.t('pageAsOf')} ${whenUtc(page.asOf)}`}
          </span>
        </div>
      </section>
      <Panel label={copy.t('figuresLabel')}>
        <Figures
          items={[
            { label: copy.t('figOpenIncidents'), value: String(open) },
            { label: copy.t('figComponents'), value: String(page.components.length) },
            { label: copy.t('figNextMaintenance'), value: nextWindow(maintenance, copy.t) },
          ]}
        />
      </Panel>
    </>
  );
}

function nextWindow(maintenance: Loadable<MaintenanceWindow[]>, t: ReturnType<typeof statusCopy.useCopy>['t']): string {
  if (maintenance.status === 'empty') return t('nextNone');
  if (maintenance.status !== 'ready') return t('nextNotRead');
  const now = Date.now();
  const next = maintenance.data
    .map((w) => w.startsAt)
    .filter((at): at is string => at !== null && Date.parse(at) >= now)
    .sort()[0];
  return next ? whenUtc(next) : t('nextNone');
}
export function StatusComponents({ load }: { load: Loadable<StatusPage> }) {
  const copy = statusCopy.useCopy();
  return (
    <Panel title={copy.t('componentsTitle')} headingId="status-components">
      <div data-testid="status-components">
        {load.status === 'loading' ? <Skel rows={3} label={copy.t('componentsLoading')} /> : null}
        {load.status !== 'loading' && load.status !== 'ready' ? (
          <Rows>
            <li>
              <Row lead={<Icon name="alert" small />} name={copy.t('componentsHidden')} sub={copy.t('componentsHiddenSub')} />
            </li>
          </Rows>
        ) : null}
        {load.status === 'ready' ? <ComponentList page={load.data} /> : null}
      </div>
    </Panel>
  );
}

function ComponentList({ page }: { page: StatusPage }) {
  const copy = statusCopy.useCopy();
  if (page.overall === 'none_defined')
    return (
      <div role="status" data-testid="status-components-none">
        <Note name={copy.t('componentsNone')} />
      </div>
    );
  const grouped = groups(page.components);
  return (
    <>
      <p className="app-pline" data-testid="status-asof">
        {copy.t('pageAsOf')} <time dateTime={page.asOf}>{whenUtc(page.asOf)}</time>
      </p>
      {grouped.map(([group, rows]) => (
        <div key={group ?? ''}>
          {group !== null || grouped.length > 1 ? <h3 className="app-pline">{group ?? copy.t('ungrouped')}</h3> : null}
          <UptimeRows label={group ?? copy.t('componentsTitle')}>
            {rows.map((row) => (
              <ComponentRow key={row.id} row={row} uptimeDays={page.settings.uptimeDays} />
            ))}
          </UptimeRows>
        </div>
      ))}
      <PFoot>
        {page.settings.uptimeDays === null ? (
          <span data-testid="status-uptime-unset">{copy.t('uptimeUnset')}</span>
        ) : (
          <span>{copy.t('uptimeNote')}</span>
        )}
      </PFoot>
    </>
  );
}

function groups(rows: readonly Component[]): [string | null, Component[]][] {
  const out = new Map<string | null, Component[]>();
  for (const row of rows) out.set(row.group, [...(out.get(row.group) ?? []), row]);
  return [...out.entries()];
}

function ComponentRow({ row, uptimeDays }: { row: Component; uptimeDays: number | null }) {
  const copy = statusCopy.useCopy();
  const days =
    uptimeDays === null
      ? []
      : row.uptime.map((day) => ({
          key: day.date,
          mark: day.state ? DAY_MARK[day.state] : ('none' as const),
          state: day.state ?? 'empty',
          title: `${day.date}: ${day.state ? copy.t(`state_${day.state}` as CopyKey) : copy.t('uptimeEmptyDay')}`,
        }));
  return (
    <UptimeRow
      testId={`status-component-${row.id}`}
      dataState={row.state}
      stripTestId={uptimeDays === null ? undefined : `status-uptime-${row.id}`}
      name={row.name}
      state={<StatusWord tone={STATE_TONE[row.state]}>{copy.t(`state_${row.state}` as CopyKey)}</StatusWord>}
      sub={
        <>
          {row.basis === 'reading' && row.reading ? (
            <>
              {copy.t('basis_reading')} {row.reading.source} {copy.t('readingAt')} {whenUtc(row.reading.observedAt)}
            </>
          ) : (
            copy.t(`basis_${row.basis}` as CopyKey)
          )}
          {row.source ? (
            <>
              {' '}
              · {copy.t('outsideSource')}: {row.source}
            </>
          ) : null}
        </>
      }
      days={days}
      label={`${copy.t('uptimeLabel')}: ${row.name}`}
      from={`${days.length} ${copy.t('daysAgo')}`}
      fromPhone={days.length > PHONE_DAYS ? `${PHONE_DAYS} ${copy.t('daysAgo')}` : undefined}
      to={copy.t('today')}
    />
  );
}
export function StatusIncidents({ page, postmortems }: { page: StatusPage; postmortems: Loadable<PublishedPostmortem[]> }) {
  const copy = statusCopy.useCopy();
  const postmortemOf = useMemo(
    () => new Map(postmortems.status === 'ready' ? postmortems.data.map((p) => [p.incidentId, p] as const) : []),
    [postmortems],
  );
  return (
    <Panel title={copy.t('incidentsTitle')} headingId="status-incidents" testId="status-incidents">
      {page.incidents.length === 0 ? <Note name={copy.t('incidentsNone')} /> : null}
      {page.incidents.some((i) => i.resolvedAt !== null) && (postmortems.status === 'error' || postmortems.status === 'refused') ? (
        <p className="app-pline" role="status" data-testid="status-postmortems-failed">
          {postmortems.status === 'refused'
            ? refusalCopy(postmortems.code).title || copy.t('postmortemsFailed')
            : copy.t('postmortemsFailed')}
        </p>
      ) : null}
      {page.incidents.map((incident) => (
        <IncidentCard key={incident.id} incident={incident} names={page.components} postmortem={postmortemOf.get(incident.id) ?? null} />
      ))}
    </Panel>
  );
}

function IncidentCard({
  incident,
  names,
  postmortem,
}: {
  incident: Incident;
  names: readonly Component[];
  postmortem: PublishedPostmortem | null;
}) {
  const copy = statusCopy.useCopy();
  const affected = incident.components.map((id) => names.find((c) => c.id === id)?.name ?? id);
  return (
    <article id={`incident-${incident.id}`} data-testid={`status-incident-${incident.id}`}>
      <Rows>
        <li>
          <Row
            lead={<Icon name="pulse" small />}
            name={
              <span role="heading" aria-level={3}>
                {incident.title}
              </span>
            }
            sub={
              <>
                {incident.resolvedAt ? `${copy.t('incidentResolved')} ${whenUtc(incident.resolvedAt)}` : copy.t('incidentOpen')}
                {incident.impact ? ` · ${copy.t(`impact_${incident.impact}` as CopyKey)}` : null} · {copy.t('incidentAffects')}:{' '}
                {affected.length ? affected.join(', ') : copy.t('incidentNoComponent')}
              </>
            }
          />
        </li>
      </Rows>
      <Timeline
        testId="status-timeline"
        items={[...incident.updates].reverse().map((update) => ({
          key: update.id,
          word: update.resolves ? copy.t('incidentResolved') : copy.t('update'),
          when: whenUtc(update.publishedAt),
          body: update.body,
        }))}
      />
      {postmortem ? (
        <section data-testid={`status-postmortem-${incident.id}`} aria-label={copy.t('postmortemTitle')}>
          <h4 className="app-pline">{copy.t('postmortemTitle')}</h4>
          <p className="app-pline">
            {copy.t('postmortemPublished')} {whenUtc(postmortem.publishedAt)}
          </p>
          <p className="app-pline" style={{ whiteSpace: 'pre-wrap' }}>
            {postmortem.body}
          </p>
        </section>
      ) : null}
    </article>
  );
}
