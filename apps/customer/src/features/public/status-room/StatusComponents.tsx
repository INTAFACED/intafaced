import { useMemo, useState, type ReactNode } from 'react';
import {
  BigState,
  Figures,
  Icon,
  Key,
  Note,
  Notice,
  OnlyOn,
  Panel,
  PFoot,
  QuickActions,
  Row,
  Rows,
  Sheet,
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
import { navigate } from '../../../app/location';
import type { MaintenanceWindow, PublishedPostmortem, StatusPage } from '../status';
import { statusCopy } from '../status-copy';

/** A copy key built from a wire value; every one is in status-copy.ts. */
export const say = (t: ReturnType<typeof statusCopy.useCopy>['t'], key: string): string => (t as unknown as (k: string) => string)(key);
type T = ReturnType<typeof statusCopy.useCopy>['t'];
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

export const whenUtc = (instant: string) => `${instant.slice(0, 16).replace('T', ' ')} UTC`;

/** Days with a reading, and of those the days whose worst reading was working. Never a percentage: nothing samples on a clock. */
function daysUp(uptime: readonly { state: string | null }[]): { up: number; read: number } {
  const read = uptime.filter((day) => day.state !== null);
  return { up: read.filter((day) => day.state === 'operational').length, read: read.length };
}

/** The platform's days: a day is up when every component read that day was working. */
function platformDaysUp(components: readonly Component[]): { up: number; read: number } {
  const byDay = new Map<string, boolean>();
  for (const component of components)
    for (const day of component.uptime) {
      if (day.state === null) continue;
      byDay.set(day.date, (byDay.get(day.date) ?? true) && day.state === 'operational');
    }
  const days = [...byDay.values()];
  return { up: days.filter(Boolean).length, read: days.length };
}

export function StatusHero({
  load,
  maintenance,
  notices,
  onBadge,
}: {
  load: Loadable<StatusPage>;
  maintenance: Loadable<MaintenanceWindow[]>;
  notices: Loadable<readonly unknown[]>;
  onBadge: (() => void) | null;
}) {
  const copy = statusCopy.useCopy();
  if (load.status === 'loading') return <Skel rows={2} label={copy.t('componentsLoading')} />;
  if (load.status !== 'ready')
    return (
      <div className="app-c12">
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
      </div>
    );
  const page = load.data;
  const none = page.overall === 'none_defined';
  const open = page.incidents.filter((i) => i.resolvedAt === null).length;
  const up = platformDaysUp(page.components);
  const days = page.settings.uptimeDays;
  return (
    <section
      className="app-panel app-moneyhero app-feehero app-statushero"
      aria-label={copy.t('heroLabel')}
      data-testid={none ? undefined : 'status-overall'}
      data-state={none ? undefined : page.overall}
    >
      <div>
        <div className="app-balance__label">
          <span className="app-label app-t2">{copy.t('heroLabel')}</span>
        </div>
        {page.overall === 'none_defined' ? (
          <BigState icon="pulse" title={copy.t('notMeasured')} />
        ) : (
          <BigState icon={OVERALL_ICON[page.overall]} title={say(copy.t, `overall_${page.overall}`)} />
        )}
        <div className="app-balance__change">
          <span className="app-balance__when">
            {none ? (
              copy.t('noneWhen')
            ) : page.overall === 'no_data' ? (
              copy.t('overall_no_data_body')
            ) : (
              <>
                <span data-testid="status-asof">
                  {copy.t('pageAsOf')} {whenUtc(page.asOf)}
                </span>{' '}
                · {copy.t('fromLastReading')}
              </>
            )}
          </span>
        </div>
      </div>
      <div className="app-feehero__where">
        {none ? null : (
          <Figures
            label={copy.t('figuresLabel')}
            items={[
              {
                label: days === null ? copy.t('figUpUnset') : copy.t('figUp', { days: String(days) }),
                value: days === null || up.read === 0 ? copy.t('upUnset') : copy.t('upDays', { up: String(up.up), days: String(up.read) }),
              },
              { label: copy.t('figOpenIncidents'), value: String(open) },
              { label: copy.t('figNextMaintenance'), value: nextWindow(maintenance, copy.t) },
              {
                label: copy.t('figNotices'),
                value: notices.status === 'ready' ? String(notices.data.length) : notices.status === 'empty' ? '0' : copy.t('nextNotRead'),
              },
            ]}
          />
        )}
      </div>
      <div className="app-feehero__actions">
        <div className="app-moneyhero__keys app-only-p">
          <Key variant="lime" href="#subscribe" onPress={() => jump('subscribe')}>
            <Icon name="mail" small />
            {copy.t('actEmailsLong')}
          </Key>
          <Key variant="grey" href="#notices" onPress={() => jump('notices')}>
            <Icon name="bell" small />
            {copy.t('actNotices')}
          </Key>
        </div>
        <OnlyOn on="laptop">
          <QuickActions
            bare
            label={copy.t('actions')}
            actions={[
              { id: 'emails', label: copy.t('actEmails'), icon: 'mail', href: '#subscribe', onPress: () => jump('subscribe') },
              { id: 'notices', label: copy.t('actNotices'), icon: 'bell', href: '#notices', onPress: () => jump('notices') },
              { id: 'feed', label: copy.t('actFeed'), icon: 'code', href: '/status?at=api', onPress: () => navigate('/status?at=api') },
              ...(onBadge ? [{ id: 'badge' as const, label: copy.t('actBadge'), icon: 'copy' as const, onPress: onBadge }] : []),
            ]}
          />
        </OnlyOn>
      </div>
    </section>
  );
}

function jump(id: string) {
  const at = document.getElementById(id);
  at?.scrollIntoView({ block: 'start' });
  at?.querySelector<HTMLElement>('input, button, a')?.focus({ preventScroll: true });
}

function nextWindow(maintenance: Loadable<MaintenanceWindow[]>, t: T): string {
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
  const ready = load.status === 'ready' && load.data.overall !== 'none_defined' ? load.data : null;
  return (
    <Panel
      title={copy.t('componentsTitle')}
      count={ready ? copy.t('componentsCount', { n: String(ready.components.length) }) : undefined}
      action={ready ? <span className="app-label app-t3 app-only-laptop">{copy.t('componentsWhite')}</span> : undefined}
      headingId="status-components"
    >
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
      {page.settings.uptimeDays === null ? (
        <PFoot>
          <span data-testid="status-uptime-unset">{copy.t('uptimeUnset')}</span>
        </PFoot>
      ) : null}
    </>
  );
}

function groups(rows: readonly Component[]): [string | null, Component[]][] {
  const out = new Map<string | null, Component[]>();
  for (const row of rows) out.set(row.group, [...(out.get(row.group) ?? []), row]);
  return [...out.entries()];
}

function basisOf(row: Component, t: T): ReactNode {
  return (
    <>
      {row.basis === 'reading' && row.reading ? (
        <>
          {t('basis_reading')} {row.reading.source} {t('readingAt')} {whenUtc(row.reading.observedAt)}
        </>
      ) : (
        say(t, `basis_${row.basis}`)
      )}
      {row.source ? (
        <>
          {' '}
          · {t('outsideSource')}: {row.source}
        </>
      ) : null}
    </>
  );
}

/** What a component's row opens: its state and where that state comes from (a reading, a notice, or none). */
export function ComponentDetail({ row, uptimeDays }: { row: Component; uptimeDays: number | null }) {
  const copy = statusCopy.useCopy();
  return (
    <>
      <Rows>
        <li data-testid="status-component-detail">
          <Row
            lead={<Icon name="pulse" small />}
            name={<StatusWord tone={STATE_TONE[row.state]}>{say(copy.t, `state_${row.state}`)}</StatusWord>}
            sub={basisOf(row, copy.t)}
          />
        </li>
      </Rows>
      {uptimeDays === null ? null : <p className="app-pline">{copy.t('uptimeNote')}</p>}
    </>
  );
}

function ComponentRow({ row, uptimeDays }: { row: Component; uptimeDays: number | null }) {
  const copy = statusCopy.useCopy();
  const [open, setOpen] = useState(false);
  const days =
    uptimeDays === null
      ? []
      : row.uptime.map((day) => ({
          key: day.date,
          mark: day.state ? DAY_MARK[day.state] : ('none' as const),
          state: day.state ?? 'empty',
          title: `${day.date}: ${day.state ? say(copy.t, `state_${day.state}`) : copy.t('uptimeEmptyDay')}`,
        }));
  const up = daysUp(row.uptime);
  const state = <StatusWord tone={STATE_TONE[row.state]}>{say(copy.t, `state_${row.state}`)}</StatusWord>;
  return (
    <UptimeRow
      testId={`status-component-${row.id}`}
      dataState={row.state}
      stripTestId={uptimeDays === null ? undefined : `status-uptime-${row.id}`}
      name={row.name}
      onPress={() => setOpen(true)}
      pressLabel={copy.t('detailsOf', { name: row.name })}
      state={
        <>
          {state}
          {open ? (
            <Sheet title={row.name} test={false} onClose={() => setOpen(false)}>
              <ComponentDetail row={row} uptimeDays={uptimeDays} />
            </Sheet>
          ) : null}
        </>
      }
      days={days}
      label={`${copy.t('uptimeLabel')}: ${row.name}`}
      from={`${days.length} ${copy.t('daysAgo')}`}
      fromPhone={days.length > PHONE_DAYS ? `${PHONE_DAYS} ${copy.t('daysAgo')}` : undefined}
      summary={up.read > 0 ? copy.t('stripUp', { up: String(up.up), days: String(up.read) }) : undefined}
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
  const anyOpen = page.incidents.some((i) => i.resolvedAt === null);
  return (
    <Panel title={anyOpen ? copy.t('incidentsTitle') : copy.t('pastIncidentsTitle')} headingId="status-incidents" testId="status-incidents">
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
  const updates = [...incident.updates].reverse();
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
                {incident.impact ? `${say(copy.t, `impact_${incident.impact}`)} · ` : null}
                {copy.t('incidentAffects')}: {affected.length ? affected.join(', ') : copy.t('incidentNoComponent')}
              </>
            }
            trailing={
              <StatusWord tone={incident.resolvedAt ? 'done' : 'waiting'}>
                {incident.resolvedAt ? copy.t('incidentResolved') : copy.t('incidentOpen')}
              </StatusWord>
            }
          />
        </li>
      </Rows>
      <Timeline
        testId="status-timeline"
        items={updates.map((update, i) => ({
          key: update.id,
          word: update.resolves ? copy.t('incidentResolved') : i === updates.length - 1 ? copy.t('incidentFound') : copy.t('update'),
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
