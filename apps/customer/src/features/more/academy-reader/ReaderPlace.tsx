import type { AcademyLocalizedItem } from '@intafaced/contracts/academy-learner-procedures';
import { Pairs, Pane, Press } from '@intafaced/ui/app';
import { isAcademyPath, lessonStatus, pathProgress } from '../academy-lms';
import { academyLmsCopy } from '../academy-lms-copy';
import { pathLabel } from '../academy-labels';
import type { LearningState } from '../academy-learning-state';
import { lessonHeadings } from './lesson-body';
import { readerDeskCopy } from './reader-desk-copy';

function showPart(index: number) {
  const part = document.querySelectorAll('article[data-testid="more-body"] h3')[index];
  part?.scrollIntoView({ block: 'start' });
}

export function ReaderPlace({ state }: { state: LearningState }) {
  const { reader, overview } = state;
  const lesson = reader.resource.status === 'ready' ? reader.resource.data : null;
  return lesson ? <LessonPlace lesson={lesson} overview={overview.resource.status === 'ready' ? overview.resource.data : null} /> : null;
}

type Overview = Extract<LearningState['overview']['resource'], { status: 'ready' }>['data'];

function LessonPlace({ lesson, overview }: { lesson: AcademyLocalizedItem; overview: Overview | null }) {
  const { t } = readerDeskCopy.useCopy();
  const { t: lms } = academyLmsCopy.useCopy();
  const course = overview?.lessons.filter((row) => row.path === lesson.path) ?? [];
  const progress = overview ? pathProgress(course, overview.tracking) : null;
  const left = overview
    ? course.filter((row) => lessonStatus(row.slug, overview.tracking) !== 'recorded').reduce((sum, row) => sum + row.estimatedMinutes, 0)
    : 0;
  const parts = lessonHeadings(lesson.body, lesson.title);
  const name = isAcademyPath(lesson.path) ? pathLabel(lms, lesson.path) : lesson.path;
  return (
    <>
      <Pane title={t('place')} testId="reader-place">
        <Pairs
          label={t('placeOf', { course: name })}
          items={[
            { key: 'this', label: t('thisLesson'), value: t('minutes', { minutes: lesson.estimatedMinutes }) },
            ...(progress && progress.percent !== null
              ? [
                  {
                    key: 'done',
                    label: t('done'),
                    value: t('doneOf', { recorded: progress.recorded, total: progress.total }),
                  },
                  { key: 'left', label: t('left'), value: left > 0 ? t('minutes', { minutes: left }) : t('nothingLeft') },
                ]
              : []),
          ]}
        />
      </Pane>
      {parts.length > 1 && (
        <Pane title={t('onPage')} testId="reader-parts">
          <ol className="ln-parts" lang={lesson.locale}>
            {parts.map((part, index) => (
              <li key={`${index}:${part}`}>
                <Press onClick={() => showPart(index)}>{part}</Press>
              </li>
            ))}
          </ol>
        </Pane>
      )}
    </>
  );
}
