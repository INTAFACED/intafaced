import { z } from 'zod';
import { MEMBERSHIP_NOT_OFFERED } from '@intafaced/contracts/identity-membership-procedures';

const decimal = z.string().regex(/^\d+(\.\d{1,18})?$/, 'price must be a decimal string');

const tierSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/),
    name: z.string().min(1).max(64),
    price: decimal,
    assetId: z.string().min(1).max(16),
    periodDays: z.number().int().min(1).max(366),
    perks: z.array(z.string().min(1).max(200)).max(50),
  })
  .strict();

export type MembershipTier = z.infer<typeof tierSchema>;

export type MembershipOffer =
  { offered: false; code: typeof MEMBERSHIP_NOT_OFFERED } | { offered: true; tiers: MembershipTier[]; current: null };

export function parseMembershipTiers(raw: string | undefined): readonly MembershipTier[] {
  if (raw === undefined || raw.trim() === '') return [];
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (cause) {
    throw new Error('IDENTITY_MEMBERSHIP_TIERS must be a JSON list of tiers', { cause });
  }
  const parsed = z.array(tierSchema).safeParse(json);
  if (!parsed.success) throw new Error(`IDENTITY_MEMBERSHIP_TIERS is invalid: ${parsed.error.issues[0]?.message ?? 'bad tier'}`);
  const ids = parsed.data.map((t) => t.id);
  if (new Set(ids).size !== ids.length) throw new Error('IDENTITY_MEMBERSHIP_TIERS has a repeated tier id');
  return parsed.data;
}

export function membershipOffer(tiers: readonly MembershipTier[]): MembershipOffer {
  if (tiers.length === 0) return { offered: false, code: MEMBERSHIP_NOT_OFFERED };
  return { offered: true, tiers: [...tiers], current: null };
}
