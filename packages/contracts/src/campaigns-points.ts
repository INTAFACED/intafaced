import { z } from 'zod';
import { asset, campaignDecimal, id, iso } from './campaigns-base.js';

export const POINTS_TIER_OWNER_QUESTION =
  'Should a loyalty tier be reached on points, and with which thresholds and point values? Until the owner decides, tiers are reached on spend only.';

export const POINTS_OWNER_QUESTION =
  'Whether INTAFACED runs a points programme whose points have value or convert to cash. Until the owner answers, no points are earned, kept, redeemed or converted.';

export const POINTS_LIFECYCLE = ['draft', 'active', 'paused', 'ended'] as const;
export type PointsLifecycleStage = (typeof POINTS_LIFECYCLE)[number];

export const POINTS_EXPIRY_MODES = ['never', 'rolling', 'calendar', 'inactivity'] as const;
export type PointsExpiryMode = (typeof POINTS_EXPIRY_MODES)[number];

export const POINTS_CATALOGUE_ITEMS = ['fee_saver', 'cash_voucher', 'drop_place'] as const;
export type PointsCatalogueItem = (typeof POINTS_CATALOGUE_ITEMS)[number];

const points = z.string().regex(/^(0|[1-9]\d{0,19})$/);

export const pointsProgrammeSchema = z.object({
  blocker: z.object({ code: z.literal('owner.decision'), question: z.string() }).nullable(),
  lifecycle: z.object({ stages: z.array(z.enum(POINTS_LIFECYCLE)), current: z.enum(POINTS_LIFECYCLE).nullable() }),
  wallet: z.object({ available: points.nullable(), pending: points.nullable(), expiring: points.nullable() }),
  members: z.object({ count: z.number().int().min(0).nullable() }),
  expiry: z.object({
    current: z.enum(POINTS_EXPIRY_MODES).nullable(),
    modes: z.array(z.object({ mode: z.enum(POINTS_EXPIRY_MODES), horizonSeconds: z.number().int().positive().nullable() })),
  }),
  pending: z.array(z.object({ id, points, availableAt: iso })),
  catalogue: z.array(
    z.object({
      id: z.enum(POINTS_CATALOGUE_ITEMS),
      pricePoints: points.nullable(),
      stock: z.number().int().min(0).nullable(),
      perPersonLimit: z.number().int().positive().nullable(),
    }),
  ),
  conversion: z.object({ rate: campaignDecimal.nullable(), asset: asset.nullable(), minimumPoints: points.nullable() }),
});
export type PointsProgramme = z.infer<typeof pointsProgrammeSchema>;

export const pointsRedeemInputSchema = z.object({ itemId: z.enum(POINTS_CATALOGUE_ITEMS) }).strict();
export const pointsConvertInputSchema = z.object({}).strict();
