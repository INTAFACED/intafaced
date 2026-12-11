import { z } from 'zod';
import { decimalSchema as money } from '../../shared/money';

const shippingAddressSchema = z.object({
  name: z.string(),
  line1: z.string(),
  line2: z.string().nullable(),
  city: z.string(),
  region: z.string().nullable(),
  postalCode: z.string(),
  country: z.string(),
});
export const cardSchema = z.object({
  id: z.string(),
  assetId: z.string(),
  settlementAssetId: z.string(),
  issuer: z.string(),
  simulated: z.boolean(),
  panTail: z.string(),
  status: z.enum(['active', 'inactive', 'frozen', 'closed']),
  cashbackBps: z.number().int(),
  perAuthorizationLimit: money,
  dailyLimit: money.nullable(),
  monthlyLimit: money.nullable(),
  cashLimit: money.nullable(),
  online: z.boolean(),
  contactless: z.boolean(),
  atm: z.boolean(),
  abroad: z.boolean(),
  cardType: z.enum(['virtual', 'physical']),
  shippingAddress: shippingAddressSchema.nullable(),
  usesAllowed: z.number().int().nullable().optional(),
  designId: z.string().nullable().optional(),
  deliverySpeed: z.string().nullable().optional(),
  replacesCardId: z.string().nullable().optional(),
  replacedByCardId: z.string().nullable().optional(),
});

/**
 * svc-bank `cards.controls.*` (J-bank-14 #1, BK-cctl-01): the categories a card can block, its live blocks of a
 * category, a merchant or a country, and the history of its temporary lock, newest first.
 */
const cardControlsSchema = z.object({
  categories: z.array(z.string()),
  controls: z.array(
    z.object({ id: z.string(), kind: z.enum(['category', 'merchant', 'country']), value: z.string(), createdAt: z.string() }),
  ),
  history: z.array(
    z.object({
      id: z.string(),
      status: z.enum(['active', 'frozen', 'closed']),
      actor: z.enum(['owner', 'holder', 'operator', 'system']),
      at: z.string(),
    }),
  ),
});
export type CardControls = z.infer<typeof cardControlsSchema>;

const cardWalletTokensSchema = z.object({
  test: z.boolean(),
  tokens: z.array(
    z.object({ id: z.string(), wallet: z.enum(['apple', 'google']), state: z.enum(['added', 'paused', 'closed']), addedAt: z.string() }),
  ),
});
export type CardWalletTokens = z.infer<typeof cardWalletTokensSchema>;
const cardThreeDSChallengeSchema = z.object({
  id: z.string(),
  cardId: z.string(),
  challengeRef: z.string(),
  amount: z.string(),
  merchant: z.string().nullable(),
  merchantCountry: z.string().nullable(),
  state: z.enum(['open', 'approved', 'locked']),
  triesLeft: z.number().int().nullable(),
  authorizationId: z.string().nullable(),
  decision: z.enum(['approved', 'declined']).nullable(),
  declineCode: z.string().nullable(),
  createdAt: z.string(),
  testCode: z.string().nullable(),
});
export type CardThreeDSChallenge = z.infer<typeof cardThreeDSChallengeSchema>;
const cardFraudReportSchema = z.object({
  id: z.string(),
  cardId: z.string(),
  authorizationId: z.string(),
  state: z.literal('open'),
  createdAt: z.string(),
});
export type CardFraudReport = z.infer<typeof cardFraudReportSchema>;

