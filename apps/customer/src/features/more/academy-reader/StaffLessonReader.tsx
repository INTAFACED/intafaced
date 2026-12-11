import type { AcademyLessonBlock, AcademyPublicLesson } from '@intafaced/contracts/academy-courses';
import { usePreferences } from '../../../shared/preferences';
import { academyLmsCopy as copy } from '../academy-lms-copy';
import { formatDay } from '../academy-lms';
import { Section } from '../volt-parts';
import { LessonBody } from './lesson-body';

/** A lesson staff wrote in a course and gave an address (AC-articles-02): its blocks as written, in order. */
function LessonBlock({ block, title }: { block: AcademyLessonBlock; title: string }) {
  const { t } = copy.useCopy();
  switch (block.type) {
    case 'text':
      return <LessonBody body={block.markdown} title={title} />;
    case 'code':
      return (
        <pre>
          <code>{block.source}</code>
        </pre>
      );
    case 'image':
      return (
        <p>
          <a className="lt-link" href={block.url} target="_blank" rel="noreferrer noopener">
            {block.alt}
          </a>
        </p>
      );
    case 'audio':
      return (
        <p>
          <a className="lt-link" href={block.url} target="_blank" rel="noreferrer noopener">
            {block.title}
          </a>
        </p>
      );
    case 'pdf':
      return (
        <p>
          <a className="lt-link" href={block.url} target="_blank" rel="noreferrer noopener">
            {t('lessonPdf', { title: block.title })}
          </a>
        </p>
      );
  }
}

/** The dates a lesson has: when learners first saw it, and its update only once a later publish changed it. */
export function LessonDates({ publishedAt, updatedAt }: { publishedAt: string; updatedAt: string | null }) {
  const { Copy } = copy.useCopy();
  const { language } = usePreferences();
  return (
    <div data-testid="academy-lesson-dates" className="lt-actions lt-hint">
      <time dateTime={publishedAt}>
        <Copy k="lessonPublishedOn" params={{ date: formatDay(publishedAt, language) }} />
      </time>
      {updatedAt !== null && (
        <time dateTime={updatedAt}>
          <Copy k="lessonUpdatedOn" params={{ date: formatDay(updatedAt, language) }} />
        </time>
      )}
    </div>
  );
}

export function StaffLesson({ lesson, signIn }: { lesson: AcademyPublicLesson; signIn: React.ReactNode }) {
  const { t, Copy } = copy.useCopy();
  return (
    <Section title={lesson.title} className="lt-stack">
      <nav className="lt-actions" aria-label={t('breadcrumb')}>
        <a className="lt-link lt-link-alone" href="/academy">
          <Copy k="crumbAcademy" />
        </a>
        <span aria-hidden="true">/</span>
        <a className="lt-link lt-link-alone" href={`/academy/learning/course/${encodeURIComponent(lesson.course.slug)}`} lang="und">
          {t('lessonInCourse', { course: lesson.course.title })}
        </a>
      </nav>
      <LessonDates publishedAt={lesson.publishedAt} updatedAt={lesson.updatedAt} />
      <article data-testid="more-body" className="lt-prose" lang="und">
        {lesson.blocks.map((block, i) => (
          <LessonBlock key={i} block={block} title={lesson.title} />
        ))}
      </article>
      {signIn}
    </Section>
  );
}
