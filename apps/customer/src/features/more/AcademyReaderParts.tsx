import { academyLmsCopy as copy } from './academy-lms-copy';
import {
  lessonHrefFor,
  lessonStatus,
  neighbours,
  pathProgress,
  type AcademyPath,
  type LessonStatus,
  type LessonSummary,
  type Tracking,
} from './academy-lms';
import { StatusChip } from '@intafaced/ui/lit/templates';
import { pathLabel } from './academy-labels';

const chipStatus = { recorded: 'done', pending: 'pending', open: 'unknown' } as const;
const chipWords = { recorded: 'statusRecorded', pending: 'statusPending', open: 'statusOpen' } as const;

export function ReaderHeader({
  slug,
  path,
  lessons,
  tracking,
}: {
  slug: string;
  path: AcademyPath;
  lessons: readonly LessonSummary[];
  tracking: Tracking;
}) {
  const { t, Copy } = copy.useCopy();
  const inPath = lessons.filter((l) => l.path === path);
  const place = neighbours(inPath, slug);
  const progress = pathProgress(inPath, tracking);
  return (
    <div className="lt-stack">
      <div data-testid="academy-lms-meta" className="lt-actions lt-hint">
        {place.position > 0 && (
          <span>
            <Copy k="lessonPosition" params={{ position: place.position, total: place.total }} />
          </span>
        )}
        <LessonChip status={lessonStatus(slug, tracking)} />
      </div>
      {progress.percent !== null && (
        <>
          <ProgressMeter percent={progress.percent} label={t('progressLabel', { path: pathLabel(t, path) })} />
          <small className="lt-hint">
            <Copy k="completedOfTotal" params={{ recorded: progress.recorded, total: progress.total }} />
          </small>
        </>
      )}
    </div>
  );
}

export function ReaderPager({
  slug,
  path,
  lessons,
  certId,
}: {
  slug: string;
  path: AcademyPath;
  lessons: readonly LessonSummary[];
  certId: string;
}) {
  const { Copy } = copy.useCopy();
  const { previous, next } = neighbours(
    lessons.filter((l) => l.path === path),
    slug,
  );
  return (
    <nav className="lt-actions" aria-label={copy.t('pagerLabel')}>
      {previous ? (
        <a className="lt-link lt-link-alone" href={lessonHrefFor(previous.slug, certId, path)} rel="prev">
          <span className="lt-arrow lt-arrow-back" aria-hidden="true" /> <Copy k="previousLesson" />
          <span lang="und">: {previous.title}</span>
        </a>
      ) : (
        <span />
      )}
      {next ? (
        <a className="lt-link lt-link-alone" href={lessonHrefFor(next.slug, certId, path)} rel="next">
          <Copy k="nextLessonInPath" />
          <span lang="und">: {next.title}</span> <span className="lt-arrow lt-arrow-go" aria-hidden="true" />
        </a>
      ) : null}
    </nav>
  );
}

export function LockedItemNotice({ missing, lessons }: { missing: readonly string[]; lessons: readonly LessonSummary[] }) {
  const { t } = copy.useCopy();
  return (
    <section data-testid="failure" className="lt-refusal" role="status" data-locked-item="prerequisite">
      <h3 className="lt-refusal-title">{t('lockedItemTitle')}</h3>
      {missing.length > 0 ? (
        <>
          <p className="lt-refusal-body">{t('lockedItemBody')}</p>
          <ul className="lt-stack">
            {missing.map((slug) => {
              const title = lessons.find((lesson) => lesson.slug === slug)?.title;
              return (
                <li key={slug}>
                  <a className="lt-link lt-link-alone" href={`/academy/${encodeURIComponent(slug)}`} lang={title ? 'und' : 'zxx'}>
                    {title ?? slug}
                  </a>
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <p className="lt-refusal-body">{t('lockedItemUnnamed')}</p>
      )}
    </section>
  );
}

function LessonChip({ status }: { status: LessonStatus }) {
  const { t } = copy.useCopy();
  return <StatusChip status={chipStatus[status]} label={t(chipWords[status])} />;
}

function ProgressMeter({ percent, label }: { percent: number; label: string }) {
  const value = Math.max(0, Math.min(100, Math.round(percent)));
  return <meter min={0} max={100} value={value} aria-valuetext={`${value}%`} aria-label={label} />;
}
