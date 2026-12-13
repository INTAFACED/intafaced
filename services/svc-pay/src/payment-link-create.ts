import { fingerprintRequest } from './rest-idempotency.js';

const LINK_CREATE_KEY_MAX = 255;

export function paymentLinkCreateKey(raw: string | undefined): { ok: true; key: string | undefined } | { ok: false } {
  if (raw === undefined) return { ok: true, key: undefined };
  const key = raw.trim();
  if (!key || key.length > LINK_CREATE_KEY_MAX) return { ok: false };
  return { ok: true, key };
}

export function paymentLinkCreateFingerprint(input: {
  merchantId: string;
  label: string;
  profileId: string | null;
  amount: string | null;
  currency: string | null;
  expiresAt: string;
  maxUses: number | null;
  confirmation?: string;
  priceId?: string;
}): string {
  const body: Record<string, unknown> = {
    merchantId: input.merchantId.toLowerCase(),
    label: input.label,
    profileId: input.profileId === null ? null : input.profileId.toLowerCase(),
    amount: input.amount,
    currency: input.currency,
    expiresAt: input.expiresAt,
    maxUses: input.maxUses,
  };
  if (input.confirmation !== undefined) body.confirmation = input.confirmation;
  if (input.priceId !== undefined) body.priceId = input.priceId.toLowerCase();
  return fingerprintRequest('POST', 'merchant.createLink', body);
}

export function checkoutUrlFor(token: string, basePath: string): string {
  const base = basePath === '/' ? '' : basePath.replace(/\/+$/, '');
  return `${base}/checkout?token=${encodeURIComponent(token)}`;
}
