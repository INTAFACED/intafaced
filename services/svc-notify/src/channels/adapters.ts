import { GatewayChannel, truncate, type GatewayConfig } from './gateway.js';
import { ChannelRefusal, isPushAllowedKind, isPushAlwaysKind, type DeliveryReceipt, type OutboundMessage } from './channel.js';

/**
 * External: A mailbox, shallowly.
 *
 * No regex distinguishes a real mailbox from a plausible one — the confirmation
 * code does that, which is why registration always sends one. This rejects only
 * what cannot be a mailbox at all: no `@`, more than one `@`, whitespace, a
 * domain without a dot, or a length beyond what RFC 5321 permits a path to be.
 */
const EMAIL_RE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

const E164_RE = /^\+[1-9]\d{6,14}$/;

const PUSH_TOKEN_RE = /^[\x21-\x7e]{8,4096}$/;

export interface EmailConfig extends GatewayConfig {
  /** Set: the mail company itself is at the other end, and takes these four fields and no other. */
  readonly from?: string | undefined;
  /** Where the app is. A message names a page in it by its path alone. */
  readonly site?: string | undefined;
}

export class EmailChannel extends GatewayChannel {
  private readonly from: string | undefined;
  private readonly site: string | undefined;

  constructor(config: EmailConfig, fetchImpl?: typeof fetch) {
    super('email', config, fetchImpl);
    this.from = config.from;
    this.site = config.site;
  }

  protected routeAddress(address: string): string | null {
    const trimmed = address.trim();
    if (trimmed.length > 320 || !EMAIL_RE.test(trimmed)) return null;
    return trimmed;
  }

  protected payload(message: OutboundMessage, to: string): Record<string, unknown> {
    if (this.from) {
      const link = message.href && this.site ? `\n\n${new URL(message.href, this.site).href}` : '';
      return { from: this.from, to, subject: message.title, text: `${message.body}${link}` };
    }
    return {
      channel: 'email',
      notificationId: message.notificationId,
      to,
      locale: message.locale,
      severity: message.severity,
      kind: message.kind,
      subject: message.title,
      text: message.body,
      href: message.href,
      titleKey: message.titleKey,
      bodyKey: message.bodyKey,
    };
  }
}

export class PushChannel extends GatewayChannel {
  private probedOk = false;

  constructor(config: GatewayConfig, fetchImpl?: typeof fetch) {
    super('push', config, fetchImpl);
  }

  get probed(): boolean {
    return this.probedOk;
  }

  async probe(): Promise<boolean> {
    try {
      const healthUrl = new URL('/health', this.config.url).toString();
      const response = await this.fetchImpl(healthUrl, {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(this.config.timeoutMs),
      });
      this.probedOk = response.ok;
      await response.body?.cancel().catch(() => undefined);
    } catch {
      this.probedOk = false;
    }
    return this.probedOk;
  }

  override async deliver(message: OutboundMessage): Promise<DeliveryReceipt> {
    if (!isPushAllowedKind(message.kind)) {
      throw new ChannelRefusal('push', 'channel.disabled', `a phone is not told of ${message.kind}`);
    }
    const receipt = await super.deliver(message);
    this.probedOk = true;
    return receipt;
  }

  protected routeAddress(address: string): string | null {
    const trimmed = address.trim();
    return PUSH_TOKEN_RE.test(trimmed) ? trimmed : null;
  }

  protected payload(message: OutboundMessage, to: string): Record<string, unknown> {
    return {
      channel: 'push',
      notificationId: message.notificationId,
      to,
      locale: message.locale,
      severity: message.severity,
      kind: message.kind,
      title: message.title,
      body: message.body,
      ...(message.quiet ? { quiet: message.quiet } : {}),
      ...(message.tag ? { tag: message.tag } : {}),
      ...(message.at ? { at: message.at.getTime() } : {}),
      ...(message.moment ? { moment: message.moment } : {}),
      calm: !isPushAlwaysKind(message.kind),
      titleKey: message.titleKey,
      bodyKey: message.bodyKey,
      data: { href: message.href, kind: message.kind, notificationId: message.notificationId },
    };
  }
}

export interface SmsConfig extends GatewayConfig {
  readonly maxChars: number;
}

export class SmsChannel extends GatewayChannel {
  private readonly maxChars: number;

  constructor(config: SmsConfig, fetchImpl?: typeof fetch) {
    super('sms', config, fetchImpl);
    this.maxChars = config.maxChars;
  }

  protected routeAddress(address: string): string | null {
    const trimmed = address.trim();
    return E164_RE.test(trimmed) ? trimmed : null;
  }

  protected payload(message: OutboundMessage, to: string): Record<string, unknown> {
    return {
      channel: 'sms',
      notificationId: message.notificationId,
      to,
      locale: message.locale,
      severity: message.severity,
      kind: message.kind,
      text: composeSms(message, this.maxChars),
      titleKey: message.titleKey,
      bodyKey: message.bodyKey,
    };
  }
}

function composeSms(message: Pick<OutboundMessage, 'title' | 'body' | 'href'>, maxChars: number): string {
  const tail = message.href ? ` ${message.href}` : '';
  const head = message.title ? `${message.title}: ` : '';
  const budget = maxChars - head.length - tail.length;

  if (budget <= 0) {
    return truncate(`${message.title}${message.body ? `: ${message.body}` : ''}`, maxChars);
  }

  return `${head}${truncate(message.body, budget)}${tail}`;
}
