import { useMemo, useRef, useState } from 'react';
import { useInterval, useWhenSet } from '../../../shared/outside';
import { ChevronRight } from 'lucide-react';
import { dayTime } from './clock';
import { homeCopy } from './copy';
import { noticeCopy } from './notice-copy';
import { StatusTag } from './volt-parts';
import { homeNotices, type HomeNotice } from './notice-model';
import { NOTICE_STRIP_LIMIT_UNSET } from '@intafaced/contracts/home-work-items';
import { OPS_HOME_CONFIG } from '@intafaced/contracts/ops-public-procedures';
import { NOTICE_LIST_LIMIT, readLatestAnnouncements, readNoticeStatus } from '../../public';
import { useSession } from '../../session';
import { usePreferences } from '../../../shared/preferences';
import { useResource, type Resource } from '../../../shared/resource';

/** Only an incident interrupts a screen reader; a planned window and an announcement are read when reached. */
const KIND = {
  incident: { status: 'failed', label: 'Notice kind incident', role: 'alert' },
  maintenance: { status: 'pending', label: 'Notice kind maintenance', role: 'status' },
  announcement: { status: 'working', label: 'Notice kind announcement', role: 'status' },
} as const;

/** How often an open Home reads the board again, so a new window shows and a closed one goes. */
const REREAD_MS = 60_000;

/**
 * The board's last answer. A re-read keeps it on screen while it loads; a failed read draws nothing, as on first load.
 */
function useLastAnswer<T>(resource: Resource<T>): T | null {
  const last = useRef<T | null>(null);
  if (resource.status === 'ready') last.current = resource.data;
  else if (resource.status === 'failed') last.current = null;
  return last.current;
}

/** A failed read draws nothing on Home; one line goes to the console so the gap is not silent. */
function useLogged(resource: Resource<unknown>, what: string) {
  const code = resource.status === 'failed' ? resource.failure.code : null;
  useWhenSet(code || null, (unread) => console.warn(`home notices: ${what} unread (${unread})`));
}

/**
 * The notice board on Home (HM-widgets-03): a banner for each open incident or maintenance window, with its end time,
 * and a strip of the latest announcements, as many as the owner's strip count (`home.config`). Published notices only,
 * plain text only, and nothing at all when there is nothing to show or the board does not answer. While the strip count
 * is blank the strip says so with `home.notice_strip_limit_unset`, and no number of notices is invented.
 */
export function HomeNotices() {
  const { api } = useSession();
  const status = useResource((signal) => readNoticeStatus(api, signal), 'home-notice-status');
  const config = useResource((signal) => api.call(OPS_HOME_CONFIG, undefined, { signal }), 'home-config');
  const limit = config.resource.status === 'ready' ? config.resource.data.noticeStripLimit : null;
  const announcement = useResource(
    (signal) =>
      limit === null ? Promise.resolve({ ok: true as const, data: [] }) : readLatestAnnouncements(api, NOTICE_LIST_LIMIT, signal),
    `home-announcements:${limit ?? 'unset'}`,
  );
  useLogged(status.resource, 'notice status');
  useLogged(config.resource, 'owner values');
  useLogged(announcement.resource, 'announcements');
  const stripUnset = config.resource.status === 'ready' && limit === null;
  const [now, setNow] = useState(() => Date.now());
  useInterval(() => {
    setNow(Date.now());
    status.reload();
    announcement.reload();
  }, REREAD_MS);
  const lastStatus = useLastAnswer(status.resource);
  const lastAnnouncement = useLastAnswer(announcement.resource);
  const { banner, strip } = useMemo(
    () => homeNotices(lastStatus, lastAnnouncement, now, limit),
    [lastStatus, lastAnnouncement, now, limit],
  );
  // The strip says it is not set while it has nothing to list.
  const showUnset = stripUnset || (config.resource.status === 'ready' && strip.length === 0);
  if (banner.length === 0 && strip.length === 0 && !showUnset) return null;
  return (
    <div data-testid="home-notices" className="lt-stack">
      {banner.map((notice) => (
        <NoticeRow key={notice.id} notice={notice} banner />
      ))}
      {strip.map((notice, index) => (
        <NoticeRow key={notice.id} notice={notice} banner={false} all={index === 0} />
      ))}
      {showUnset ? <StripUnset /> : null}
    </div>
  );
}

/** The strip while the owner's strip count is blank: it says so, with the typed code, and lists no notice. */
function StripUnset() {
  const { t } = homeCopy.useCopy();
  const { t: strip } = noticeCopy.useCopy();
  return (
    <section data-testid="home-notice-strip-unset" className="lt-held" role="status" data-code={NOTICE_STRIP_LIMIT_UNSET}>
      <p data-testid="home-notice__title">{strip('Notice strip unset')}</p>
      <a className="lt-link" href="/notice">
        {t('Notice all')}
      </a>
    </section>
  );
}

export function NoticeRow({ notice, banner, all = !banner }: { notice: HomeNotice; banner: boolean; all?: boolean }) {
  const { t } = homeCopy.useCopy();
  const { timeZone } = usePreferences();
  const kind = KIND[notice.kind];
  const until = notice.endsAt ? dayTime(notice.endsAt, timeZone) : null;
  // A banner is drawn as the kit's notice; a strip row is one line of its parts.
  const look = banner ? 'lt-refusal' : 'lt-actions';
  return (
    <section
      data-testid="home-notice"
      className={look}
      data-refusal={banner ? (notice.kind === 'incident' ? 'unreachable' : 'platform-pause') : undefined}
      data-banner={banner || undefined}
      role={kind.role}
      aria-label={t(kind.label)}
      data-kind={notice.kind}
    >
      <StatusTag status={kind.status} label={t(kind.label)} />
      <p data-testid="home-notice__title" className="lt-refusal-title">
        {notice.title}
      </p>
      {banner ? <p className="lt-hint">{until ? t('Notice until {time}', { time: until }) : t('Notice no end')}</p> : null}
      <a className="lt-link" href={`/notice/${notice.id}`}>
        {t('Notice read')}
        <ChevronRight size={14} aria-hidden="true" />
      </a>
      {banner || !all ? null : (
        <a className="lt-link" href="/notice">
          {t('Notice all')}
        </a>
      )}
    </section>
  );
}
