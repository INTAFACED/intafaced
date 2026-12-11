import {
  ChannelDeliveryError,
  ChannelRefusal,
  type ChannelId,
  type DeliveryReceipt,
  type NotificationChannel,
  type OutboundMessage,
  type RefusalCode,
} from './channel.js';

export interface GatewayConfig {
  readonly url: string;
  readonly token: string;
  readonly timeoutMs: number;
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

export abstract class GatewayChannel implements NotificationChannel {
  readonly unavailableReason: RefusalCode | null = null;

  constructor(
    readonly channel: ChannelId,
    protected readonly config: GatewayConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  protected abstract routeAddress(address: string): string | null;

  protected abstract payload(message: OutboundMessage, to: string): Record<string, unknown>;

  async deliver(message: OutboundMessage): Promise<DeliveryReceipt> {
    const to = this.routeAddress(message.address);
    if (to === null) {
      throw new ChannelRefusal(this.channel, 'channel.target_unroutable', `address is not routable on ${this.channel}`);
    }

    let response: Response;
    try {
      response = await this.fetchImpl(this.config.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.config.token}`,
          'idempotency-key': message.idempotencyKey,
        },
        body: JSON.stringify(this.payload(message, to)),
        redirect: 'error',
        signal: AbortSignal.timeout(this.config.timeoutMs),
      });
    } catch (err) {
      throw new ChannelDeliveryError(this.channel, err instanceof Error ? err.message : String(err), { retryable: true });
    }

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      const detail = truncate(redact(body, to, this.channel === 'email'), 300);
      throw new ChannelDeliveryError(this.channel, `gateway responded ${response.status}: ${detail}`, {
        retryable: isRetryableStatus(response.status),
        status: response.status,
      });
    }

    return { reference: await readReference(response) };
  }
}

export class UnconfiguredChannel implements NotificationChannel {
  readonly unavailableReason: RefusalCode = 'channel.not_configured';

  constructor(
    readonly channel: ChannelId,
    readonly missingEnv: readonly string[],
  ) {}

  async deliver(): Promise<DeliveryReceipt> {
    throw new ChannelRefusal(this.channel, 'channel.not_configured', `set ${this.missingEnv.join(' and ')}`);
  }
}

export class InAppChannel implements NotificationChannel {
  readonly channel = 'inapp' as const;
  readonly unavailableReason: RefusalCode | null = null;

  async deliver(message: OutboundMessage): Promise<DeliveryReceipt> {
    return { reference: message.notificationId };
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function percentHexPattern(encoded: string): string {
  return escapeRegExp(encoded).replace(/%[0-9A-Fa-f]{2}/g, (token) => {
    const fold = (ch: string) => {
      const upper = ch.toUpperCase();
      const lower = ch.toLowerCase();
      return upper === lower ? upper : `${upper}${lower}`;
    };
    return `%[${fold(token.charAt(1))}][${fold(token.charAt(2))}]`;
  });
}

function redact(body: string, address: string, mailbox: boolean): string {
  if (address.length === 0) return body;
  const gone = '[address redacted]';
  let out = body.split(address).join(gone);
  if (mailbox) out = out.replace(new RegExp(escapeRegExp(address), 'gi'), gone);
  const encoded = encodeURIComponent(address);
  if (encoded === address) return out;
  const pattern = mailbox ? escapeRegExp(encoded) : percentHexPattern(encoded);
  return out.replace(new RegExp(pattern, mailbox ? 'gi' : 'g'), gone);
}

export function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  return max <= 1 ? '…'.slice(0, max) : `${value.slice(0, max - 1)}…`;
}

async function readReference(response: Response): Promise<string | null> {
  const text = await response.text().catch(() => '');
  if (!text) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && 'id' in parsed) {
      const id = (parsed as { id: unknown }).id;
      if (typeof id === 'string') return id;
      if (typeof id === 'number') return String(id);
    }
  } catch {
  }
  return null;
}
