import type { ReactNode, Ref } from 'react';
import { Fail, Icon, Key, Note, Panel, PanelLink, PFoot, PLine, Row, Rows, Skel, type IconName } from '@intafaced/ui/app';
import { useNow } from '../../../shared/outside';
import { useSession } from '../../session';
import { BreakingChangesNotice, useRead } from '../../developers';
import { noticeFeedCopy } from '../notice-feed-copy';
import { feedNotices, isNoticeId, maintenancePhase, readNotice, readNotices, type Notice } from '../notices-api';

const day = (value: string | null) => (value ? value.slice(0, 10) : null);
const secondUtc = (value: string) => `${value.slice(0, 19).replace('T', ' ')} UTC`;

const KIND_ICON: Record<Notice['kind'], IconName> = {
  announcement: 'bell',
  maintenance: 'calendar',
  incident: 'alert',
  changelog: 'code',
  fee_change: 'fees',
};

function Title({ children }: { children: ReactNode }) {
  return (
    <span role="heading" aria-level={3}>
      {children}
    </span>
  );
}

function NoticeCard({ notice, link = false }: { notice: Notice; link?: boolean }) {
  const { t } = noticeFeedCopy.useCopy();
  const from = day(notice.startsAt);
  const to = day(notice.endsAt);
  const phase = maintenancePhase(notice, useNow(60_000));
  const feeChange = notice.kind === 'fee_change';
  return (
    <article data-kind={notice.kind} data-testid={`notice-${notice.id}`} {...(phase ? { 'data-phase': phase } : {})}>
      <Row
        lead={<Icon name={KIND_ICON[notice.kind]} small />}
        name={<Title>{notice.title}</Title>}
        sub={
          <>
            {t(`kind_${notice.kind}` as const)}
            {notice.category ? (
              <>
                {' · '}
                <span data-testid="notice-category">{notice.category.name}</span>
              </>
            ) : null}
            {phase ? ` · ${t(`maintenance_${phase}` as const)}` : ''}
            {notice.publishedAt ? ` · ${t('published', { date: day(notice.publishedAt) ?? '' })}` : ''}
          </>
        }
        href={link ? `/notice/${notice.id}` : undefined}
        chevron={link}
      />
      {feeChange && notice.startsAt ? (
        <PLine>
          <time data-testid="notice-effective" dateTime={notice.startsAt}>
            {t('effective', { time: secondUtc(notice.startsAt) })}
          </time>
        </PLine>
      ) : from || to ? (
        <PLine>{t('window', { from: from ?? t('windowNotSet'), to: to ?? t('windowNotSet') })}</PLine>
      ) : null}
      <PLine>{notice.body}</PLine>
      {feeChange ? <PLine>{t('effectiveNote')}</PLine> : null}
    </article>
  );
}

function LoadFailed({ onRetry }: { onRetry: () => void }) {
  const { t } = noticeFeedCopy.useCopy();
  return (
    <Fail
      icon="refresh"
      name={t('loadFailed')}
      action={
        <Key variant="grey" onClick={onRetry}>
          {t('tryAgain')}
        </Key>
      }
    />
  );
}

function NoticeFeed() {
  const { t } = noticeFeedCopy.useCopy();
  const { api } = useSession();
  const { read, reload } = useRead((signal) => readNotices(api, signal), [api]);
  if (read.status === 'loading') return <Skel rows={3} label={t('loading')} />;
  if (read.status === 'failed') return <LoadFailed onRetry={reload} />;
  const notices = feedNotices(read.data);
  if (notices.length === 0)
    return (
      <div role="status">
        <Note name={<Title>{t('none')}</Title>} sub={t('noneBody')} />
      </div>
    );
  return (
    <Rows label={t('title')}>
      {notices.map((notice) => (
        <li key={notice.id}>
          <NoticeCard notice={notice} link />
        </li>
      ))}
    </Rows>
  );
}

function NoticeMissing() {
  const { t } = noticeFeedCopy.useCopy();
  return (
    <div role="status">
      <Note name={<Title>{t('detailNone')}</Title>} sub={t('detailNoneBody')} />
    </div>
  );
}

function OneNotice({ id }: { id: string }) {
  const { t } = noticeFeedCopy.useCopy();
  const { api } = useSession();
  const { read, reload } = useRead((signal) => readNotice(api, id, signal), [api, id]);
  if (read.status === 'loading') return <Skel rows={1} label={t('loading')} />;
  if (read.status === 'failed') return <LoadFailed onRetry={reload} />;
  return read.data ? <NoticeCard notice={read.data} /> : <NoticeMissing />;
}

export function NoticesPart({ id, headingRef }: { id?: string; headingRef?: Ref<HTMLHeadingElement> }) {
  const { t } = noticeFeedCopy.useCopy();
  return (
    <Panel title={t('title')} headingId="status-notices" headingRef={headingRef} id="notices" testId="status-notices">
      {id === undefined ? (
        <>
          <NoticeFeed />
          <BreakingChangesNotice />
        </>
      ) : (
        <>
          {isNoticeId(id) ? <OneNotice id={id} /> : <NoticeMissing />}
          <PFoot>
            <PanelLink href="/notice">{t('all')}</PanelLink>
          </PFoot>
        </>
      )}
    </Panel>
  );
}
