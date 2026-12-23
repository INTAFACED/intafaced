import { useId, type ReactNode, type Ref } from 'react';
import type {
  AcademyCourseOutline,
  AcademyMyCourse,
  AcademyPublicCourse,
  AcademyPublicCourseCard,
} from '@intafaced/contracts/academy-catalogue';
import { ACADEMY_PUBLIC_COURSES } from '@intafaced/contracts/academy-public-courses-procedures';
import { ACADEMY_PUBLIC_COURSE } from '@intafaced/contracts/academy-public-course-procedures';
import { ACADEMY_COURSE_OUTLINE } from '@intafaced/contracts/academy-course-outline-procedures';
import { ACADEMY_MY_LEARNING } from '@intafaced/contracts/academy-my-learning-procedures';
import { useApi, useSession } from '../../session';
import { useResource, type Resource } from '../../../shared/resource';
import { academyLmsCopy } from '../academy-lms-copy';
import { academyCourseHref } from '../academy-lms';
import { itemTypeLabel, pathLabel } from '../academy-labels';
import { AcademyRefusal } from '../academy-refusal';
import { ProgressMeter } from '../academy-kit-parts';
import { EmptyNote, Waiting } from '../volt-parts';
import { betaHidden } from '../../../app/feature-registry';
import { LearnDesk } from './LearnDesk';
import { learnCopy } from './learn-copy';
import './learn.css';

const CARDS = 3;
const MORE = 4;

type ItemState = AcademyCourseOutline['items'][number]['state'];
type Retry = () => void;

const itemHref = (slug: string) => `/academy/${encodeURIComponent(slug)}`;

export type LearnFrame = { title: string; back: ReactNode };

export function LearnPart({ headingRef, desk }: { headingRef?: Ref<HTMLHeadingElement>; desk?: LearnFrame }) {
  const { userId } = useSession();
  return userId ? (
    <SignedInLearn key={userId} headingRef={headingRef} desk={desk} />
  ) : (
    <LearnPage key="visitor" mine={null} headingRef={headingRef} desk={desk} />
  );
}

function SignedInLearn({ headingRef, desk }: { headingRef?: Ref<HTMLHeadingElement>; desk?: LearnFrame }) {
  const api = useApi();
  const { userId } = useSession();
  const mine = useResource((signal) => api.call(ACADEMY_MY_LEARNING, undefined, { signal }), `learn-my-learning:${userId}`);
  return <LearnPage mine={mine.resource} retryMine={mine.reload} headingRef={headingRef} desk={desk} />;
}

function LearnPage({
  mine,
  retryMine,
  headingRef,
  desk,
}: {
  mine: Resource<AcademyMyCourse[]> | null;
  retryMine?: Retry;
  headingRef?: Ref<HTMLHeadingElement>;
  desk?: LearnFrame;
}) {
  const { t } = learnCopy.useCopy();
  const heading = useId();
  const api = useApi();
  const courses = useResource((signal) => api.call(ACADEMY_PUBLIC_COURSES, undefined, { signal }), 'learn-public-courses');
  const enrolled = mine?.status === 'ready' ? mine.data : [];
  if (desk)
    return (
      <LearnDesk
        label={t('headline')}
        sideLabel={t('yourCourses')}
        title={desk.title}
        back={desk.back}
        side={
          <>
            {mine ? <YourCourses mine={mine} retry={retryMine} /> : null}
            <CourseIndex resource={courses.resource} enrolled={enrolled} />
            <AcademyLinks shownOnly />
          </>
        }
      >
        <section id="learn" className="learn" aria-labelledby={heading} data-learn="true" data-testid="learn">
          <header className="ln-learn-head">
            <h2 id={heading} className="app-head" ref={headingRef} tabIndex={-1}>
              {t('headline')}
            </h2>
            <p className="app-label app-t2">{t('lead')}</p>
          </header>
          <CourseList resource={courses.resource} retry={courses.reload}>
            {(card) => <CourseSection key={card.slug} card={card} enrolled={enrolled.find((row) => row.slug === card.slug)} />}
          </CourseList>
        </section>
      </LearnDesk>
    );
  return (
    <section id="learn" className="learn" aria-labelledby={heading} data-learn="true" data-testid="learn">
      <h2 id={heading} className="app-head" ref={headingRef} tabIndex={-1}>
        {t('headline')}
      </h2>
      <p className="app-label app-t2">{t('lead')}</p>
      {mine ? <YourCourses mine={mine} retry={retryMine} /> : null}
      <CourseList resource={courses.resource} retry={courses.reload}>
        {(card) => <CourseSection key={card.slug} card={card} enrolled={enrolled.find((row) => row.slug === card.slug)} />}
      </CourseList>
      <AcademyLinks />
    </section>
  );
}

