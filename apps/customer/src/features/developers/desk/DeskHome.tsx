import type { ReactNode } from 'react';
import type { ApiKeyCallsOutput, ApiKeyRecord } from '@intafaced/contracts/api-keys';
import { IDENTITY_DEVELOPER_KEYS_CALLS } from '@intafaced/contracts/identity-developer-keys-procedures';
import type { KeyUsageOutput } from '@intafaced/contracts/api-rate-limits';
import { LATEST_API_VERSION } from '@intafaced/contracts/api-versions';
import { Icon, Key, Pane, PaneEmpty, PaneRow, Skel, Stats, StatusWord, type Stat } from '@intafaced/ui/app';
import { readChangelog, readStatusFeed, readUpcomingChanges, STATUS_COMPONENT_IDS } from '../../../shared/notify-reads';
import { NO_FIGURE } from '../../../shared/money';
import { RefusalReference } from '../../../shared/refusal-reference';
import { readServerClock } from '../../../shared/server-clock';
import { isTestBuild } from '../../../shared/test-build';
import { readKeyUsage } from '../../account';
import { useSession } from '../../session';
import { ALL_SECTIONS } from '../DevelopersRail';
import { developersCopy } from '../developers-copy';
import { homeCopy, type HomeT } from '../developers-home-copy';
import { liveCopy } from '../developers-live-copy';
import { readStreamTiming } from '../developers-streams';
import { shortDay, utcToday } from '../home-format';
import { readSandboxes } from '../sandbox/sandbox-api';
import { readRateTiers } from '../rate-limits/rate-limits-api';
import type { KeysRead } from '../HomeAccount';
import { useRead, type Read } from '../use-read';
import { DeskHead, liveOf, useLiveKeys } from './DevDesk';
import { OrderSample } from './DeskSide';
import { deskCopy } from './desk-copy';
import { ERROR_COUNT, ROUTE_COUNT, STREAM_COUNT } from './desk-model';
import { num as figure } from '../../../data/figures';

const RECENT = 12;
const BREAKING = 5;
const SIGN_IN = '/login?next=%2Fdevelopers';

type Activity = { key: ApiKeyRecord; calls: ApiKeyCallsOutput | null; usage: KeyUsageOutput | null };

function mayDo(key: ApiKeyRecord, t: HomeT): string {
  if (key.kind === 'agent') return t('keyAgent');
  if (key.mode === 'sandbox') return t('keySandbox');
  if (key.scopes.every((scope) => scope.endsWith(':read'))) return t('keyReadOnly');
  if (key.scopes.includes('trade:write')) return t(key.scopes.includes('trade:read') ? 'keyTradeRead' : 'keyTrade');
  return t('keyPermissions', { count: key.scopes.length });
}

function useActivity(live: readonly ApiKeyRecord[]): Read<Activity[]> {
  const { api } = useSession();
  const { read } = useRead(
    async (signal) => {
      const today = utcToday();
      const data = await Promise.all(
        live.map(async (key) => {
          const [calls, usage] = await Promise.all([
            api.call(IDENTITY_DEVELOPER_KEYS_CALLS, { keyId: key.id, limit: RECENT, from: today, to: today }, { signal }),
            readKeyUsage(api, key.id, signal),
          ]);
          return { key, calls: calls.ok ? calls.data : null, usage: usage.ok ? usage.data : null };
        }),
      );
      return { ok: true as const, data };
    },
    [api, 'activity', live.map((key) => key.id).join(',')],
  );
  return read;
}

const num = (value: number) => figure.count(value);

