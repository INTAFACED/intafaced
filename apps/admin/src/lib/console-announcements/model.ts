import {
  announcementActiveOutputSchema,
  announcementsListOutputSchema,
  type AnnouncementActive,
  type AnnouncementKind,
  type AnnouncementsList,
} from '@intafaced/contracts/ops-console-announcements';

export type OpsRead<T> =
  | { readonly kind: 'read'; readonly data: T }
  | { readonly kind: 'unconfigured' }
  | { readonly kind: 'unknown'; readonly message: string; readonly code: string | null };

export type AnnouncementsView = OpsRead<AnnouncementsList>;
export type ActiveAnnouncementView = OpsRead<AnnouncementActive>;

export function readAnnouncementsList(raw: unknown): AnnouncementsList | null {
  const parsed = announcementsListOutputSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function readActiveAnnouncement(raw: unknown): AnnouncementActive | null {
  const parsed = announcementActiveOutputSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export const KIND_TONE: Readonly<Record<AnnouncementKind, 'info' | 'warn' | 'danger' | 'ok'>> = {
  information: 'info',
  warning: 'warn',
  error: 'danger',
  success: 'ok',
};

export const KIND_LABEL: Readonly<Record<AnnouncementKind, string>> = {
  information: 'Information',
  warning: 'Warning',
  error: 'Error',
  success: 'Success',
};

export type AnnouncementDeskReply =
  | { readonly ok: true; readonly what: string }
  | {
      readonly ok: false;
      readonly title: string;
      readonly body: string;
      readonly next: string;
      readonly code: string | null;
      readonly changed: 'no' | 'unknown';
    };