function CourseList({
  resource,
  retry,
  children,
}: {
  resource: Resource<AcademyPublicCourseCard[]>;
  retry?: Retry;
  children: (card: AcademyPublicCourseCard) => ReactNode;
}) {
  const { t } = learnCopy.useCopy();
  if (resource.status === 'loading') return <SectionWaiting />;
  if (resource.status === 'failed')
    return (
      <div className="learn-section learn-note">
        <AcademyRefusal failure={resource.failure} retry={retry} />
      </div>
    );
  if (resource.data.length === 0)
    return (
      <div className="learn-section learn-note" data-learn-empty="true">
        <EmptyNote title={t('nothingPublished')}>{t('nothingPublishedBody')}</EmptyNote>
      </div>
    );
  return <div aria-label={t('coursesLabel')}>{resource.data.map((card) => children(card))}</div>;
}

function SectionWaiting() {
  return (
    <div className="learn-section" data-learn-waiting="true">
      <Waiting />
      <div className="learn-cards" aria-hidden="true">
        {Array.from({ length: CARDS }, (_, i) => (
          <span key={i} className="learn-card learn-card-ghost" />
        ))}
      </div>
    </div>
  );
}

function CourseSection({ card, enrolled }: { card: AcademyPublicCourseCard; enrolled?: AcademyMyCourse }) {
  const api = useApi();
  const course = useResource((signal) => api.call(ACADEMY_PUBLIC_COURSE, { slug: card.slug }, { signal }), `learn-course:${card.slug}`);
  if (enrolled)
    return <EnrolledCourseSection card={card} course={course.resource} retry={course.reload} itemSlug={enrolled.firstItemSlug} />;
  return <CourseSectionView card={card} course={course.resource} retry={course.reload} states={null} />;
}

function EnrolledCourseSection({
  card,
  course,
  retry,
  itemSlug,
}: {
  card: AcademyPublicCourseCard;
  course: Resource<AcademyPublicCourse>;
  retry: Retry;
  itemSlug: string;
}) {
  const api = useApi();
  const outline = useResource((signal) => api.call(ACADEMY_COURSE_OUTLINE, { itemSlug }, { signal }), `learn-outline:${itemSlug}`);
  const states = outline.resource.status === 'ready' ? new Map(outline.resource.data.items.map((row) => [row.slug, row.state])) : null;
  return <CourseSectionView card={card} course={course} retry={retry} states={states} />;
}

