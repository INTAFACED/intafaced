/**
 * Unit card — notify.inboxPolicy reports owner values and never invents one
 *
 * 1. Promise: blank page size / unread cap report null with their typed code;
 *    blank retention keeps every row; set values come back as set.
 * 2. Break: `cap ?? 99` shows a "99+" bell nobody chose.
 * 3. Done bar: unset -> null + code; assertNotifyUnreadCap refuses blank / 0 / NaN.
 * 4. Class N
 * 5. Paths: services/svc-notify/src/inbox-policy.ts, router.ts
 */
import { describe, expect, it } from 'vitest';
import {
  BLANK_INBOX_SETTINGS,
  NOTIFY_UNREAD_CAP_UNSET,
  NotifyUnreadCapUnsetError,
  assertNotifyUnreadCap,
  describeInboxPolicy,
} from './inbox-policy.js';

describe('describeInboxPolicy', () => {
  it('reports every blank value as unset and invents none', () => {
    expect(describeInboxPolicy(BLANK_INBOX_SETTINGS)).toEqual({
      pageSize: null,
      pageSizeUnsetCode: 'notify.list_limit_unset',
      unreadCap: null,
      unreadCapUnsetCode: NOTIFY_UNREAD_CAP_UNSET,
      retentionDays: null,
      retention: 'keeps_every_row',
      inventsLimits: false,
    });
  });

  it('treats 0, negatives and NaN as unset', () => {
    expect(describeInboxPolicy({ pageSize: 0, unreadCap: -1, retentionDays: Number.NaN })).toMatchObject({
      pageSize: null,
      unreadCap: null,
      retentionDays: null,
    });
  });
});

describe('assertNotifyUnreadCap', () => {
  it.each([null, undefined, 0, -3, Number.NaN, Number.POSITIVE_INFINITY])('refuses %s with notify.unread_cap_unset', (blank) => {
    expect(() => assertNotifyUnreadCap(blank)).toThrow(NotifyUnreadCapUnsetError);
  });
});
