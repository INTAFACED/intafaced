import { createHash, createHmac } from 'node:crypto';
import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { createNotifyRouter } from './router.js';
import { MemoryNotifyStore } from './store.js';
import { MemoryDeliveryStore, MemoryTargetStore, type UpsertTargetInput } from './channel-store.js';
import { NotifyService, type NotifyServiceOptions } from './notify-service.js';
import { NotificationDispatcher } from './dispatch.js';
import { ChannelRegistry } from './channels/registry.js';
import { InAppChannel, UnconfiguredChannel } from './channels/gateway.js';
import type { DeliveryReceipt, NotificationChannel, OutboundMessage } from './channels/channel.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const PEPPER = 'test-verify-pepper';
const OTHER_PEPPER = 'other-verify-pepper';

const USER = '11111111-1111-4111-8111-111111111111';

class CapturingTargetStore extends MemoryTargetStore {
  hashes: string[] = [];

  override async upsert(input: UpsertTargetInput) {
    this.hashes.push(input.verifyTokenHash);
    return super.upsert(input);
  }
}

class RecordingChannel implements NotificationChannel {
  readonly channel = 'email' as const;
  readonly unavailableReason = null;
  readonly bodies: string[] = [];

  async deliver(message: OutboundMessage): Promise<DeliveryReceipt> {
    this.bodies.push(message.body);
    return { reference: 'ref-1' };
  }
}

function codeFrom(body: string): string {
  const match = body.match(/\b(\d{6})\b/);
  if (!match?.[1]) throw new Error('confirmation body has no six-digit code');
  return match[1];
}

function make(targets: CapturingTargetStore, channel: RecordingChannel, extra: Record<string, unknown> = {}) {
  const store = new MemoryNotifyStore();
  const deliveries = new MemoryDeliveryStore();
  const channels = new ChannelRegistry([
    new InAppChannel(),
    channel,
    new UnconfiguredChannel('push', ['NOTIFY_PUSH_GATEWAY_URL', 'NOTIFY_PUSH_GATEWAY_TOKEN']),
    new UnconfiguredChannel('sms', ['NOTIFY_SMS_GATEWAY_URL', 'NOTIFY_SMS_GATEWAY_TOKEN']),
  ]);
  const dispatcher = new NotificationDispatcher(channels, targets, deliveries, { maxAttempts: 3, outOfAppEnabled: true });
  const notify = new NotifyService(store, { fanoutEnabled: true, verifyTtlMinutes: 15, ...extra } as NotifyServiceOptions, {
    targets,
    deliveries,
    channels,
    dispatcher,
  });
  return notify;
}

const registerInput = { userId: USER, channel: 'email' as const, address: 'a@b.c', locale: 'en' };

describe('verify-code pepper', () => {
  it('stores HMAC-SHA256 keyed by the pepper, not a bare SHA-256 of the code', async () => {
    const targets = new CapturingTargetStore();
    const channel = new RecordingChannel();
    const notify = make(targets, channel, { verifyCodePepper: PEPPER });

    const outcome = await notify.registerTarget(registerInput);
    expect(outcome.status).toBe('sent');

    const code = codeFrom(channel.bodies[0]!);
    const bare = createHash('sha256').update(code).digest('hex');
    const keyed = createHmac('sha256', PEPPER).update(code).digest('hex');
    expect(targets.hashes.at(-1)).not.toBe(bare);
    expect(targets.hashes.at(-1)).toBe(keyed);
    expect(await notify.verifyTarget(USER, 'email', code)).toEqual({ status: 'verified' });
  });

  it('does not verify a bare hash or a digest made with a different pepper', async () => {
    const targets = new CapturingTargetStore();
    const channel = new RecordingChannel();
    const issued = make(targets, channel, { verifyCodePepper: PEPPER });
    const outcome = await issued.registerTarget(registerInput);
    expect(outcome.status).toBe('sent');

    const code = codeFrom(channel.bodies[0]!);
    const other = make(targets, channel, { verifyCodePepper: OTHER_PEPPER });
    expect(await other.verifyTarget(USER, 'email', code)).toEqual({ status: 'rejected' });

    const bare = createHash('sha256').update(code).digest('hex');
    await targets.upsert({
      userId: USER,
      channel: 'email',
      address: 'a@b.c',
      locale: 'en',
      verifyTokenHash: bare,
      verifyExpiresAt: new Date(TEST_NOW_MS + 60_000),
    });
    expect(await issued.verifyTarget(USER, 'email', code)).toEqual({ status: 'rejected' });
  });

  it('blank or missing pepper refuses the hash call and writes nothing', async () => {
    for (const extra of [{}, { verifyCodePepper: '' }, { verifyCodePepper: '   ' }]) {
      const targets = new CapturingTargetStore();
      const channel = new RecordingChannel();
      const notify = make(targets, channel, extra);
      await expect(notify.registerTarget(registerInput)).rejects.toMatchObject({ code: 'notify.verify_code_pepper_unset' });
      expect(targets.hashes).toEqual([]);
      expect(await targets.list(USER)).toEqual([]);
      await expect(notify.verifyTarget(USER, 'email', '000000')).rejects.toMatchObject({ code: 'notify.verify_code_pepper_unset' });
    }
  });

  it.each(['register', 'verify'] as const)('the mounted %s door names an unset pepper before storage or delivery', async (operation) => {
    const targets = new CapturingTargetStore();
    const channel = new RecordingChannel();
    const notify = make(targets, channel);
    const secret = 'notify-pepper-router-fixture-secret-long';
    const principal = {
      sub: USER,
      userId: USER,
      sid: '22222222-2222-4222-8222-222222222222',
      scopes: ['notify:read', 'notify:write'],
      tier: 'none',
      mfa: false,
      expiresAt: new Date(TEST_NOW_MS + 60_000),
    } as Principal;
    const raw = encodePrincipal(principal);
    const context = createEdgeContext({ secret, serviceName: 'svc-notify' })({
      headers: {
        'x-intafaced-principal': raw,
        'x-intafaced-principal-sig': signPrincipalHeader(raw, secret, 'DE'),
        'x-intafaced-region': 'DE',
      },
      id: 'pepper-refusal',
    });
    const caller = createNotifyRouter(notify).createCaller(context);
    const result =
      operation === 'register'
        ? caller.notify.registerTarget({ channel: 'email', address: 'borrower@example.test', locale: 'en' })
        : caller.notify.verifyTarget({ channel: 'email', code: '000000' });
    await expect(result).rejects.toMatchObject({ code: 'PRECONDITION_FAILED', cause: { code: 'notify.verify_code_pepper_unset' } });
    expect(targets.hashes).toEqual([]);
    expect(await targets.list(USER)).toEqual([]);
    expect(channel.bodies).toEqual([]);
  });
});
