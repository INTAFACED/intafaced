import { UI_ACTIVE_PROFILE_PATTERN } from '@intafaced/contracts/ui-view-preferences';
import type { z } from 'zod';
import type { businessListSchema } from './business-schema';

export const PERSONAL_PROFILE = 'personal';
const businessProfileId = (accountId: string): string => `business:${accountId}`;

export interface BusinessProfile {
  id: string;
  accountId: string;
  name: string;
}

type BusinessRows = z.infer<typeof businessListSchema>;

export function businessProfiles(rows: BusinessRows): BusinessProfile[] {
  const seen = new Set<string>();
  const out: BusinessProfile[] = [];
  for (const row of rows) {
    const id = businessProfileId(row.id);
    if (row.status !== 'active' || !UI_ACTIVE_PROFILE_PATTERN.test(id) || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, accountId: row.id, name: row.name });
  }
  return out;
}

export type ProfileNotice = 'gone';

export function resolveProfile(
  stored: string,
  businesses: readonly BusinessProfile[] | null,
): { active: string; business: BusinessProfile | null; notice: ProfileNotice | null } {
  if (stored === PERSONAL_PROFILE || businesses === null) return { active: PERSONAL_PROFILE, business: null, notice: null };
  const match = businesses.find((row) => row.id === stored);
  return match
    ? { active: match.id, business: match, notice: null }
    : { active: PERSONAL_PROFILE, business: null, notice: stored.startsWith('business:') ? 'gone' : null };
}
