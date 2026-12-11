import { z } from 'zod';

export const decisionStyleSchema = z.enum(['analytical', 'intuitive', 'collaborative', 'decisive']);
export const riskTemperamentSchema = z.enum(['guarded', 'measured', 'assertive', 'bold']);
export const energyRhythmSchema = z.enum(['dawn', 'steady', 'surge', 'nocturnal']);
export const learningModeSchema = z.enum(['visual', 'narrative', 'hands_on', 'systematic']);
export const crewRoleSchema = z.enum(['anchor', 'scout', 'builder', 'catalyst']);

export type DecisionStyle = z.infer<typeof decisionStyleSchema>;
export type RiskTemperament = z.infer<typeof riskTemperamentSchema>;
export type EnergyRhythm = z.infer<typeof energyRhythmSchema>;
export type LearningMode = z.infer<typeof learningModeSchema>;
export type CrewRole = z.infer<typeof crewRoleSchema>;

export const guardrailsSchema = z.object({
  maxLeverage: z.number().int().min(1).max(20),
  dailyLossPromptPct: z.number().int().min(1).max(100),
  confirmBeforeMarketOrder: z.boolean(),
  copyTradingVisible: z.boolean(),
});
export type Guardrails = z.infer<typeof guardrailsSchema>;

export const blueprintProfileSchema = z.object({
  decisionStyle: decisionStyleSchema,
  riskTemperament: riskTemperamentSchema,
  energyRhythm: energyRhythmSchema,
  learningMode: learningModeSchema,
  crewRole: crewRoleSchema,
  curriculumPath: z.enum(['foundations', 'markets', 'builder', 'sovereign']),
  toneRegister: z.enum(['direct', 'warm', 'socratic', 'terse']),
  guardrails: guardrailsSchema,
});
export type BlueprintProfile = z.infer<typeof blueprintProfileSchema>;

export const visibilitySchema = z.enum(['private', 'crew', 'public']);
export type Visibility = z.infer<typeof visibilitySchema>;

export const blueprintSchema = z.object({
  id: z.string().guid(),
  userId: z.string().guid(),
  engineVersion: z.string().min(1),
  profile: blueprintProfileSchema,
  cardAssetUrl: z.string().nullable(),
  visibility: visibilitySchema,
  createdAt: z.string().datetime({ offset: true }),
});
export type BlueprintRecord = z.infer<typeof blueprintSchema>;

export const cardSizeSchema = z.enum(['portrait', 'landscape']);
export type CardSize = z.infer<typeof cardSizeSchema>;

export const CARD_DIMENSIONS: Readonly<Record<CardSize, { readonly width: number; readonly height: number }>> = {
  portrait: { width: 1080, height: 1350 },
  landscape: { width: 1200, height: 630 },
};

export const cardRasterSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('rendered'),
    url: z.string().url(),
    contentType: z.literal('image/png'),
    bytes: z.number().int().positive(),
  }),
  z.object({
    status: z.literal('unavailable'),
    code: z.enum(['blueprint.card_renderer_unconfigured', 'blueprint.card_renderer_unreachable', 'blueprint.card_renderer_protocol']),
    reason: z.string().min(1),
  }),
]);
export type CardRaster = z.infer<typeof cardRasterSchema>;

export const cardRenderSchema = z.object({
  size: cardSizeSchema,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  svg: z.string().min(1),
  raster: cardRasterSchema,
  shareMode: z.enum(['svg', 'png']),
});
export type CardRender = z.infer<typeof cardRenderSchema>;

export const cardInput = z.object({
  size: cardSizeSchema.default('portrait'),
});

export const cardOfInput = z
  .object({
    userId: z.string().guid().optional(),
    shareId: z.string().guid().optional(),
    size: cardSizeSchema.default('portrait'),
  })
  .refine((value) => value.userId !== undefined || value.shareId !== undefined, {
    message: 'A subject or a share is required',
  });

export const cardShareSchema = z.object({
  id: z.string().guid(),
  size: cardSizeSchema,
  createdAt: z.string().datetime({ offset: true }),
  revokedAt: z.string().datetime({ offset: true }).nullable(),
  state: z.enum(['active', 'revoked']),
  openCount: z.number().int().min(0),
});
export type CardShare = z.infer<typeof cardShareSchema>;

export const openerKindSchema = z.enum(['crew member', 'signed-in account']);
export type OpenerKind = z.infer<typeof openerKindSchema>;

export const cardOpenerSchema = z.object({
  kind: openerKindSchema,
  firstOpened: z.string().datetime({ offset: true }),
  lastOpened: z.string().datetime({ offset: true }),
  openCount: z.number().int().min(1),
});
export type CardOpener = z.infer<typeof cardOpenerSchema>;

export const cardShareExportSchema = cardShareSchema.extend({
  openers: z.array(cardOpenerSchema),
});
export type CardShareExport = z.infer<typeof cardShareExportSchema>;

export const createShareInput = z.object({
  size: cardSizeSchema,
});

export const shareIdInput = z.object({
  shareId: z.string().guid(),
});

export const setVisibilityInput = z.object({
  userId: z.string().guid(),
  visibility: visibilitySchema,
});

