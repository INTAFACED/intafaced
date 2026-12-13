import { describe, expect, it } from 'vitest';
import type { NotificationChannel, OutboundMessage } from './channels/channel.js';
import { InAppChannel, UnconfiguredChannel } from './channels/gateway.js';
import { ChannelRegistry } from './channels/registry.js';
import { MemoryDeliveryStore, MemoryTargetStore } from './channel-store.js';
import { NotificationDispatcher } from './dispatch.js';
import { NotifyService } from './notify-service.js';
import { MemoryTemplateStore, MessageTemplates } from './ops-config/templates.js';
import { MemoryCommandLog } from './preferences/account.js';
import { openStatusMailer } from './status-page/mailer.js';
import { MemoryNotifyStore } from './store.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');

class RecordingEmail implements NotificationChannel {
  readonly channel = 'email' as const;
  readonly unavailableReason = null;
  readonly sent: OutboundMessage[] = [];
  async deliver(message: OutboundMessage) {
    this.sent.push(message);
    return { reference: `ref-${this.sent.length}` };
  }
}

describe('NOTIFY_OUT_OF_APP_ENABLED=false kill-switch', () => {
  it('refuses channel.disabled across registerTarget, template testSend, and status GatewayMailer', async () => {
    const email = new RecordingEmail();
    const registry = new ChannelRegistry(
      [
        new InAppChannel(),
        email,
        new UnconfiguredChannel('push', ['NOTIFY_PUSH_GATEWAY_URL', 'NOTIFY_PUSH_GATEWAY_TOKEN']),
        new UnconfiguredChannel('sms', ['NOTIFY_SMS_GATEWAY_URL', 'NOTIFY_SMS_GATEWAY_TOKEN']),
      ] as never,
      [],
      false,
    );
    expect(registry.status().find((s) => s.channel === 'email')?.reason).toBe('channel.disabled');

    const targets = new MemoryTargetStore();
    const deliveries = new MemoryDeliveryStore();
    const dispatcher = new NotificationDispatcher(registry, targets, deliveries, {
      maxAttempts: 3,
      outOfAppEnabled: false,
    } as never);
    const notify = new NotifyService(
      new MemoryNotifyStore(),
      { fanoutEnabled: true, verifyTtlMinutes: 15, verifyCodePepper: 'test-pepper-0123456789' } as never,
      { targets, deliveries, channels: registry, dispatcher } as never,
    );

    const reg = await notify.registerTarget({
      userId: 'u1',
      channel: 'email',
      address: 'u1@example.com',
      locale: 'en',
    } as never);
    expect(reg).toMatchObject({ status: 'refused', code: 'channel.disabled' });

    const templateStore = new MemoryTemplateStore();
    await templateStore.append({
      key: 'login_code',
      subject: 'TEST {{code}}',
      body: 'TEST code {{code}}',
      authorId: 'op-1',
      approvalId: 'appr-1',
      now: new Date(TEST_NOW_MS),
    } as never);
    const templates = new MessageTemplates(templateStore, null as never, new MemoryCommandLog(), {
      verifiedAddress: async () => ({ address: 'op@example.com', locale: 'en' }),
      channel: (c: never) => registry.get(c),
      status: () => registry.status(),
      disabled: async () => new Set(),
    } as never);
    const testSend = await templates.testSend('op-1', {
      key: 'login_code',
      channel: 'email',
      clientRequestId: 'req-1',
    } as never);
    expect(testSend).toMatchObject({ status: 'refused', code: 'channel.disabled' });

    const mailer = openStatusMailer({
      appEnv: 'prod',
      transport: undefined,
      outboxPath: undefined,
      email: registry.get('email'),
      publicOrigin: 'https://status.example.com',
    } as never);
    const statusMail = await mailer.send({
      to: 'sub@example.com',
      subject: 'TEST incident',
      text: 'TEST body',
      key: 'n1:s1:email',
    } as never);
    expect(statusMail).toEqual({ status: 'refused', code: 'channel.disabled' });
    expect(email.sent).toEqual([]);
  });
});
