// volt-room: /pay/notifications
// volt-room: /pay/settings/notifications
// volt-room: portal:notifications
// volt-room: portal:settings-notifications
import { extensionCopy as c, portalCopy } from './copy';
import { useUnsavedForm } from '../useUnsavedForm';
import { useCallback, useRef, useState } from 'react';
import { useResource, type Resource } from '../../../../shared/resource';
import { useLifetime } from '../../../../shared/lifetime';
import { DateTime } from '../ui/DateTime';
import { useCursorList, useMemberNames, useUrlParam, type ListState } from '../hooks';
import { useSession } from '../../../session';
import { useOptionalMerchantAccess } from '../access/MerchantAccess';
import { actorName } from './account/actors';
import { accountCopy } from './account/copy';
import { SettingsRoom } from '../volt/SettingsRoom';
import { RecordListRoom } from '../volt/RecordListRoom';
import { isDecimalThreshold } from './model';
import { refusalText } from '../refusal';
import type { PortalApi } from '../api';
import { notificationKinds, type Notification, type NotificationKind, type Preference, type PreferenceChange } from '../schemas';
import { Gate, ListShell, MoreFooter, Section, SelectField, Timeline } from '../volt/parts';
import { Button, Checkbox, Field, Segmented } from '@intafaced/ui/lit';

type View = 'feed' | 'preferences';

/** `/pay/notifications` on the record-list template: the feed and its filters, once the business is known. */
export function NotificationsRoom({ portal }: { portal: PortalApi }) {
  return <RecordListRoom>{() => ({ list: <Notifications portal={portal} /> })}</RecordListRoom>;
}

/** `/pay/notifications`: what needs your attention, and which kinds you want to see. In-app only: nothing is emailed or texted. */
function Notifications({ portal, preferencesOnly = false }: { portal: PortalApi; preferencesOnly?: boolean }) {
  const [view, setView] = useUrlParam('view', 'feed');
  const [kind, setKind] = useUrlParam('kind', '');
  const [unread, setUnread] = useUrlParam('unread', '');
  const feed = useCursorList(
    (cursor, s) => portal.notifications(cursor, unread === '1', kind, s),
    `portal:notifications:${unread}:${kind}`,
    (n) => n.notificationId,
  );
  const prefs = useResource((s) => portal.preferences(s), 'portal:notification-prefs');
  const history = useCursorList(
    (cursor, s) => portal.preferenceHistory(cursor, s),
    'portal:notification-pref-history',
    (e) => e.seq,
  );
  const names = useMemberNames(portal);
  const { userId } = useSession();
  const access = useOptionalMerchantAccess();
  // Saving a preference needs notifications.manage (svc-pay merchant-ops/roles.ts). Outside the portal's access
  // provider (a preview) nothing is known, so the service's own refusal is the only answer.
  const lockedReason = !access
    ? null
    : access.access.status !== 'ready'
      ? c.t('prefWaitingAccess')
      : access.can('notifications.manage')
        ? null
        : c.t('prefNeedsManage');
  return (
    <NotificationsView
      portal={portal}
      hideTabs={preferencesOnly}
      view={preferencesOnly || view === 'preferences' ? 'preferences' : 'feed'}
      setView={setView}
      feed={feed.state}
      kind={kind}
      setKind={setKind}
      unreadOnly={unread === '1'}
      setUnreadOnly={(on) => setUnread(on ? '1' : '')}
      prefs={prefs.resource}
      loadMore={feed.loadMore}
      reload={() => feed.reload()}
      reloadPrefs={prefs.reload}
      history={history.state}
      loadMoreHistory={history.loadMore}
      reloadHistory={() => history.reload(true)}
      names={names}
      myUserId={userId}
      lockedReason={lockedReason}
    />
  );
}

