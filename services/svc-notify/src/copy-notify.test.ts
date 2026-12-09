/**
 * J-copy-bots-otc-03 #6: a follow that skipped a copy or stopped copying puts a notice in the follower's inbox, with the
 * reason in words and what they can do, once per event key, and no raw code.
 */
import { en } from '@intafaced/i18n';
import { COPY_SKIP_REASON_IDS, COPY_STOP_REASON_IDS, MemoryEventBus } from '@intafaced/events';
import { describe, expect, it } from 'vitest';
import { subscribeNotificationEvents } from './events.js';
import { NotifyService } from './notify-service.js';
import { MemoryNotifyStore } from './store.js';

const FOLLOWER = '11111111-1111-4111-8111-1111111111e1';
const LEADER = '22222222-2222-4222-8222-2222222222e2';
const FOLLOW = 'follow-e1';

async function wired() {
  const notify = new NotifyService(new MemoryNotifyStore(), { fanoutEnabled: true });
  const bus = new MemoryEventBus('svc-trade');
  await subscribeNotificationEvents(bus, notify);
  const inbox = async () => (await notify.list({ userId: FOLLOWER, limit: 20, unreadOnly: false })).items;
  const inboxOf = async (userId: string) => (await notify.list({ userId, limit: 20, unreadOnly: false })).items;
  return { bus, inbox, inboxOf };
}

/** The English text of a plain (not plural) catalog entry. */
const words = (key: string): string => {
  const text = (en as Readonly<Record<string, unknown>>)[key];
  if (typeof text !== 'string') throw new Error(`${key} is not a plain catalog string`);
  return text;
};

describe('copy notices (J-copy-bots-otc-03 #6)', () => {
  it('every reason has words with a next step and no raw code; the leader is never told', async () => {
    const keys = [
      'notify.trade.copy_skipped.title',
      'notify.trade.copy_stopped.title',
      ...COPY_SKIP_REASON_IDS.filter((r) => r !== 'paused' && r !== 'stopped').map((r) => `notify.trade.copy_skipped.body.${r}`),
      ...COPY_STOP_REASON_IDS.map((r) => `notify.trade.copy_stopped.body.${r}`),
      'notify.trade.copy_stopped.body.follower_close_only',
    ];
    for (const key of keys) {
      expect(words(key), key).toBeTruthy();
      expect(words(key), key).not.toMatch(/trade\.[a-z_]+/);
      if (key.includes('.body.')) expect(words(key), key).toMatch(/You can /);
    }
    expect(words('notify.trade.copy_skipped.title')).toMatch(/skipped a copy/);
    expect(words('notify.trade.copy_stopped.title')).toMatch(/stopped copying/);

    const { bus, inbox, inboxOf } = await wired();
    await bus.publish('copyStopped', {
      followId: FOLLOW,
      followerId: FOLLOWER,
      leaderId: LEADER,
      reason: 'lead_stopped',
      closeOnly: false,
      stoppedAt: '2026-10-30T08:00:00.000Z',
    });
    expect((await inbox()).map((n) => n.bodyKey)).toEqual(['notify.trade.copy_stopped.body.lead_stopped']);
    expect(await inboxOf(LEADER)).toEqual([]);
  });
});
