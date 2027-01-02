import {
  CHANNEL_IDS,
  ChannelRefusal,
  OUT_OF_APP_CHANNELS,
  type ChannelId,
  type NotificationChannel,
  type OutOfAppChannel,
  type RefusalCode,
} from './channel.js';
import { InAppChannel, UnconfiguredChannel } from './gateway.js';
import { EmailChannel, PushChannel, SmsChannel } from './adapters.js';
import { TestOutboxEmailChannel, TestOutboxPushChannel, testEmailOutbox, testPushOutbox } from './test-outbox.js';
import { socketIdForChannel, type NotifyChannelSocketId } from './mountain-vs-sockets.js';

export interface ChannelEnv {
  readonly NOTIFY_EMAIL_GATEWAY_URL?: string | undefined;
  readonly NOTIFY_EMAIL_GATEWAY_TOKEN?: string | undefined;
  readonly NOTIFY_EMAIL_FROM?: string | undefined;
  readonly NOTIFY_PUBLIC_ORIGIN?: string | undefined;
  readonly NOTIFY_PUSH_GATEWAY_URL?: string | undefined;
  readonly NOTIFY_PUSH_GATEWAY_TOKEN?: string | undefined;
  readonly NOTIFY_SMS_GATEWAY_URL?: string | undefined;
  readonly NOTIFY_SMS_GATEWAY_TOKEN?: string | undefined;
  readonly NOTIFY_GATEWAY_TIMEOUT_MS: number;
  readonly NOTIFY_SMS_MAX_CHARS?: number | undefined;
  readonly NOTIFY_REQUIRED_CHANNELS?: string | undefined;
  readonly NOTIFY_OUT_OF_APP_ENABLED?: boolean | undefined;
  readonly NOTIFY_EMAIL_TEST_OUTBOX?: string | undefined;
  readonly NOTIFY_PUSH_TEST_OUTBOX?: string | undefined;
  readonly APP_ENV?: string | undefined;
}

export const GATEWAY_ENV = {
  email: { url: 'NOTIFY_EMAIL_GATEWAY_URL', token: 'NOTIFY_EMAIL_GATEWAY_TOKEN' },
  push: { url: 'NOTIFY_PUSH_GATEWAY_URL', token: 'NOTIFY_PUSH_GATEWAY_TOKEN' },
  sms: { url: 'NOTIFY_SMS_GATEWAY_URL', token: 'NOTIFY_SMS_GATEWAY_TOKEN' },
} as const satisfies Record<OutOfAppChannel, { url: string; token: string }>;

export const DEFAULT_SMS_MAX_CHARS = 480;

export function parseRequiredChannels(
  raw: string | undefined,
): { ok: true; channels: readonly OutOfAppChannel[] } | { ok: false; invalid: readonly string[] } {
  if (raw === undefined) return { ok: true, channels: [] };

  const parts = raw
    .split(',')
    .map((p) => p.trim().toLowerCase())
    .filter((p) => p.length > 0);

  if (parts.length === 1 && parts[0] === 'none') return { ok: true, channels: [] };

  if (parts.length === 0) return { ok: false, invalid: [raw] };

  const invalid = parts.filter((p) => !(OUT_OF_APP_CHANNELS as readonly string[]).includes(p));
  if (invalid.length > 0) return { ok: false, invalid };

  return { ok: true, channels: [...new Set(parts as OutOfAppChannel[])] };
}

export interface ChannelStatus {
  readonly channel: ChannelId;
  readonly configured: boolean;
  readonly available: boolean;
  readonly reason: RefusalCode | null;
  readonly requires: readonly string[];
  readonly required: boolean;
  readonly socket: NotifyChannelSocketId | null;
}

export class ChannelRegistry {
  private readonly channels: Map<ChannelId, NotificationChannel>;
  private readonly required: ReadonlySet<ChannelId>;
  private readonly outOfAppEnabled: boolean;

  constructor(channels: readonly NotificationChannel[], required: readonly OutOfAppChannel[] = [], outOfAppEnabled = true) {
    this.channels = new Map(channels.map((c) => [c.channel, c]));
    this.required = new Set<ChannelId>(required);
    this.outOfAppEnabled = outOfAppEnabled;

    for (const id of CHANNEL_IDS) {
      if (!this.channels.has(id)) {
        throw new Error(
          `ChannelRegistry is missing "${id}". Every channel must be registered — an absent channel cannot refuse, ` +
            'and a channel that cannot refuse is a channel that drops messages silently.',
        );
      }
    }

    for (const id of this.required) {
      if (this.raw(id).unavailableReason !== null) {
        throw new Error(
          `ChannelRegistry: "${id}" is listed in NOTIFY_REQUIRED_CHANNELS but has no credentials. ` +
            'A deployment that depends on this channel must not start without it — either configure it, or stop requiring it.',
        );
      }
    }
  }

