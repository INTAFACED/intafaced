import { useState } from 'react';
import { type AcademyCourseLearnerView, type AcademyOutlineItemKind } from '@intafaced/contracts/academy-courses';
import { useApi } from '../session';
import { usePreferences } from '../../shared/preferences';
import { useResource } from '../../shared/resource';
import { useKept } from '../../shared/kept';
import { t as copyText } from './copy';
import { academyLmsCopy as copy } from './academy-lms-copy';
import { academyAssignmentHref, academyCourseHref, academyCourseSignInHref } from './academy-lms';
import { AcademyRefusal } from './academy-refusal';
import { priceText } from './academy-course-words';
import { Section, Waiting } from './volt-parts';
import { AcademyCourseEnrol } from './AcademyCourseEnrol';
import { AcademyCoursePurchase } from './AcademyCoursePurchase';
import { CourseTeamContact } from './AcademyCourseMessages';
import { ACADEMY_AUTHORED_COURSE } from '@intafaced/contracts/academy-authored-course-procedures';
import { ACADEMY_PUBLIC_AUTHORED_COURSE } from '@intafaced/contracts/academy-public-authored-course-procedures';
import { ACADEMY_PUBLIC_COURSE_BY_LINK } from '@intafaced/contracts/academy-public-course-by-link-procedures';
import { dateTimeFormatter } from '@intafaced/i18n/display';

const LOCKS = {
  enrol: 'lockEnrol',
  enrolment_closed: 'lockClosed',
  not_released: 'lockNotReleased',
  scheduled: 'lockScheduled',
} as const;

const localTime = (iso: string, language: string) => {
  try {
    return dateTimeFormatter({ dateStyle: 'long', timeStyle: 'short' }, language).format(new Date(iso));
  } catch {
    return iso;
  }
};

function SectionRelease({ release }: { release: AcademyCourseLearnerView['sections'][number]['release'] }) {
  const { t } = copy.useCopy();
  const { language } = usePreferences();
  if (release === null) return null;
  const text =
    release.at === null
      ? t('releaseAfterEnrolment', { days: String(release.afterEnrolmentDays ?? '') })
      : t(release.open ? 'releaseOpen' : 'releaseAt', { date: localTime(release.at, language) });
  return (
    <p className="lt-hint" data-testid="section-release" data-open={release.open ? 'yes' : 'no'}>
      <span aria-hidden="true">🕒</span> {release.at !== null && <time dateTime={release.at}>{text}</time>}
      {release.at === null && text}
    </p>
  );
}
const OUTLINE_KINDS = {
  lesson: 'outlineLesson',
  video: 'outlineVideo',
  file: 'outlineFile',
  quiz: 'outlineQuiz',
  assignment: 'outlineAssignment',
  discussion: 'outlineDiscussion',
  link: 'outlineLink',
} as const satisfies Record<Exclude<AcademyOutlineItemKind, 'subheader'>, string>;

function Back() {
  const { Copy } = copy.useCopy();
  return (
    <a className="lt-link lt-link-alone" href="/academy/learning">
      <span className="lt-arrow lt-arrow-back" aria-hidden="true" /> <Copy k="courseBack" />
    </a>
  );
}

function PriceLine({ data }: { data: AcademyCourseLearnerView }) {
  const { t } = copy.useCopy();
  return <p>{priceText(t, data)}</p>;
}