function CourseSectionView({
  card,
  course,
  retry,
  states,
}: {
  card: AcademyPublicCourseCard;
  course: Resource<AcademyPublicCourse>;
  retry?: Retry;
  states: ReadonlyMap<string, ItemState> | null;
}) {
  const lms = academyLmsCopy.useCopy();
  const { t } = learnCopy.useCopy();
  const name = pathLabel(lms.t, card.slug);
  const headingId = `learn-course-${card.slug}`;
  const ready = course.status === 'ready' ? course.data : null;
  const featured = ready ? ready.syllabus.slice(0, CARDS) : [];
  const more = ready ? ready.syllabus.slice(CARDS, CARDS + MORE) : [];
  return (
    <section className="learn-section" aria-labelledby={headingId} data-learn-course={card.slug}>
      <div className="learn-head">
        <h3 id={headingId} className="learn-head-title">
          {name}
        </h3>
        <p className="learn-head-lead" lang={ready?.summary ? 'und' : undefined}>
          {ready?.summary ?? lms.t('courseItems', { count: card.items, minutes: card.estimatedMinutes })}
        </p>
      </div>
      {course.status === 'loading' ? (
        <div className="learn-cards" aria-hidden="true">
          {Array.from({ length: CARDS }, (_, i) => (
            <span key={i} className="learn-card learn-card-ghost" />
          ))}
        </div>
      ) : course.status === 'failed' ? (
        <div className="learn-note">
          <AcademyRefusal failure={course.failure} retry={retry} />
        </div>
      ) : (
        <>
          <ul className="learn-cards" aria-label={name}>
            {featured.map((item, i) => {
              const state = states?.get(item.slug);
              return (
                <li key={item.slug}>
                  <a className="learn-card" href={itemHref(item.slug)} data-learn-card={item.slug} data-item-state={state}>
                    <span className="learn-card-mark" aria-hidden="true">
                      {String(i + 1).padStart(2, '0')}
                    </span>
                    <span className="learn-card-text">
                      <span className="learn-card-title" lang="und">
                        {item.title}
                      </span>
                      {item.summary ? (
                        <span className="learn-card-body" lang="und">
                          {item.summary}
                        </span>
                      ) : null}
                      <span className="learn-card-meta">
                        {t('itemMeta', { kind: itemTypeLabel(lms.t, item.type), minutes: item.estimatedMinutes })}
                        {state && state !== 'unlocked' ? <span className="learn-card-state"> · {stateLabel(state, t, lms.t)}</span> : null}
                      </span>
                    </span>
                  </a>
                </li>
              );
            })}
          </ul>
          <div className="learn-more">
            {more.length > 0 ? (
              <>
                <h4 className="learn-more-title">{t('moreToLearn')}</h4>
                <ol className="learn-more-list">
                  {more.map((item) => {
                    const state = states?.get(item.slug);
                    return (
                      <li key={item.slug}>
                        <a className="learn-more-row" href={itemHref(item.slug)} data-item-state={state}>
                          <span lang="und">{item.title}</span>
                          <span className="learn-more-end">
                            {state && state !== 'unlocked' ? stateLabel(state, t, lms.t) : null}
                            <span className="learn-caret" aria-hidden="true" />
                          </span>
                        </a>
                      </li>
                    );
                  })}
                </ol>
              </>
            ) : null}
            <a className="learn-see-all" href={academyCourseHref(card.slug)}>
              {t('seeCourse', { course: name })}
            </a>
          </div>
        </>
      )}
    </section>
  );
}

function stateLabel(
  state: ItemState,
  t: ReturnType<typeof learnCopy.useCopy>['t'],
  lms: ReturnType<typeof academyLmsCopy.useCopy>['t'],
): string {
  if (state === 'completed') return lms('outlineCompleted');
  if (state === 'started') return t('started');
  return t('locked');
}

