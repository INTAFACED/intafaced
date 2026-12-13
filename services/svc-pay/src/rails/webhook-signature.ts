import { createHmac, timingSafeEqual } from 'node:crypto';

export interface SignatureCheck {
  readonly body: string;
  readonly signature: string | undefined;
  readonly timestamp: string | undefined;
  readonly secret: string;
  readonly toleranceSeconds: number;
  readonly now: Date;
}

class WebhookToleranceUnsetError extends Error {
  readonly code = 'pay.webhook_tolerance_unset';
  constructor(readonly given: unknown) {
    super(
      `toleranceSeconds is unset or not a positive whole number of seconds (given ${String(given)}). Blank refuses: the owner publishes the replay window (PAY_WEBHOOK_TOLERANCE_SECONDS).`,
    );
    this.name = 'WebhookToleranceUnsetError';
  }
}

function isReplayWindow(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1;
}

export function requireToleranceSeconds(value: unknown): number {
  if (!isReplayWindow(value)) throw new WebhookToleranceUnsetError(value);
  return value;
}

export function signPayload(secret: string, timestamp: string, body: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}

export function verifySignature(check: SignatureCheck): boolean {
  const { signature, timestamp, secret, body } = check;

  if (!signature || !timestamp || !secret) return false;
  if (!isReplayWindow(check.toleranceSeconds)) return false;

  const signedAt = Number.parseInt(timestamp, 10);
  if (!Number.isFinite(signedAt)) return false;
  const ageSeconds = Math.abs(check.now.getTime() / 1000 - signedAt);
  if (ageSeconds > check.toleranceSeconds) return false;

  const expected = signPayload(secret, timestamp, body);

  if (!/^[0-9a-f]+$/i.test(signature)) return false;

  const provided = Buffer.from(signature, 'hex');
  const expectedBuf = Buffer.from(expected, 'hex');

  if (provided.length !== expectedBuf.length) return false;

  try {
    return timingSafeEqual(provided, expectedBuf);
  } catch {
    return false;
  }
}
