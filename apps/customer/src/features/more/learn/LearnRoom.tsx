import type { ReactNode } from 'react';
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
import { learnCopy } from './learn-copy';
import './learn.css';

/** How many items a course shows as cards, and how many more as the "more to learn" list (the redesign's 3 and 4). */
export const CARDS = 3;
export const MORE = 4;

type ItemState = AcademyCourseOutline['items'][number]['state'];
type Retry = () => void;

const itemHref = (slug: string) => `/academy/${encodeURIComponent(slug)}`;

/**
 * Learn (intafaced issue 14391, the redesign's S24): the Academy's public index. A hero, then one section per published
 * course: its first items as cards, the next ones as a list, and a link to the whole course. Signed in, the courses the
 * person is enrolled in come first, and an enrolled course's cards say which items are done, started or locked. Nothing
 * here writes; every figure is the service's own.
 */
export function LearnRoom({ signedIn }: { signedIn: boolean }) {
  return signedIn ? <SignedInLearn /> : <LearnPage mine={null} />;
}

function SignedInLearn() {
  const api = useApi();
  const { userId } = useSession();
  const mine = useResource((signal) => api.call(ACADEMY_MY_LEARNING, undefined, { signal }), `learn-my-learning:${userId}`);
  return <LearnPage mine={mine.resource} retryMine={mine.reload} />;
}

function LearnPage({ mine, retryMine }: { mine: Resource<AcademyMyCourse[]> | null; retryMine?: Retry }) {
  const api = useApi();
  const courses = useResource((signal) => api.call(ACADEMY_PUBLIC_COURSES, undefined, { signal }), 'learn-public-courses');
  const enrolled = mine?.status === 'ready' ? mine.data : [];
  return (
    <div className="learn" data-learn="true">
      <LearnHero />
      {mine ? <YourCourses mine={mine} retry={retryMine} /> : null}
      <CourseList resource={courses.resource} retry={courses.reload}>
        {(card) => <CourseSection key={card.slug} card={card} enrolled={enrolled.find((row) => row.slug === card.slug)} />}
      </CourseList>
      <AcademyLinks />
    </div>
  );
}

/** The banner: the page's name on its strip, then its heading and the line under it, over the drawn rays. */
export function LearnHero() {
  const { t } = learnCopy.useCopy();
  return (
    <header className="learn-hero">
      <p className="learn-hero-strip">{t('eyebrow')}</p>
      <div className="learn-hero-body">
        <h1 className="learn-hero-title">{t('headline')}</h1>
        <p className="learn-hero-lead">{t('lead')}</p>
      </div>
    </header>
  );
}

/** The published courses: waiting (with the cards' places held), the refusal, nothing published, or one section each. */
export function CourseList({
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

/** A section still reading: the heading's and the three cards' places, so the page does not jump when it lands. */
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

/** One course's section. An enrolled course also reads its outline, so its cards carry the person's own state. */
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
  // The outline only adds the person's marks: while it reads or if it fails, the course shows as anyone sees it.
  const states = outline.resource.status === 'ready' ? new Map(outline.resource.data.items.map((row) => [row.slug, row.state])) : null;
  return <CourseSectionView card={card} course={course} retry={retry} states={states} />;
}

/** Pure: a course's section as its reads say it. */
export function CourseSectionView({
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
        <h2 id={headingId} className="learn-head-title">
          {name}
        </h2>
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
                <h3 className="learn-more-title">{t('moreToLearn')}</h3>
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

/** Signed in: the courses the person is enrolled in, with their own progress and where Continue goes. */
export function YourCourses({ mine, retry }: { mine: Resource<AcademyMyCourse[]>; retry?: Retry }) {
  const lms = academyLmsCopy.useCopy();
  const { t } = learnCopy.useCopy();
  return (
    <section className="learn-section" aria-labelledby="learn-your-courses" data-learn-mine="true">
      <div className="learn-head">
        <h2 id="learn-your-courses" className="learn-head-title">
          {t('yourCourses')}
        </h2>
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

/** The rest of the Academy, one row per section, each at its own address. */
export function AcademyLinks() {
  const { t } = learnCopy.useCopy();
  const rows = [
    ['/academy/learning', t('academyLearning')],
    ['/academy/certificates', t('academyCertificates')],
    ['/academy/rooms', t('academyRooms')],
    ['/academy/videos', t('academyVideos')],
    ['/academy/programmes', t('academyProgrammes')],
  ] as const;
  return (
    <section className="learn-section" aria-labelledby="learn-academy" data-learn-academy="true">
      <div className="learn-head">
        <h2 id="learn-academy" className="learn-head-title">
          {t('academyTitle')}
        </h2>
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
