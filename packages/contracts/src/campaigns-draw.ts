import { z } from 'zod';
import { asset, campaignDecimal, id, iso } from './campaigns-base.js';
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

export const DRAW_OWNER_QUESTION = 'Does INTAFACED run chance-based rewards such as a lucky draw, and under what legal form?';

export const drawBoardSchema = z
  .object({
    campaignId: id,
    prizeAsset: asset,
    pool: campaignDecimal,
    prizes: z.array(competitionPrizeSchema),
    chancesPerFill: z.number().int().positive(),
    caps: z.array(z.object({ userType: z.enum(DRAW_USER_TYPES), cap: z.number().int().min(0) }).strict()),
    closesAt: iso,
    closed: z.boolean(),
    entrants: z.number().int().min(0),
    totalChances: z.number().int().min(0),
    commitment: z.string().regex(/^[0-9a-f]{64}$/),
    entryHash: z.string().regex(/^[0-9a-f]{64}$/),
    mine: z
      .object({
        joinedAt: iso,
        userType: z.enum(DRAW_USER_TYPES).nullable(),
        cap: z.number().int().min(0).nullable(),
        chances: z.number().int().min(0),
        fills: z.number().int().min(0),
        capped: z.boolean(),
      })
      .strict()
      .nullable(),
    running: z.object({ code: z.literal('owner.decision'), question: z.string() }).strict(),
    revealed: z.object({ seed: z.string(), entryHash: z.string() }).strict().nullable(),
    winners: z.array(z.object({ rank: z.number().int().positive(), you: z.boolean(), amount: campaignDecimal }).strict()),
    asOf: iso.nullable(),
    unread: z.string().nullable(),
  })
  .strict();
export type DrawBoard = z.infer<typeof drawBoardSchema>;
export const drawBoardInputSchema = z.object({ campaignId: id }).strict();
export const drawRunInputSchema = z.object({ campaignId: id, reason: z.string().trim().min(3).max(500) }).strict();
