import { TOTP_STEP_SECONDS } from '@intafaced/contracts/identity';

export const DRIFT_LIMIT_SECONDS = TOTP_STEP_SECONDS / 2;

export function clockDriftSeconds(serverNow: string, sentAtMs: number, receivedAtMs: number): number {
  const server = Date.parse(serverNow);
  if (!Number.isFinite(server)) throw new Error('server time unreadable');
  return Math.round((sentAtMs + receivedAtMs) / 2 / 1000 - server / 1000);
}

export type ClockVerdict =
  { readonly kind: 'ahead' | 'behind'; readonly seconds: number } | { readonly kind: 'in-sync'; readonly seconds: number };

export function clockVerdict(drift: number): ClockVerdict {
  const seconds = Math.abs(drift);
  if (seconds < DRIFT_LIMIT_SECONDS) return { kind: 'in-sync', seconds };
  return { kind: drift > 0 ? 'ahead' : 'behind', seconds };
}
