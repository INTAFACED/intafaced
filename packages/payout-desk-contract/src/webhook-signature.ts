import { createHmac, timingSafeEqual } from 'node:crypto';

export const WEBHOOK_SIGNATURE_HEADER = 'payout-desk-signature';

/** `t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">`, with the endpoint's secret as the key. */
export function signWebhook(secret: string, body: string, unixSeconds: number): string {
  return `t=${unixSeconds},v1=${createHmac('sha256', secret).update(`${unixSeconds}.${body}`).digest('hex')}`;
}

/** For the firm's side. Give it the raw body, not a re-serialised one. */
export function verifyWebhook(
  secret: string,
  {
    body,
    header,
    nowUnixSeconds,
    toleranceSeconds = 300,
  }: { body: string; header: string | undefined; nowUnixSeconds: number; toleranceSeconds?: number | undefined },
): boolean {
  const match = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(header ?? '');
  if (!match) return false;
  const at = Number(match[1]);
  if (Math.abs(nowUnixSeconds - at) > toleranceSeconds) return false;
  const want = Buffer.from(signWebhook(secret, body, at));
  const got = Buffer.from(header ?? '');
  return want.length === got.length && timingSafeEqual(want, got);
}