  private raw(channel: ChannelId): NotificationChannel {
    return this.channels.get(channel)!;
  }

  get(channel: ChannelId): NotificationChannel {
    const adapter = this.raw(channel);
    if (this.outOfAppEnabled || adapter.channel === 'inapp') return adapter;
    return {
      channel: adapter.channel,
      unavailableReason: adapter.unavailableReason,
      deliver: async () => {
        throw new ChannelRefusal(adapter.channel, 'channel.disabled');
      },
    };
  }

  private blockedReason(channel: NotificationChannel): RefusalCode | null {
    if (channel.unavailableReason !== null) return channel.unavailableReason;
    if (!this.outOfAppEnabled && channel.channel !== 'inapp') return 'channel.disabled';
    return null;
  }

  private doorReason(channel: NotificationChannel): RefusalCode | null {
    const blocked = this.blockedReason(channel);
    if (blocked !== null) return blocked;
    if (
      channel.channel !== 'inapp' &&
      !(channel instanceof TestOutboxEmailChannel) &&
      !(channel instanceof TestOutboxPushChannel) &&
      channel.probed !== true
    )
      return 'channel.unprobed';
    return null;
  }

  async probeAll(): Promise<void> {
    await Promise.all(
      CHANNEL_IDS.map(async (id) => {
        const channel = this.raw(id);
        if (this.blockedReason(channel) !== null) return;
        if (typeof channel.probe === 'function') await channel.probe();
      }),
    );
  }

  availableChannels(): readonly ChannelId[] {
    return CHANNEL_IDS.filter((id) => this.doorReason(this.raw(id)) === null);
  }

  status(): readonly ChannelStatus[] {
    return CHANNEL_IDS.map((id) => {
      const channel = this.raw(id);
      const requires = channel instanceof UnconfiguredChannel ? channel.missingEnv : [];
      const reason = this.doorReason(channel);
      return {
        channel: id,
        configured: channel.unavailableReason !== 'channel.not_configured',
        available: reason === null,
        reason,
        requires,
        required: this.required.has(id),
        socket: socketIdForChannel(id),
      };
    });
  }
}

export function channelsFromEnv(env: ChannelEnv, fetchImpl: typeof fetch = fetch): ChannelRegistry {
  const channels: NotificationChannel[] = [new InAppChannel()];
  const timeoutMs = env.NOTIFY_GATEWAY_TIMEOUT_MS;

  for (const id of OUT_OF_APP_CHANNELS) {
    const names = GATEWAY_ENV[id];
    const url = env[names.url as keyof ChannelEnv] as string | undefined;
    const token = env[names.token as keyof ChannelEnv] as string | undefined;

    if (id === 'email' && !url && !token) {
      const outbox = testEmailOutbox(env.NOTIFY_EMAIL_TEST_OUTBOX, env.APP_ENV);
      if (outbox) {
        channels.push(new TestOutboxEmailChannel(outbox));
        continue;
      }
    }

    if (id === 'push' && !url && !token) {
      const outbox = testPushOutbox(env.NOTIFY_PUSH_TEST_OUTBOX, env.APP_ENV);
      if (outbox) {
        channels.push(new TestOutboxPushChannel(outbox));
        continue;
      }
    }

    if (!url || !token) {
      channels.push(new UnconfiguredChannel(id, [names.url, names.token]));
      continue;
    }

    const config = { url, token, timeoutMs };
    channels.push(
      id === 'email'
        ? new EmailChannel({ ...config, from: env.NOTIFY_EMAIL_FROM, site: env.NOTIFY_PUBLIC_ORIGIN }, fetchImpl)
        : id === 'push'
          ? new PushChannel(config, fetchImpl)
          : new SmsChannel({ ...config, maxChars: env.NOTIFY_SMS_MAX_CHARS ?? DEFAULT_SMS_MAX_CHARS }, fetchImpl),
    );
  }

  const required = parseRequiredChannels(env.NOTIFY_REQUIRED_CHANNELS);
  if (!required.ok) {
    throw new Error(`NOTIFY_REQUIRED_CHANNELS names channels that do not exist: ${required.invalid.join(', ')}`);
  }

  return new ChannelRegistry(channels, required.channels, env.NOTIFY_OUT_OF_APP_ENABLED ?? true);
}