function AuthoredCourseBody({ data, note }: { data: AcademyCourseLearnerView; note?: string }) {
  const { t } = copy.useCopy();
  return (
    <div className="lt-stack">
      <nav aria-label={t('breadcrumb')}>
        <Back />
      </nav>
      {note && (
        <p className="lt-hint" role="note">
          {note}
        </p>
      )}
      <section aria-label={t('courseSummary')}>
        <h3>{t('courseSummary')}</h3>
        <p className="lt-hint" lang="und">
          {data.summary ?? t('courseNoSummary')}
        </p>
      </section>
      <section aria-label={t('courseSyllabus')}>
        <h3>{t('courseSyllabus')}</h3>
        {data.pacing && (
          <p className="lt-hint" data-testid="course-pacing">
            {t(data.pacing === 'self_paced' ? 'pacingSelf' : 'pacingInstructor')}
          </p>
        )}
        {data.sections.length === 0 ? (
          <p className="lt-hint">{t('outlineEmpty')}</p>
        ) : (
          <ol className="lt-stack">
            {data.sections.map((section, si) => (
              <li key={si} className="lt-stack">
                <strong lang="und">{section.title}</strong>
                <SectionRelease release={section.release} />
                <ul className="lt-stack">
                  {section.items.map((item, ii) =>
                    item.kind === 'subheader' ? (
                      <li key={ii} lang="und">
                        <em>{item.title}</em>
                      </li>
                    ) : (
                      <li key={ii} className="lt-stack lt-indent" data-indent={item.indent} data-lock={item.lock ?? 'none'}>
                        {item.kind === 'assignment' && item.lock === null ? (
                          <a className="lt-link" href={academyAssignmentHref(data.slug, item.id)} lang="und">
                            {item.title}
                          </a>
                        ) : (
                          <span lang="und">{item.title}</span>
                        )}
                        <span data-testid="academy-lms-meta" className="lt-actions lt-hint">
                          <span>{t(OUTLINE_KINDS[item.kind])}</span>
                          {item.lock && <span>{t(LOCKS[item.lock])}</span>}
                        </span>
                      </li>
                    ),
                  )}
                </ul>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

function Failed({ failure, retry }: { failure: Parameters<typeof AcademyRefusal>[0]['failure']; retry: () => void }) {
  return (
    <Section title={copyText('academy.learning')}>
      <AcademyRefusal failure={failure} retry={retry} />
      <Back />
    </Section>
  );
}

export function AcademyAuthoredCourse({ slug, signedIn }: { slug: string; signedIn: boolean }) {
  const api = useApi();
  const { t } = copy.useCopy();
  const course = useResource(
    (signal) =>
      signedIn ? api.call(ACADEMY_AUTHORED_COURSE, { slug }, { signal }) : api.call(ACADEMY_PUBLIC_AUTHORED_COURSE, { slug }, { signal }),
    `authored-course:${signedIn ? 'in' : 'out'}:${slug}`,
  );
  const [purchases, setPurchases] = useState(0);
  const settlePurchase = () => {
    setPurchases((n) => n + 1);
    course.reload();
  };
  const ready = course.resource.status === 'ready' ? course.resource.data : null;
  const last = useKept(ready);
  if (course.resource.status === 'failed') return <Failed failure={course.resource.failure} retry={course.reload} />;
  const data = ready ?? last;
  if (!data) return <Waiting />;
  return (
    <div className="lt-stack" data-academy-authored-course={data.slug}>
      <Section title={data.title}>
        <AuthoredCourseBody data={data} />
      </Section>
      <Section title={t('courseEnrol')}>
        <div className="lt-stack">
          <PriceLine data={data} />
          {signedIn ? (
            <AcademyCourseEnrol key={`enrol:${purchases}`} slug={data.slug} source="authored" onSettled={course.reload} />
          ) : (
            <a className="lt-button lt-button-primary" href={academyCourseSignInHref(data.slug)}>
              {t('courseSignInToEnrol')}
            </a>
          )}
        </div>
      </Section>
      {signedIn && data.pricing === 'paid' && <AcademyCoursePurchase slug={data.slug} onSettled={settlePurchase} />}
      {signedIn && <CourseTeamContact courseSlug={data.slug} />}
    </div>
  );
}

export function AcademyLinkedCourse({ slug, linkKey }: { slug: string; linkKey: string }) {
  const api = useApi();
  const { t } = copy.useCopy();
  const course = useResource(
    (signal) => api.call(ACADEMY_PUBLIC_COURSE_BY_LINK, { slug, key: linkKey }, { signal }),
    `linked-course:${slug}:${linkKey}`,
  );
  if (course.resource.status === 'loading') return <Waiting />;
  if (course.resource.status === 'failed') return <Failed failure={course.resource.failure} retry={course.reload} />;
  const data = course.resource.data;
  return (
    <div className="lt-stack" data-academy-linked-course={data.slug}>
      <Section title={data.title}>
        <AuthoredCourseBody data={data} note={t('linkedNote')} />
      </Section>
      <Section title={t('courseEnrol')}>
        <div className="lt-stack">
          <PriceLine data={data} />
          <LinkedCourseEnrol slug={data.slug} state={data.state} />
        </div>
      </Section>
    </div>
  );
}

function LinkedCourseEnrol({ slug, state }: { slug: string; state: string }) {
  const { t } = copy.useCopy();
  if (state !== 'published') return <p className="lt-hint">{t('linkedNotPublished')}</p>;
  return (
    <a className="lt-button lt-button-primary" href={academyCourseHref(slug)}>
      {t('linkedOpenPublic')}
    </a>
  );
}
