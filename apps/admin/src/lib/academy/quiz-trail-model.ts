import type {
  AcademyAdminCourseQuiz,
  AcademyCourseQuizAnalytics,
  AcademyCourseQuizAnswers,
  AcademyCurveCourseQuizResult,
  AcademyCourseQuizAttempts,
  AcademyCourseQuizQuestion,
  AcademyRescoreCourseQuizResult,
} from '@intafaced/contracts/academy-course-quizzes';
import type { Part } from '@/lib/part';

export type {
  AcademyAdminCourseQuiz,
  AcademyCourseQuizAnalytics,
  AcademyCurveCourseQuizResult,
  AcademyCourseQuizAttempts,
  AcademyCourseQuizQuestion,
};

export interface QuizTrailView {
  readonly quiz: Part<AcademyAdminCourseQuiz>;
  readonly attempts: Part<AcademyCourseQuizAttempts>;
  readonly analytics: Part<AcademyCourseQuizAnalytics> | null;
  readonly asOf: string;
}

export type QuizTrailReply =
  | {
      readonly ok: true;
      readonly what: string;
      readonly view: QuizTrailView;
      readonly rescored?: AcademyRescoreCourseQuizResult['rescored'];
      readonly curve?: AcademyCurveCourseQuizResult;
      readonly answers?: AcademyCourseQuizAnswers;
    }
  | {
      readonly ok: false;
      readonly title: string;
      readonly body: string;
      readonly next: string;
      readonly code: string | null;
      readonly changed: 'no' | 'unknown';
    };
