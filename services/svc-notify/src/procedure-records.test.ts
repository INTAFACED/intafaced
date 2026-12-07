import { describe, expect, it } from 'vitest';
import { NOTIFY_INBOX_POLICY } from '@intafaced/contracts/notify-inbox-policy';
import { createNotifyRouter } from './router.js';
import type { NotifyService } from './notify-service.js';

/** Each call svc-notify serves from a written record is mounted with that record's own schemas, never a copy. */
describe('svc-notify serves its recorded calls from their records', () => {
  const router = createNotifyRouter({} as NotifyService, undefined, undefined, undefined, {
    pageSize: 20,
    unreadCap: 99,
    retentionDays: null,
  });

  it('answers the owner values through the record, and blank ones as null with their codes', async () => {
    const set = await router.createCaller({} as never).notify.inboxPolicy();
    expect(NOTIFY_INBOX_POLICY.output.parse(set)).toMatchObject({ pageSize: 20, unreadCap: 99, pageSizeUnsetCode: null });
    const blank = await createNotifyRouter({} as NotifyService)
      .createCaller({} as never)
      .notify.inboxPolicy();
    expect(blank).toMatchObject({
      pageSize: null,
      pageSizeUnsetCode: 'notify.list_limit_unset',
      unreadCap: null,
      unreadCapUnsetCode: 'notify.unread_cap_unset',
    });
  });
});
