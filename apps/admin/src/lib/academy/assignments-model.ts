import type { AcademyAdminAssignment } from '@intafaced/contracts/academy-courses';
import type { Part } from '@/lib/part';

export type { AcademyAdminAssignment };

export interface AssignmentView {
  readonly assignment: Part<AcademyAdminAssignment>;
  readonly asOf: string;
}

export type AssignmentDeskReply =
  | { readonly ok: true; readonly what: string; readonly assignment: AcademyAdminAssignment }
  | {
      readonly ok: false;
      readonly title: string;
      readonly body: string;
      readonly next: string;
      readonly code: string | null;
      readonly changed: 'no' | 'unknown';
    };