function KeyRow({ apiKey, activity }: { apiKey: ApiKeyRecord; activity: Read<Activity[]> }) {
  const { t: home } = homeCopy.useCopy();
  const { t } = deskCopy.useCopy();
  const row = activity.status === 'ready' ? activity.data.find((entry) => entry.key.id === apiKey.id) : undefined;
  const loading = activity.status === 'loading';
  const used = row?.calls ? row.calls.total : null;
  const usage = row?.usage ?? null;
  return (
    <tr data-key-state={used !== null && used > 0 ? 'in-use' : apiKey.lastUsedAt ? 'idle' : 'unused'}>
      <th scope="row">
        <a href={`/uc/safe/api-keys/${apiKey.id}`}>{apiKey.name}</a>
        <small>
          <code>{apiKey.prefix}</code>
        </small>
      </th>
      <td>
        {mayDo(apiKey, home)}
        <small>{apiKey.mode === 'sandbox' ? t('modeSandbox') : t('modeLive')}</small>
      </td>
      <td className="app-num" data-num="">
        {loading ? t('checking') : used === null ? NO_FIGURE : num(used)}
      </td>
      <td className="app-num" data-num="">
        {loading ? (
          t('checking')
        ) : usage === null ? (
          NO_FIGURE
        ) : usage.state === 'none' ? (
          t('budgetFull')
        ) : (
          <span className="dev-cellmeter">
            <span>{t('budgetLeft', { remaining: num(usage.remaining), burst: num(usage.burst) })}</span>
            <span className="dev-meter" aria-hidden="true">
              <i style={{ inlineSize: `${Math.round((usage.remaining / usage.burst) * 1000) / 10}%` }} />
            </span>
          </span>
        )}
      </td>
      <td className="app-num" data-num="">
        {usage?.state === 'counted' ? num(usage.refused) : usage?.state === 'none' ? num(0) : loading ? t('checking') : NO_FIGURE}
      </td>
      <td data-col="spare">{apiKey.lastUsedAt ? shortDay(apiKey.lastUsedAt) : home('neverUsed')}</td>
      <td data-col="spare">{apiKey.expiresAt ? shortDay(apiKey.expiresAt) : t('noExpiry')}</td>
      <td>
        {used !== null && used > 0 ? (
          <StatusWord tone="done">{home('stateInUse')}</StatusWord>
        ) : apiKey.lastUsedAt ? (
          <StatusWord>{home('stateIdle')}</StatusWord>
        ) : (
          <StatusWord tone="waiting">{home('stateNotUsed')}</StatusWord>
        )}
      </td>
    </tr>
  );
}

