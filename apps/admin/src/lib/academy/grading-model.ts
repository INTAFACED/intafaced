import type { AcademyBulkGradeResult, AcademyGradingQueue, AcademyGradingRow } from '@intafaced/contracts/academy-courses';
import type { Part } from '@/lib/part';

export type { AcademyBulkGradeResult, AcademyGradingQueue, AcademyGradingRow };

export interface GradingView {
  readonly queue: Part<AcademyGradingQueue>;
  readonly asOf: string;
}

export type GradingDeskReply =
  | { readonly ok: true; readonly what: string; readonly queue: AcademyGradingQueue; readonly bulk?: AcademyBulkGradeResult }
  | {
      readonly ok: false;
      readonly title: string;
      readonly body: string;
      readonly next: string;
      readonly code: string | null;
      readonly changed: 'no' | 'unknown';
    };
