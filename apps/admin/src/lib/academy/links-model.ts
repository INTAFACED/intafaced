import type { AcademyCourseLearnerView, AcademyPrivateLink } from '@intafaced/contracts/academy-courses';
import type { Part } from '@/lib/part';

export interface PreviewView {
  readonly view: Part<AcademyCourseLearnerView>;
  readonly asOf: string;
}

export interface LinksView {
  readonly links: Part<AcademyPrivateLink[]>;
  readonly asOf: string;
}

export type LinksDeskReply =
  | { readonly ok: true; readonly what: string; readonly path: string | null }
  | {
      readonly ok: false;
      readonly title: string;
      readonly body: string;
      readonly next: string;
      readonly code: string | null;
      readonly changed: 'no' | 'unknown';
    };