function KeysPane({ keys, cap, activity }: { keys: KeysRead; cap: number | null; activity: Read<Activity[]> }) {
  const { t: home } = homeCopy.useCopy();
  const { t } = deskCopy.useCopy();
  const live = liveOf(keys);
  return (
    <Pane
      title={home('keysTitle')}
      count={keys.kind === 'ready' ? (cap === null ? num(live.length) : t('keysOfCap', { count: live.length, cap })) : undefined}
      flush
      testId="developers-desk-keys"
      tools={
        keys.kind === 'signed-out' ? undefined : (
          <>
            <a className="dev-toollink" href="/uc/safe/api-keys">
              {home('allKeys')}
            </a>
            <Key variant="grey" href="/uc/safe/api-keys/new">
              <Icon name="plus" small />
              {home('createOne')}
            </Key>
          </>
        )
      }
    >
      {keys.kind === 'loading' ? (
        <div className="dev-pad">
          <Skel rows={3} label={home('loading')} />
        </div>
      ) : keys.kind === 'failed' ? (
        <PaneEmpty>{home('keysUnread')}</PaneEmpty>
      ) : keys.kind === 'signed-out' ? (
        <PaneEmpty
          action={
            <Key variant="grey" href={SIGN_IN}>
              {home('signIn')}
            </Key>
          }
        >
          {home('signInKeys')} · {home('noKeysSub')}
        </PaneEmpty>
      ) : live.length === 0 ? (
        <PaneEmpty>
          {home('noKeys')} · {home('noKeysSub')}
        </PaneEmpty>
      ) : (
        <table className="dev-table">
          <caption className="app-sr">{home('keysTitle')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('colKey')}</th>
              <th scope="col">{t('colMayDo')}</th>
              <th scope="col" data-num="">
                {t('colCallsToday')}
              </th>
              <th scope="col" data-num="">
                {t('colBudget')}
              </th>
              <th scope="col" data-num="">
                {t('colRefused')}
              </th>
              <th scope="col" data-col="spare">
                {t('colLastUsed')}
              </th>
              <th scope="col" data-col="spare">
                {t('colExpires')}
              </th>
              <th scope="col">{t('colState')}</th>
            </tr>
          </thead>
          <tbody>
            {live.map((key) => (
              <KeyRow key={key.id} apiKey={key} activity={activity} />
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={8} className="dev-keysnote">
                {t('keysSub')}
              </td>
            </tr>
          </tfoot>
        </table>
      )}
    </Pane>
  );
}

function RecentCalls({ activity, keys }: { activity: Read<Activity[]>; keys: KeysRead }) {
  const { t } = deskCopy.useCopy();
  const rows = activity.status === 'ready' ? activity.data : [];
  const unread = rows.filter((row) => row.calls === null).length;
  const calls = rows
    .flatMap((row) => (row.calls ? row.calls.calls.map((call) => ({ call, name: row.key.name })) : []))
    .sort((one, other) => Date.parse(other.call.at) - Date.parse(one.call.at))
    .slice(0, RECENT);
  return (
    <Pane title={t('recentTitle')} sub={t('recentSub')} flush testId="developers-desk-calls">
      {keys.kind === 'signed-out' ? (
        <PaneEmpty>{t('recentSignedOut')}</PaneEmpty>
      ) : keys.kind === 'loading' || activity.status === 'loading' ? (
        <div className="dev-pad">
          <Skel rows={4} label={t('checking')} />
        </div>
      ) : keys.kind === 'failed' || activity.status === 'failed' || (rows.length > 0 && unread === rows.length) ? (
        <PaneEmpty>{t('recentUnread')}</PaneEmpty>
      ) : calls.length === 0 ? (
        <PaneEmpty>{liveOf(keys).length ? t('recentNone') : t('recentNoKeys')}</PaneEmpty>
      ) : (
        <table className="dev-table dev-table--log">
          <caption className="app-sr">{t('recentTitle')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('colTime')}</th>
              <th scope="col">{t('colKey')}</th>
              <th scope="col">{t('colCall')}</th>
              <th scope="col" data-num="">
                {t('colStatus')}
              </th>
            </tr>
          </thead>
          <tbody>
            {calls.map(({ call, name }) => (
              <tr key={call.requestId} data-status={call.status >= 400 ? 'refused' : 'ok'}>
                <td className="app-num">{call.at.slice(11, 19)}</td>
                <td>{name}</td>
                <td>
                  <code>
                    {call.method} {call.path}
                  </code>
                  <RefusalReference code={call.errorCode} />
                </td>
                <td className="app-num" data-num="">
                  {call.status >= 400 ? <span className="dev-bad">{t('refusedStatus', { status: call.status })}</span> : call.status}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {unread > 0 && unread < rows.length ? <p className="dev-note dev-pad">{t('recentPartial', { count: unread })}</p> : null}
    </Pane>
  );
}

function Answering({ read }: { read: Read<unknown> }) {
  const { t: home } = homeCopy.useCopy();
  if (read.status === 'loading') return <StatusWord>{home('statusChecking')}</StatusWord>;
  return read.status === 'ready' ? (
    <StatusWord tone="done">{home('statusWorking')}</StatusWord>
  ) : (
    <StatusWord tone="waiting">{home('statusSilent')}</StatusWord>
  );
}

function ServicePane({ signedIn }: { signedIn: boolean }) {
  const { t: home } = homeCopy.useCopy();
  const { t: live } = liveCopy.useCopy();
  const { t } = deskCopy.useCopy();
  const { api } = useSession();
  const rest = useRead((signal) => readServerClock(api, { signal }), [api, 'rest']).read;
  const feed = useRead((signal) => readStatusFeed(api, signal), [api, 'feed']).read;
  const streams = useRead((signal) => readStreamTiming(signal), ['streams']).read;
  const sandbox = useRead(
    (signal) => (signedIn ? readSandboxes(api, signal) : Promise.resolve({ ok: true as const, data: null })),
    [api, 'sandbox', signedIn],
  ).read;
  const components = feed.status === 'ready' ? feed.data.components : [];
  const open = feed.status === 'ready' ? feed.data.incidents.filter((incident) => !incident.resolvedAt).length : null;
  const next =
    feed.status === 'ready'
      ? feed.data.maintenance.find((window) => window.startsAt && Date.parse(window.startsAt) > Date.now())
      : undefined;
  return (
    <Pane
      title={home('statusTitle')}
      tools={
        <a className="dev-toollink" href="/developers/status">
          {t('statusOpen')}
        </a>
      }
      flush
      testId="developers-desk-status"
    >
      <table className="dev-table dev-states">
        <caption className="app-sr">{home('statusTitle')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('colService')}</th>
            <th scope="col">{t('colState')}</th>
            <th scope="col" data-num="">
              {t('colRoundTrip')}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">{home('statusRest')}</th>
            <td>
              <Answering read={rest} />
            </td>
            <td className="app-num" data-num="">
              {rest.status === 'ready' ? t('ms', { count: rest.data.roundTripMs }) : null}
            </td>
          </tr>
          <tr>
            <th scope="row">{home('statusStreams')}</th>
            <td>
              <Answering read={streams} />
            </td>
            <td />
          </tr>
          <tr>
            <th scope="row">{home('statusSandbox')}</th>
            <td>{signedIn ? <Answering read={sandbox} /> : <StatusWord>{home('statusNeedsAccount')}</StatusWord>}</td>
            <td />
          </tr>
          {STATUS_COMPONENT_IDS.map((id) => {
            const row = components.find((entry) => entry.component === id);
            return (
              <tr key={id}>
                <th scope="row">{live(`component_${id}` as const)}</th>
                <td>
                  {feed.status === 'loading' ? (
                    <StatusWord>{home('statusChecking')}</StatusWord>
                  ) : (
                    <StatusWord tone={row && row.state !== 'unknown' ? 'waiting' : 'plain'}>
                      {live(`state_${row?.state ?? 'unknown'}` as const)}
                    </StatusWord>
                  )}
                </td>
                <td />
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="dev-note dev-pad">
        {open === null ? t('incidentsUnknown') : t('incidentsOpen', { count: open })} ·{' '}
        {next?.startsAt ? t('nextWindow', { title: next.title, date: shortDay(next.startsAt) }) : t('noWindow')}
      </p>
    </Pane>
  );
}

function BreakingPane() {
  const { t } = deskCopy.useCopy();
  const { t: home } = homeCopy.useCopy();
  const { t: live, requestedLocale } = liveCopy.useCopy();
  const { api } = useSession();
  const { read, reload } = useRead(
    (signal) => readChangelog(api, { area: null, breaking: true }, requestedLocale, signal),
    [api, requestedLocale, 'breaking'],
  );
  const ahead = useRead((signal) => readUpcomingChanges(api, requestedLocale, signal), [api, requestedLocale]).read;
  return (
    <Pane
      title={t('breakingTitle')}
      count={ahead.status === 'ready' && ahead.data.upcoming.length ? t('breakingAhead', { count: ahead.data.upcoming.length }) : undefined}
      tools={
        <a className="dev-toollink" href="/developers/changelog">
          {t('changelogOpen')}
        </a>
      }
      flush
      testId="developers-desk-breaking"
    >
      {read.status === 'loading' ? (
        <div className="dev-pad">
          <Skel rows={3} label={home('loading')} />
        </div>
      ) : read.status === 'failed' ? (
        <PaneEmpty
          action={
            <Key variant="grey" onPress={reload}>
              {home('tryAgain')}
            </Key>
          }
        >
          {home('changelogFailed')}
        </PaneEmpty>
      ) : read.data.length === 0 ? (
        <PaneEmpty>{t('breakingNone')}</PaneEmpty>
      ) : (
        <table className="dev-table">
          <caption className="app-sr">{t('breakingTitle')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('colChange')}</th>
              <th scope="col">{t('colArea')}</th>
              <th scope="col">{t('colPublished')}</th>
              <th scope="col">{t('colInEffect')}</th>
            </tr>
          </thead>
          <tbody>
            {read.data.slice(0, BREAKING).map((entry) => (
              <tr key={entry.id}>
                <th scope="row">
                  <a href="/developers/changelog">{entry.title}</a>
                </th>
                <td data-col="tight">{entry.changelog ? live(`area_${entry.changelog.area}` as const) : live('areaNotSet')}</td>
                <td data-col="tight">{entry.publishedAt ? shortDay(entry.publishedAt) : home('dateNotSet')}</td>
                <td data-col="tight">{entry.changelog?.releaseOn ? shortDay(entry.changelog.releaseOn) : home('dateNotSet')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Pane>
  );
}

function StartPane({ keys }: { keys: KeysRead }) {
  const { t: home } = homeCopy.useCopy();
  const { t: portal } = developersCopy.useCopy();
  const count = keys.kind === 'ready' ? keys.live.length : keys.kind === 'signed-out' ? 0 : null;
  const steps = [
    {
      href: count ? '/uc/safe/api-keys' : '/uc/safe/api-keys/new',
      name: home('stepKey'),
      sub: home('stepKeySub'),
      state: count === null ? null : count === 0 ? home('noKeyYet') : home('keyCount', { count }),
      done: Boolean(count),
    },
    { href: '/developers/authentication', name: home('stepSign'), sub: home('stepSignSub'), state: null, done: false },
    { href: '/developers/idempotency', name: home('stepOrder'), sub: home('stepOrderSub'), state: null, done: false },
  ];
  const guides = [
    { href: '/developers/reference', name: portal('section_reference'), sub: home('referenceSub') },
    { href: '/developers/errors', name: portal('section_errors'), sub: home('errorsSub') },
    { href: '/developers/order-types', name: portal('section_order_types'), sub: home('orderTypesSub') },
    { href: '/developers/bot-policy', name: portal('section_bot_policy'), sub: home('botPolicySub') },
  ];
  return (
    <Pane
      title={home('startTitle')}
      tools={
        <a className="dev-toollink" href={ALL_SECTIONS}>
          {home('exchangeNeedsKey')}
        </a>
      }
      testId="developers-desk-start"
    >
      <p className="dev-note dev-note--lead">{home(isTestBuild() ? 'startSubTest' : 'startSub')}</p>
      <ol className="dev-steps">
        {steps.map((step) => (
          <li key={step.href} data-done={step.done || undefined}>
            <a href={step.href}>
              <span>{step.name}</span>
              <small>{step.sub}</small>
            </a>
            {step.state ? <span className="dev-steps__state">{step.state}</span> : null}
          </li>
        ))}
      </ol>
      <ul className="dev-guides">
        {guides.map((guide) => (
          <li key={guide.href}>
            <a href={guide.href}>
              <span>{guide.name}</span>
              <small>{guide.sub}</small>
            </a>
          </li>
        ))}
      </ul>
    </Pane>
  );
}

function PerKeyNote() {
  const { t } = deskCopy.useCopy();
  const { api } = useSession();
  const { read } = useRead((signal) => readRateTiers(api, signal), [api, 'tiers']);
  if (read.status !== 'ready') return null;
  const base = read.data.tiers.find((tier) => tier.id === 'base');
  return <>{base ? t('budgetBase', { burst: num(base.burst), refill: num(base.refillPerMinute) }) : t('budgetBaseUnset')}</>;
}

function figures(keys: KeysRead, activity: Read<Activity[]>, t: ReturnType<typeof deskCopy.useCopy>['t'], perKey: ReactNode): Stat[] {
  const live = liveOf(keys);
  const signedOut = keys.kind === 'signed-out';
  const rows = activity.status === 'ready' ? activity.data : [];
  const known = keys.kind === 'ready' && activity.status === 'ready';
  const calls = rows.map((row) => row.calls?.total ?? null);
  const allCalls = known && calls.every((value) => value !== null);
  const counted = rows.flatMap((row) => (row.usage?.state === 'counted' ? [row.usage] : []));
  const allUsage = known && rows.every((row) => row.usage !== null);
  const tightest = counted.reduce<(typeof counted)[number] | null>(
    (low, next) => (low === null || next.remaining / next.burst < low.remaining / low.burst ? next : low),
    null,
  );
  const sum = (values: readonly (number | null)[]) => values.reduce<number>((total, value) => total + (value ?? 0), 0);
  const why = signedOut ? t('signInToSee') : keys.kind === 'loading' || activity.status === 'loading' ? t('checking') : t('unread');
  return [
    {
      key: 'keys',
      label: t('statKeys'),
      value: keys.kind === 'ready' ? num(live.length) : NO_FIGURE,
      sub: keys.kind === 'ready' ? t('statKeysSub', { sandbox: live.filter((key) => key.mode === 'sandbox').length }) : why,
      testId: 'developers-desk-stat-keys',
    },
    {
      key: 'calls',
      label: t('statCalls'),
      value: allCalls ? num(sum(calls)) : NO_FIGURE,
      sub: allCalls ? t('statCallsSub') : why,
    },
    {
      key: 'budget',
      label: t('statBudget'),
      value: tightest
        ? t('percent', { value: Math.round((tightest.remaining / tightest.burst) * 100) })
        : allUsage && live.length
          ? t('budgetFull')
          : NO_FIGURE,
      sub: tightest
        ? allUsage
          ? t('budgetLeftOn', {
              name: live.find((key) => key.id === tightest.keyId)?.name ?? NO_FIGURE,
              remaining: num(tightest.remaining),
              burst: num(tightest.burst),
            })
          : t('budgetPartly', { remaining: num(tightest.remaining), burst: num(tightest.burst) })
        : allUsage && live.length
          ? perKey
          : known && live.length === 0
            ? t('budgetNoKey')
            : why,
    },
    {
      key: 'refused',
      label: t('statRefused'),
      value: allUsage ? num(sum(counted.map((value) => value.refused))) : NO_FIGURE,
      sub: allUsage ? t('statRefusedSub') : why,
    },
    {
      key: 'routes',
      label: t('statRoutes'),
      value: num(ROUTE_COUNT),
      sub: t('statRoutesSub', { streams: STREAM_COUNT, errors: ERROR_COUNT }),
    },
    { key: 'version', label: t('statVersion'), value: LATEST_API_VERSION, sub: t('statVersionSub') },
  ];
}

export function DeskHome() {
  const { t: home } = homeCopy.useCopy();
  const { t: portal } = developersCopy.useCopy();
  const { t } = deskCopy.useCopy();
  const { keys, reload, cap } = useLiveKeys();
  const activity = useActivity(liveOf(keys));
  return (
    <>
      <DeskHead
        crumb={false}
        title={portal('title')}
        lead={home('lead')}
        aside={home('version', { version: LATEST_API_VERSION })}
        tools={
          <>
            <Key variant="grey" href="/developers/reference">
              <Icon name="book" small />
              {home('openReference')}
            </Key>
            {keys.kind === 'signed-out' ? null : (
              <Key variant="lime" href="/uc/safe/api-keys/new">
                <Icon name="plus" small />
                {home('createKey')}
              </Key>
            )}
          </>
        }
      />
      {keys.kind === 'failed' ? (
        <Pane tone="warn" label={home('keysFailed')}>
          <PaneEmpty
            action={
              <Key variant="grey" onPress={reload}>
                {home('tryAgain')}
              </Key>
            }
          >
            {home('keysFailed')} · {home('keysFailedSub')}
          </PaneEmpty>
        </Pane>
      ) : null}
      <div className="dev-figures">
        <Stats items={figures(keys, activity, t, <PerKeyNote />)} label={t('figuresLabel')} />
      </div>
      <KeysPane keys={keys} cap={cap} activity={activity} />
      <PaneRow cols="minmax(0, 1.2fr) minmax(0, 1fr)">
        <RecentCalls activity={activity} keys={keys} />
        <ServicePane signedIn={keys.kind !== 'signed-out'} />
      </PaneRow>
      <BreakingPane />
      <StartPane keys={keys} />
    </>
  );
}

export function HomeSide() {
  return <OrderSample />;
}
