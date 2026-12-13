import type { AcademyCourseItemRules } from '@intafaced/contracts/academy-course-item-rules';
import type { Part } from '@/lib/part';

export type { AcademyCourseItemRules };

export interface ItemRulesView {
  readonly rules: Part<AcademyCourseItemRules>;
  readonly asOf: string;
}

export type ItemRulesDeskReply =
  | { readonly ok: true; readonly what: string; readonly rules: AcademyCourseItemRules }
  | {
      readonly ok: false;
      readonly title: string;
      readonly body: string;
      readonly next: string;
      readonly code: string | null;
      readonly changed: 'no' | 'unknown';
    };