export const crewSchema = z.object({
  id: z.string().guid(),
  name: z.string(),
  formedAt: z.string().datetime({ offset: true }),
  season: z.number().int().min(1),
  xp: z.string(),
  lobbyId: z.string().guid().nullable(),
  capacity: z.number().int().min(1),
});
export type Crew = z.infer<typeof crewSchema>;

export const crewMemberSchema = z.object({
  crewId: z.string().guid(),
  userId: z.string().guid(),
  role: crewRoleSchema,
  joinedAt: z.string().datetime({ offset: true }),
});
export type CrewMember = z.infer<typeof crewMemberSchema>;

export const mentorMatchSchema = z.object({
  studentId: z.string().guid(),
  mentorId: z.string().guid(),
  fitScore: z.number().int().min(0).max(10_000),
  status: z.enum(['shortlisted', 'accepted', 'declined', 'ended']),
});
export type MentorMatch = z.infer<typeof mentorMatchSchema>;

export const sessionResponseSchema = z.object({
  key: z.string().min(1).max(64),
  value: z.string().min(1).max(2_000),
});

export const birthDataSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  time: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .optional(),
  place: z.string().max(200).optional(),
});
export type BirthData = z.infer<typeof birthDataSchema>;

export const onboardInput = z.object({
  userId: z.string().guid(),
  locale: z.string().min(2).max(10).default('en'),
  responses: z.array(sessionResponseSchema).min(1).max(64),
  birthData: birthDataSchema.optional(),
  visibility: visibilitySchema.default('private'),
  mentorAvailable: z.boolean().default(false),
});
export type OnboardInput = z.infer<typeof onboardInput>;

export const placementSchema = z.object({
  crewId: z.string().guid(),
  crewName: z.string(),
  score: z.number().int().min(0).max(10_000),
  matchRunId: z.string().guid(),
  crewFormed: z.boolean(),
});
export type Placement = z.infer<typeof placementSchema>;

export const onboardOutput = z.object({
  blueprint: blueprintSchema,
  placement: placementSchema,
  mentors: z.array(mentorMatchSchema),
});
export type OnboardOutput = z.infer<typeof onboardOutput>;

export const blueprintExportSchema = z.object({
  exportedAt: z.string().datetime({ offset: true }),
  schemaVersion: z.literal(2),
  blueprint: blueprintSchema.nullable(),
  card: cardRenderSchema.nullable(),
  crew: crewSchema.nullable(),
  membership: crewMemberSchema.nullable(),
  crewmates: z.array(z.object({ userId: z.string().guid(), role: crewRoleSchema, joinedAt: z.string() })),
  matchRuns: z.array(
    z.object({
      id: z.string().guid(),
      candidates: z.array(z.object({ crewId: z.string().guid(), size: z.number().int().min(0) })),
      scores: z.record(z.string().guid(), z.number().int()),
      placedCrewId: z.string().guid().nullable(),
      ts: z.string().datetime({ offset: true }),
    }),
  ),
  mentorMatches: z.array(mentorMatchSchema),
  mentoringOthers: z.array(mentorMatchSchema),
  shares: z.array(cardShareExportSchema),
  cardsOpened: z.array(
    z.object({
      shareId: z.string().guid(),
      firstOpened: z.string().datetime({ offset: true }),
      lastOpened: z.string().datetime({ offset: true }),
      openCount: z.number().int().min(1),
    }),
  ),
});
export type BlueprintExport = z.infer<typeof blueprintExportSchema>;

export const eraseReceiptSchema = z.object({
  userId: z.string().guid(),
  erasedAt: z.string().datetime({ offset: true }),
  removed: z.object({
    blueprints: z.number().int().min(0),
    crewMemberships: z.number().int().min(0),
    matchRuns: z.number().int().min(0),
    mentorMatches: z.number().int().min(0),
    emptiedCrews: z.number().int().min(0),
    shares: z.number().int().min(0),
    cardOpens: z.number().int().min(0),
  }),
});
export type EraseReceipt = z.infer<typeof eraseReceiptSchema>;

export interface BlueprintContract {
  onboard(input: OnboardInput): Promise<OnboardOutput>;
  get(input: { userId: string }): Promise<BlueprintRecord | null>;
  card(input: { userId: string; size: CardSize }): Promise<CardRender>;
  cardFor(input: { viewerId: string; subjectUserId?: string; size: CardSize; shareId?: string }): Promise<CardRender>;
  setVisibility(input: { userId: string; visibility: Visibility }): Promise<BlueprintRecord>;
  createShare(input: { userId: string; size: CardSize }): Promise<CardShare>;
  listShares(input: { userId: string }): Promise<CardShare[]>;
  revokeShare(input: { userId: string; shareId: string }): Promise<CardShare>;
  shareOpeners(input: { userId: string; shareId: string }): Promise<CardOpener[]>;
  export(input: { userId: string }): Promise<BlueprintExport>;
  erase(input: { userId: string }): Promise<EraseReceipt>;
}

export const BASE_GUARDRAILS: Guardrails = {
  maxLeverage: 1,
  dailyLossPromptPct: 5,
  confirmBeforeMarketOrder: true,
  copyTradingVisible: false,
};