function YourCourses({ mine, retry }: { mine: Resource<AcademyMyCourse[]>; retry?: Retry }) {
  const lms = academyLmsCopy.useCopy();
  const { t } = learnCopy.useCopy();
  return (
    <section className="learn-section" aria-labelledby="learn-your-courses" data-learn-mine="true">
      <div className="learn-head">
        <h3 id="learn-your-courses" className="learn-head-title">
          {t('yourCourses')}
        </h3>
        <p className="learn-head-lead">{t('yourCoursesLead')}</p>
      </div>
      {mine.status === 'loading' ? (
        <Waiting />
      ) : mine.status === 'failed' ? (
        <div className="learn-note">
          <AcademyRefusal failure={mine.failure} retry={retry} />
        </div>
      ) : mine.data.length === 0 ? (
        <div className="learn-note">
          <EmptyNote title={t('noCourses')} />
        </div>
      ) : (
        <ul className="learn-cards" aria-label={t('yourCourses')}>
          {mine.data.map((row) => {
            const progress = lms.t('myProgress', { completed: row.completed, items: row.items });
            return (
              <li key={row.slug}>
                <a
                  className="learn-card"
                  href={row.status === 'future_start' ? academyCourseHref(row.slug) : itemHref(row.resumeItemSlug ?? row.firstItemSlug)}
                  data-my-course={row.slug}
                >
                  <span className="learn-card-text">
                    <span className="learn-card-title">{pathLabel(lms.t, row.slug)}</span>
                    <span className="learn-card-body">{progress}</span>
                    <ProgressMeter percent={(row.completed / row.items) * 100} label={progress} />
                    <span className="learn-card-meta">
                      {row.status === 'future_start'
                        ? lms.t('myFutureStart')
                        : row.resumeItemSlug
                          ? lms.t('myContinue')
                          : lms.t('myStartCourse')}
                    </span>
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function CourseIndex({ resource, enrolled }: { resource: Resource<AcademyPublicCourseCard[]>; enrolled: readonly AcademyMyCourse[] }) {
  const lms = academyLmsCopy.useCopy();
  const { t } = learnCopy.useCopy();
  if (resource.status !== 'ready' || resource.data.length === 0) return null;
  return (
    <section className="learn-section" aria-labelledby="learn-course-index" data-learn-index="true">
      <div className="learn-head">
        <h3 id="learn-course-index" className="learn-head-title">
          {t('allCourses')}
        </h3>
      </div>
      <div className="learn-more">
        <ol className="learn-more-list">
          {resource.data.map((card) => {
            const mine = enrolled.find((row) => row.slug === card.slug);
            return (
              <li key={card.slug}>
                <a className="learn-more-row" href={`#learn-course-${card.slug}`}>
                  <span>{pathLabel(lms.t, card.slug)}</span>
                  <span className="learn-more-end">
                    {mine
                      ? lms.t('myProgress', { completed: mine.completed, items: mine.items })
                      : lms.t('courseItems', { count: card.items, minutes: card.estimatedMinutes })}
                    <span className="learn-caret" aria-hidden="true" />
                  </span>
                </a>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}

function AcademyLinks({ shownOnly = false }: { shownOnly?: boolean }) {
  const { t } = learnCopy.useCopy();
  const listed = [
    ['/academy/learning', t('academyLearning')],
    ['/academy/certificates', t('academyCertificates')],
    ['/academy/rooms', t('academyRooms')],
    ['/academy/videos', t('academyVideos')],
    ['/academy/programmes', t('academyProgrammes')],
  ] as const;
  const rows = shownOnly ? listed.filter(([href]) => !betaHidden(href)) : listed;
  if (rows.length === 0) return null;
  return (
    <section className="learn-section" aria-labelledby="learn-academy" data-learn-academy="true">
      <div className="learn-head">
        <h3 id="learn-academy" className="learn-head-title">
          {t('academyTitle')}
        </h3>
        <p className="learn-head-lead">{t('academyLead')}</p>
      </div>
      <div className="learn-more">
        <ol className="learn-more-list">
          {rows.map(([href, label]) => (
            <li key={href}>
              <a className="learn-more-row" href={href}>
                <span>{label}</span>
                <span className="learn-more-end">
                  <span className="learn-caret" aria-hidden="true" />
                </span>
              </a>
            </li>
          ))}
        </ol>
        <a className="learn-see-all" href="/academy">
          {t('seeAcademy')}
        </a>
      </div>
    </section>
  );
}
