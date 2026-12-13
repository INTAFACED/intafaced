import type { AcademyLesson, AcademyLessonBlock, AcademyLessonRevision } from '@intafaced/contracts/academy-courses';
import type { Part } from '@/lib/part';

export type { AcademyLesson, AcademyLessonBlock, AcademyLessonRevision };

export interface LessonView {
  readonly lesson: Part<AcademyLesson>;
  readonly asOf: string;
}

export type LessonDeskReply =
  | { readonly ok: true; readonly what: string; readonly lesson: AcademyLesson }
  | {
      readonly ok: false;
      readonly title: string;
      readonly body: string;
      readonly next: string;
      readonly code: string | null;
      readonly changed: 'no' | 'unknown';
      readonly problems?: readonly { readonly block: number | null; readonly problem: string }[];
    };

export const liveOf = (lesson: AcademyLesson): AcademyLessonRevision | null =>
  lesson.item.liveRevision === null ? null : (lesson.revisions.find((r) => r.revision === lesson.item.liveRevision) ?? null);
