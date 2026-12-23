import { z } from 'zod';
import { competitionPrizeSchema } from './campaigns-competition.js';

export const DRAW_REFUSAL_CODES = ['campaigns.draw_invalid', 'campaigns.draw_unset', 'campaigns.not_draw'] as const;

export const DRAW_USER_TYPES = ['none', 'basic', 'full', 'institutional'] as const;
export type DrawUserType = (typeof DRAW_USER_TYPES)[number];

export const drawCapSchema = z.object({ userType: z.enum(DRAW_USER_TYPES), cap: z.number().int().min(0).max(10_000).nullable() }).strict();

export const campaignDrawSchema = z
  .object({
    chancesPerFill: z.number().int().min(1).max(100).nullable(),
    caps: z.array(drawCapSchema).max(DRAW_USER_TYPES.length),
    prizes: z.array(competitionPrizeSchema).max(100),
  })
  .strict();
export type CampaignDraw = z.infer<typeof campaignDrawSchema>;
