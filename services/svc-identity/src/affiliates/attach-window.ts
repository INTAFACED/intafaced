import { ReferralError } from './referral-tree.js';

const ATTACH_WINDOW_MAX_SECONDS = 31_536_000;

export function parseAttachWindowSeconds(raw: string | undefined): number | undefined {
  const value = raw?.trim();
  if (!value) return undefined;
  if (!/^[1-9]\d*$/.test(value) || Number(value) > ATTACH_WINDOW_MAX_SECONDS) {
    throw new Error(`IDENTITY_REFERRAL_ATTACH_WINDOW_SECONDS must be whole seconds from 1 to ${ATTACH_WINDOW_MAX_SECONDS}`);
  }
  return Number(value);
}

export type AttachWindowStatus =
  | { readonly state: 'unset'; readonly accountCreatedAt: Date }
  | { readonly state: 'open' | 'closed'; readonly accountCreatedAt: Date; readonly windowSeconds: number; readonly closesAt: Date };

export function attachWindowStatus(accountCreatedAt: Date, windowSeconds: number | undefined, now: Date): AttachWindowStatus {
  if (windowSeconds === undefined) return { state: 'unset', accountCreatedAt };
  const closesAt = new Date(accountCreatedAt.getTime() + windowSeconds * 1000);
  return { state: now.getTime() < closesAt.getTime() ? 'open' : 'closed', accountCreatedAt, windowSeconds, closesAt };
}

export function assertAttachWindowOpen(accountCreatedAt: Date, windowSeconds: number | undefined, now: Date): void {
  const status = attachWindowStatus(accountCreatedAt, windowSeconds, now);
  if (status.state === 'unset') {
    throw new ReferralError(
      'The referral attach window is not set by the owner [referral.attach_window_unset]',
      'referral.attach_window_unset',
    );
  }
  if (status.state === 'closed') {
    throw new ReferralError(
      `The referral attach window closed at ${status.closesAt.toISOString()} [referral.attach_window_closed]`,
      'referral.attach_window_closed',
    );
  }
}