export function NotificationsView({
  portal,
  hideTabs = false,
  view,
  setView,
  feed,
  kind,
  setKind,
  unreadOnly,
  setUnreadOnly,
  prefs,
  loadMore,
  reload,
  reloadPrefs,
  history,
  loadMoreHistory,
  reloadHistory,
  names,
  myUserId,
  lockedReason = null,
}: {
  portal: PortalApi;
  hideTabs?: boolean;
  view: View;
  setView: (view: View) => void;
  feed: ListState<Notification>;
  kind: string;
  setKind: (value: string) => void;
  unreadOnly: boolean;
  setUnreadOnly: (on: boolean) => void;
  prefs: Resource<Preference[]>;
  loadMore: () => void;
  reload: () => void;
  reloadPrefs: () => void;
  history: ListState<PreferenceChange>;
  loadMoreHistory: () => void;
  reloadHistory: () => void;
  names: ReadonlyMap<string, string>;
  myUserId: string | null;
  /** Why this person may not change a preference, in words, or null when they may. */
  lockedReason?: string | null;
}) {
  const { t } = portalCopy.useCopy();
  const [markState, setMarkState] = useState<'idle' | 'busy' | string>('idle');
  const unread = feed.status === 'ready' ? feed.items.filter((n) => n.readAt === null).length : 0;
  return (
    <div>
      {!hideTabs && (
        <Segmented
          options={[
            { value: 'feed', label: t('tabFeed') },
            { value: 'preferences', label: t('tabPreferences') },
          ]}
          value={view}
          onChange={(v) => setView(v as View)}
          label={t('notifViews')}
        />
      )}
      {view === 'feed' ? (
        <Section
          title={t('feedTitle')}
          description={t('feedBody')}
          action={
            <Button
              tone="secondary"
              disabled={markState === 'busy' || unread === 0}
              onClick={async () => {
                setMarkState('busy');
                const result = await portal.markAllRead();
                if (!result.ok) return setMarkState(refusalText(result));
                setMarkState('idle');
                reload();
              }}
            >
              {markState === 'busy' ? t('marking') : t('markAllRead')}
            </Button>
          }
        >
          {markState !== 'idle' && markState !== 'busy' && <p role="alert">{markState}</p>}
          <div className="lt-toolbar">
            <SelectField
              label={t('filterKind')}
              value={kind}
              onChange={setKind}
              options={[
                ['', t('filterAll')],
                ...notificationKinds.map((k) => [k, t(`notifKind_${k}` as 'notifKind_dispute_due')] as const),
              ]}
            />
            <Checkbox checked={unreadOnly} onCheckedChange={setUnreadOnly}>
              {t('unreadOnly')}
            </Checkbox>
          </div>
          <ListShell
            state={feed}
            retry={reload}
            empty={{
              title: unreadOnly || kind ? t('feedNoMatchTitle') : t('feedEmptyTitle'),
              body: unreadOnly || kind ? t('feedNoMatchBody') : t('feedEmptyBody'),
            }}
          >
            {(rows) => (
              <>
                <ul aria-label={t('feedTitle')}>
                  {rows.map((n) => (
                    <FeedItem key={n.notificationId} n={n} portal={portal} reload={reload} />
                  ))}
                </ul>
                {feed.status === 'ready' && <MoreFooter state={feed} onMore={loadMore} />}
              </>
            )}
          </ListShell>
        </Section>
      ) : (
        <Section title={t('prefsTitle')} description={t('prefsBody')}>
          <p className="lt-hint" role="note">
            {t('inAppOnly')}
          </p>
          <Gate resource={prefs} retry={reloadPrefs} rows={4}>
            {(rows) => (
              <PreferenceRows
                rows={rows}
                portal={portal}
                onSaved={reloadHistory}
                actor={(id) => actorName(id, myUserId, names)}
                lockedReason={lockedReason}
              />
            )}
          </Gate>
        </Section>
      )}
      {view === 'preferences' && (
        <Section title={c.t('prefHistoryTitle')} description={c.t('prefHistoryBody')}>
          <ListShell
            state={history}
            retry={reloadHistory}
            empty={{ title: c.t('prefHistoryEmptyTitle'), body: c.t('prefHistoryEmptyBody') }}
          >
            {(events) => (
              <>
                <Timeline
                  label={c.t('prefHistoryTitle')}
                  items={events.map((e) => ({
                    at: e.createdAt,
                    title: changeTitle(e, t(`notifKind_${e.kind}` as 'notifKind_dispute_due')),
                    detail: t('byActor', { actor: actorName(e.actorId, myUserId, names) }),
                  }))}
                />
                {history.status === 'ready' && <MoreFooter state={history} onMore={loadMoreHistory} />}
              </>
            )}
          </ListShell>
        </Section>
      )}
    </div>
  );
}

