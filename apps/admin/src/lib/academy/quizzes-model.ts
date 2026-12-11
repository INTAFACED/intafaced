import type { AcademyAdminCourseQuiz, AcademyCourseQuizReview } from '@intafaced/contracts/academy-course-quizzes';
import type { Part } from '@/lib/part';

export type { AcademyAdminCourseQuiz };

export interface QuizView {
  readonly quiz: Part<AcademyAdminCourseQuiz>;
  readonly reviews: Part<AcademyCourseQuizReview[]> | null;
  readonly asOf: string;
}

export type QuizDeskReply =
  | { readonly ok: true; readonly what: string; readonly quiz: AcademyAdminCourseQuiz }
  | {
      readonly ok: false;
      readonly title: string;
      readonly body: string;
      readonly next: string;
      readonly code: string | null;
      readonly changed: 'no' | 'unknown';
    };
