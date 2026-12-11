import type { AcademyCourseGradebook } from '@intafaced/contracts/academy-course-gradebook';
import type { AcademyGradeReport, AcademyGradeReports } from '@intafaced/contracts/academy-grade-reports';
import type { Part } from '@/lib/part';

export type { AcademyCourseGradebook, AcademyGradeReport };

export interface GradebookView {
  readonly gradebook: Part<AcademyCourseGradebook>;
  readonly reports: Part<AcademyGradeReports>;
  readonly asOf: string;
}

export type GradebookDeskReply =
  | { readonly ok: true; readonly what: string; readonly gradebook: AcademyCourseGradebook }
  | { readonly ok: true; readonly what: string; readonly report: AcademyGradeReport }
  | {
      readonly ok: false;
      readonly title: string;
      readonly body: string;
      readonly next: string;
      readonly code: string | null;
      readonly changed: 'no' | 'unknown';
    };