function changeTitle(e: PreferenceChange, kind: string): string {
  if (!e.inApp) return c.t('prefTurnedOff', { kind });
  return e.threshold ? c.t('prefTurnedOnAt', { kind, threshold: e.threshold }) : c.t('prefTurnedOn', { kind });
}

const subjectHref = (n: Notification): string | null => {
  if (!n.subjectId) return null;
  if (n.subjectType === 'dispute') return `/pay/disputes/${encodeURIComponent(n.subjectId)}`;
  if (n.subjectType === 'export') return '/pay/exports';
  return null;
};

function FeedItem({ n, portal, reload }: { n: Notification; portal: PortalApi; reload: () => void }) {
  const { t } = portalCopy.useCopy();
  const [error, setError] = useState('');
  const href = subjectHref(n);
  return (
    <li data-unread={n.readAt === null || undefined}>
      <div>
        <span>
          {t(`notifKind_${n.kind}` as 'notifKind_dispute_due')}
          {n.readAt === null && <span className="lt-sr"> ({t('unread')})</span>}
        </span>
        <strong>{n.title}</strong>
        {n.body && <p className="lt-hint">{n.body}</p>}
        <small className="lt-hint">
          <DateTime value={n.createdAt} />
        </small>
        {error && <small role="alert">{error}</small>}
      </div>
      <div className="lt-actions">
        {href && (
          <a className="lt-link" href={href}>
            {t('open')}
          </a>
        )}
        {n.readAt === null && (
          <Button
            tone="quiet"
            onClick={async () => {
              const result = await portal.markRead([n.notificationId]);
              if (!result.ok) return setError(refusalText(result));
              reload();
            }}
          >
            {t('markRead')}
          </Button>
        )}
      </div>
    </li>
  );
}

