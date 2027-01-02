import { appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { DeliveryReceipt, NotificationChannel, OutboundMessage, RefusalCode } from './channel.js';

export class TestOutboxEmailChannel implements NotificationChannel {
  readonly channel = 'email' as const;
  readonly unavailableReason: RefusalCode | null = null;

  constructor(private readonly file: string) {}

  async deliver(message: OutboundMessage): Promise<DeliveryReceipt> {
    const line = {
      purpose: 'notification',
      kind: message.kind,
      notificationId: message.notificationId,
      idempotencyKey: message.idempotencyKey,
      to: message.address,
      subject: `TEST · ${message.title}`,
      text: `TEST — written by the LOCAL TEST email stand-in, not sent.\n\n${message.body}${message.href ? `\n\n${message.href}` : ''}`,
      at: new Date().toISOString(),
    };
    await mkdir(path.dirname(this.file), { recursive: true });
    await appendFile(this.file, `LOCAL-TEST ${JSON.stringify(line)}\n`, { encoding: 'utf8', mode: 0o600 });
    return { reference: `local-test:${message.idempotencyKey}` };
  }
}

export function testEmailOutbox(raw: string | undefined, appEnv: string | undefined): string | null {
  const file = raw?.trim() ?? '';
  if (file === '') return null;
  if (appEnv !== 'dev' && appEnv !== 'test')
    throw new Error('NOTIFY_EMAIL_TEST_OUTBOX is allowed only when APP_ENV is exactly dev or test');
  if (!path.isAbsolute(file)) throw new Error('NOTIFY_EMAIL_TEST_OUTBOX must be an absolute path');
  return file;
}

export class TestOutboxPushChannel implements NotificationChannel {
  readonly channel = 'push' as const;
  readonly unavailableReason: RefusalCode | null = null;

  constructor(private readonly file: string) {}

  async deliver(message: OutboundMessage): Promise<DeliveryReceipt> {
    const line = {
      purpose: 'notification',
      kind: message.kind,
      notificationId: message.notificationId,
      idempotencyKey: message.idempotencyKey,
      to: message.address,
      title: `TEST · ${message.title}`,
      body: `TEST — written by the LOCAL TEST push stand-in, not sent. ${message.body}`,
      ...(message.quiet ? { quiet: message.quiet } : {}),
      href: message.href,
      at: new Date().toISOString(),
    };
    await mkdir(path.dirname(this.file), { recursive: true });
    await appendFile(this.file, `LOCAL-TEST ${JSON.stringify(line)}\n`, { encoding: 'utf8', mode: 0o600 });
    return { reference: `local-test:${message.idempotencyKey}` };
  }
}

export function testPushOutbox(raw: string | undefined, appEnv: string | undefined): string | null {
  const file = raw?.trim() ?? '';
  if (file === '') return null;
  if (appEnv !== 'dev' && appEnv !== 'test') throw new Error('NOTIFY_PUSH_TEST_OUTBOX is allowed only when APP_ENV is exactly dev or test');
  if (!path.isAbsolute(file)) throw new Error('NOTIFY_PUSH_TEST_OUTBOX must be an absolute path');
  return file;
}
