import { SECURITY_PROTECTIONS, type SecurityPage } from '@intafaced/contracts/notify-security-page-procedures';
import type { SecurityReading } from './book.js';

/**
 * The protections the Security page lists at `at`: in catalogue order, each one whose check's newest reading
 * passed no longer ago than the check's bound. A red reading, a stale one, or none at all leaves the protection out.
 */
export function shownProtections(latest: readonly SecurityReading[], at: Date): SecurityPage {
  const newest = new Map(latest.map((r) => [r.check, r] as const));
  const protections = SECURITY_PROTECTIONS.flatMap((protection) => {
    const reading = newest.get(protection.id);
    if (!reading || reading.result !== 'pass') return [];
    const age = at.getTime() - reading.observedAt.getTime();
    if (age > protection.maxAgeSeconds * 1000) return [];
    return [{ id: protection.id, checkedAt: reading.observedAt.toISOString() }];
  });
  return { protections };
}