function PrefRow({
  pref,
  portal,
  onDirty,
  onSaved,
  actor,
  lockedReason,
}: {
  pref: Preference;
  portal: PortalApi;
  onDirty: (kind: NotificationKind, dirty: boolean) => void;
  onSaved: () => void;
  actor: (id: string) => string;
  lockedReason: string | null;
}) {
  const { t } = portalCopy.useCopy();
  const [saved, setSaved] = useState(pref);
  const [on, setOn] = useState(pref.inApp);
  const [threshold, setThreshold] = useState(pref.threshold ?? '');
  const [state, setState] = useState<'idle' | 'busy' | 'saved' | string>('idle');
  const hasThreshold = pref.kind === 'limit_threshold';
  const invalid = hasThreshold && threshold.trim() !== '' && !isDecimalThreshold(threshold);
  const dirtyWith = (next: { on: boolean; threshold: string; saved: Preference }) =>
    next.on !== next.saved.inApp || (hasThreshold && next.threshold.trim() !== (next.saved.threshold ?? ''));
  const dirty = dirtyWith({ on, threshold, saved });
  const shown = useRef({ on, threshold, saved });
  shown.current = { on, threshold, saved };
  const changed = (next: Partial<{ on: boolean; threshold: string; saved: Preference }>) =>
    onDirty(pref.kind, dirtyWith({ ...shown.current, ...next }));
  useLifetime(() => onDirty(pref.kind, false));
  const kind: NotificationKind = pref.kind;
  return (
    <li data-testid="pp-pref" aria-disabled={lockedReason ? true : undefined}>
      <div>
        <strong>{t(`notifKind_${kind}` as 'notifKind_dispute_due')}</strong>
        <p className="lt-hint">{t(`notifHelp_${kind}` as 'notifHelp_dispute_due')}</p>
        {saved.updatedAt && (
          <small className="lt-hint">
            {saved.updatedBy ? c.t('preferenceChangedBy', { actor: actor(saved.updatedBy) }) : c.t('preferenceChanged')}{' '}
            <DateTime value={saved.updatedAt} />
          </small>
        )}
        {hasThreshold && (
          <Field
            label={t('fThreshold')}
            inputMode="decimal"
            value={threshold}
            onChange={(e) => {
              setThreshold(e.target.value);
              changed({ threshold: e.target.value });
            }}
            disabled={lockedReason !== null}
            hint={t('hThreshold')}
            error={invalid ? t('err_threshold') : undefined}
          />
        )}
        {lockedReason && (
          <small className="lt-hint" id={`pp-pref-locked-${kind}`}>
            {lockedReason}
          </small>
        )}
      </div>
      <div className="lt-actions">
        <label className="lt-field">
          <input
            type="checkbox"
            checked={on}
            disabled={lockedReason !== null}
            aria-describedby={lockedReason ? `pp-pref-locked-${kind}` : undefined}
            onChange={(e) => {
              setOn(e.target.checked);
              changed({ on: e.target.checked });
            }}
          />
          {t('inApp')}
        </label>
        <Button
          tone="secondary"
          disabled={lockedReason !== null || !dirty || invalid || state === 'busy'}
          onClick={async () => {
            setState('busy');
            const result = await portal.setPreference({
              kind,
              inApp: on,
              ...(hasThreshold ? { threshold: threshold.trim() === '' ? null : threshold.trim() } : {}),
            });
            if (result.ok) {
              setSaved(result.data);
              changed({ saved: result.data });
              onSaved();
            }
            setState(result.ok ? 'saved' : refusalText(result));
          }}
        >
          {state === 'busy' ? t('saving') : t('save')}
        </Button>
        {state === 'saved' && (
          <small className="lt-hint" role="status">
            {t('saved')}
          </small>
        )}
        {state !== 'idle' && state !== 'busy' && state !== 'saved' && <small role="alert">{state}</small>}
      </div>
    </li>
  );
}

function PreferenceRows({
  rows,
  portal,
  onSaved,
  actor,
  lockedReason,
}: {
  rows: Preference[];
  portal: PortalApi;
  onSaved: () => void;
  actor: (id: string) => string;
  lockedReason: string | null;
}) {
  const [dirtyKinds, setDirtyKinds] = useState<ReadonlySet<NotificationKind>>(() => new Set());
  const onDirty = useCallback((kind: NotificationKind, dirty: boolean) => {
    setDirtyKinds((current) => {
      if (current.has(kind) === dirty) return current;
      const next = new Set(current);
      if (dirty) next.add(kind);
      else next.delete(kind);
      return next;
    });
  }, []);
  useUnsavedForm(dirtyKinds.size > 0, c.t('draftWarning'));
  return (
    <ul>
      {rows.map((pref) => (
        <PrefRow
          key={pref.kind}
          pref={pref}
          portal={portal}
          onDirty={onDirty}
          onSaved={onSaved}
          actor={actor}
          lockedReason={lockedReason}
        />
      ))}
    </ul>
  );
}

/** `/pay/settings/notifications` on the settings template: which kinds of message to hear about, and who changed that. */
export function NotificationPreferencesRoom({ portal }: { portal: PortalApi }) {
  const { t } = accountCopy.useCopy();
  return <SettingsRoom explain={<p>{t('notifPrefsExplain')}</p>}>{() => <Notifications portal={portal} preferencesOnly />}</SettingsRoom>;
}
