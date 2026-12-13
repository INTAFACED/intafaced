import type { AcademyFeaturedSlot, AcademyTopicList } from '@intafaced/contracts/academy-courses';
import type { Part } from '@/lib/part';

export interface HubView {
  readonly slot: Part<AcademyFeaturedSlot>;
  readonly topics: Part<AcademyTopicList>;
  readonly asOf: string;
}

export type HubDeskReply =
  | { readonly ok: true; readonly what: string }
  | {
      readonly ok: false;
      readonly title: string;
      readonly body: string;
      readonly next: string;
      readonly code: string | null;
      readonly changed: 'no' | 'unknown';
    };
