import { appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { ChannelDeliveryError, ChannelRefusal, type NotificationChannel } from '../channels/channel.js';

const STATUS_LOCAL_OUTBOX = 'local-outbox';

export type StatusMail = {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly key: string;
  readonly purpose?: 'status' | 'guest-verify';
};

export type MailOutcome =
  { readonly status: 'accepted' } | { readonly status: 'refused'; readonly code: string } | { readonly status: 'failed' };

export interface StatusMailer {
  readonly kind: 'gateway' | 'local-outbox' | null;
  readonly notConnected: 'vendor.email' | null;
  readonly origin: string;
  send(mail: StatusMail): Promise<MailOutcome>;
}

export class NoMailer implements StatusMailer {
  readonly kind = null;
  readonly notConnected = 'vendor.email' as const;
  readonly origin = '';
  async send(): Promise<MailOutcome> {
    return { status: 'refused', code: 'vendor.email' };
  }
}

class LocalOutboxMailer implements StatusMailer {
  readonly kind = 'local-outbox' as const;
  readonly notConnected = null;
  readonly origin = '';
  constructor(private readonly file: string) {}
  async send(mail: StatusMail): Promise<MailOutcome> {
    await mkdir(path.dirname(this.file), { recursive: true });
    const line = {
      purpose: mail.purpose ?? 'status',
      key: mail.key,
      to: mail.to,
      subject: mail.subject,
      text: mail.text,
      at: new Date().toISOString(),
    };
    await appendFile(this.file, `LOCAL-TEST ${JSON.stringify(line)}\n`, { mode: 0o600 });
    return { status: 'accepted' };
  }
}

class GatewayMailer implements StatusMailer {
  readonly kind = 'gateway' as const;
  readonly notConnected = null;
  constructor(
    private readonly channel: NotificationChannel,
    readonly origin: string,
  ) {}
  async send(mail: StatusMail): Promise<MailOutcome> {
    try {
      await this.channel.deliver({
        notificationId: mail.key,
        userId: 'status-subscriber',
        channel: 'email',
        kind: 'status.subscription',
        severity: 'info',
        titleKey: 'status.subscription.title',
        bodyKey: 'status.subscription.body',
        title: mail.subject,
        body: mail.text,
        href: null,
        locale: 'en',
        address: mail.to,
        idempotencyKey: mail.key,
      });
      return { status: 'accepted' };
    } catch (err) {
      if (err instanceof ChannelRefusal) return { status: 'refused', code: err.code };
      if (err instanceof ChannelDeliveryError) return { status: 'failed' };
      throw err;
    }
  }
}

export function openStatusMailer(input: {
  appEnv: string | undefined;
  transport: string | undefined;
  outboxPath: string | undefined;
  email: NotificationChannel | undefined;
  publicOrigin: string | undefined;
}): StatusMailer {
  const transport = input.transport?.trim() ?? '';
  if (transport !== '') {
    if (transport !== STATUS_LOCAL_OUTBOX) throw new Error('notify.status_mail_transport_refused: unknown transport');
    if (input.appEnv !== 'dev' && input.appEnv !== 'test')
      throw new Error('notify.status_mail_transport_refused: local-outbox is allowed only when APP_ENV is exactly dev or test');
    const file = input.outboxPath?.trim() ?? '';
    if (!file || !path.isAbsolute(file))
      throw new Error('notify.status_mail_transport_refused: NOTIFY_STATUS_MAIL_OUTBOX must be absolute');
    return new LocalOutboxMailer(file);
  }
  const origin = input.publicOrigin?.trim() ?? '';
  if (!input.email || input.email.unavailableReason !== null || origin === '') return new NoMailer();
  return new GatewayMailer(input.email, origin.replace(/\/$/, ''));
}
