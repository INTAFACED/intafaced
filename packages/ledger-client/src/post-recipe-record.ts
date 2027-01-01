import { z } from 'zod';
import { isRecord } from '@intafaced/contracts/guards';
import { defineProcedure } from '@intafaced/contracts/procedure';
import { MoneyError, parseAmount, sum } from './money.js';
import { recipes, type RecipeName } from './recipes/index.js';
import { VENUE_FILL_ID as VENUE_FILL_ID_PATTERN } from './recipes/builder-fee.js';
import { CAMPAIGN_REWARD_KEY_MAX } from './recipes/campaign-lock.js';
import { REWARD_ASSET, REWARD_CEILING_EXCEEDED_CODE, REWARD_CEILING_UNSET_CODE } from './recipes/reward-owed.js';
import { FEE_SHARE_EXCEEDED_CODE, FEE_SHARE_OVER_CLAIM_CODE, FEE_SHARE_RATE_UNSET_CODE } from './recipes/fee-share-owed.js';
import { MERCHANT_FEE_UNSET_CODE } from './recipes/merchant-fee.js';
import { PARTNER_FEE_RATE_UNSET_CODE } from './recipes/partner-fee.js';
import { LedgerError, type PostRequest } from './types.js';

const AMOUNT = z
  .string()
  .max(64)
  .regex(/^(0|[1-9][0-9]*)(\.[0-9]{1,18})?$/);
const COUNTER = z.string().regex(/^[1-9][0-9]{0,18}$/);
const UUID = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const COURSE = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const ASSET = z
  .string()
  .min(1)
  .max(32)
  .regex(/^[^\s]+$/);
const CHAIN_TX = z.string().regex(/^0x[0-9a-f]{64}$/);
const PLACE_ID = z
  .string()
  .max(128)
  .regex(/^[a-z0-9][a-z0-9:_-]*$/);
const PLACE = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('treasury-wallet'), walletId: PLACE_ID }).strict(),
  z.object({ kind: z.literal('venue-builder-account'), venueId: PLACE_ID }).strict(),
  z.object({ kind: z.literal('partner-reserve'), partnerId: PLACE_ID }).strict(),
]);

const MODULE = z
  .string()
  .max(64)
  .regex(/^[a-z0-9][a-z0-9_-]*$/);
const REF = z
  .string()
  .max(128)
  .regex(/^[^\s:]+$/);
const ACCOUNT_ASSET = z
  .string()
  .min(1)
  .max(16)
  .regex(/^[^\s]+$/);

interface RecipeDoor {
  readonly wire: z.ZodObject | z.ZodDiscriminatedUnion;
  readonly run: (input: unknown) => PostRequest;
}

function door<S extends z.ZodObject>(wire: S, build: (input: z.output<S>) => PostRequest): RecipeDoor & { readonly wire: z.ZodObject } {
  return { wire, run: (input) => build(wire.parse(input)) };
}

const academyFields = { course: COURSE, userId: UUID, n: COUNTER, assetId: ASSET, amount: AMOUNT, paymentId: CHAIN_TX };
const academyPurchaseWire = z.object({ ...academyFields, to: PLACE }).strict();
const academyRefundWire = z.object({ ...academyFields, from: PLACE }).strict();
const chargeEarnWire = z
  .object({
    module: MODULE,
    saleId: REF,
    userId: UUID,
    memberUserId: UUID.optional(),
    assetId: ASSET,
    price: z.object({ perUnit: AMOUNT }).strict(),
    units: COUNTER,
  })
  .strict();
const chargeCollectWire = z.object({ module: MODULE, userId: UUID, to: PLACE, paymentId: REF, assetId: ASSET, amount: AMOUNT }).strict();
const FEE_RATE_BPS = z.object({ bps: z.number().int().min(0).max(10_000).nullable() }).strict();
const merchantFeeEarnWire = z
  .object({
    module: MODULE,
    merchantId: UUID,
    paymentId: REF,
    assetId: ACCOUNT_ASSET,
    grossAmount: AMOUNT,
    rate: FEE_RATE_BPS,
  })
  .strict();
const partnerFeeEarnWire = z
  .object({
    partnerId: MODULE,
    module: MODULE,
    paymentId: REF,
    assetId: ACCOUNT_ASSET,
    grossAmount: AMOUNT,
    rate: FEE_RATE_BPS,
  })
  .strict();
const partnerShareEarnWire = z
  .object({ partnerId: MODULE, module: MODULE, paymentId: REF, assetId: ACCOUNT_ASSET, amount: AMOUNT })
  .strict();
const partnerShareReturnWire = z
  .object({ partnerId: MODULE, module: MODULE, paymentId: REF, refundId: REF, assetId: ACCOUNT_ASSET, amount: AMOUNT })
  .strict();
const WINDOW_ID = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[^\s]+$/);
const FEE_MODULE = z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/);
const sweepFeesWire = z.object({ windowId: WINDOW_ID, sourceModule: FEE_MODULE, assetId: ACCOUNT_ASSET, amount: AMOUNT }).strict();

const CAMPAIGN_REWARD_KEY = z
  .string()
  .min(1)
  .max(CAMPAIGN_REWARD_KEY_MAX)
  .regex(/^[^\s]+$/);
const campaignLockWire = z.object({ rewardKey: CAMPAIGN_REWARD_KEY, userId: UUID, assetId: ACCOUNT_ASSET, amount: AMOUNT }).strict();
const CAMPAIGN_ID = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[^\s]+$/);
const REWARD_DECISION_ID = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[^\s]+$/);
const OWN_REFERENCE = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[^\s]+$/);
const REWARD_USDC = z.literal(REWARD_ASSET);
const campaignBudgetFundWire = z
  .object({ campaignId: CAMPAIGN_ID, decisionId: OWN_REFERENCE, assetId: REWARD_USDC, amount: AMOUNT })
  .strict();
const rewardOweWire = z
  .object({
    campaignId: CAMPAIGN_ID,
    rewardId: REWARD_DECISION_ID,
    userId: UUID,
    kind: z.enum(['reward', 'cashback', 'rebate', 'referral', 'prize']),
    assetId: REWARD_USDC,
    amount: AMOUNT,
    ceiling: z.object({ perCampaign: AMOUNT.nullable(), total: AMOUNT.nullable() }).strict(),
    owedSoFar: z.object({ campaign: AMOUNT, total: AMOUNT }).strict(),
  })
  .strict();
const rewardPayOutWire = z
  .object({
    rewardId: REWARD_DECISION_ID,
    from: PLACE,
    toWallet: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
    chainTx: OWN_REFERENCE,
    assetId: REWARD_USDC,
    amount: AMOUNT,
  })
  .strict();
const rewardReclaimWire = z
  .object({ campaignId: CAMPAIGN_ID, rewardId: REWARD_DECISION_ID, caseId: OWN_REFERENCE, assetId: REWARD_USDC, amount: AMOUNT })
  .strict();

const VENUE_ID = z
  .string()
  .max(32)
  .regex(/^[a-z0-9][a-z0-9_-]*$/);
const VENUE_REF = z
  .string()
  .max(128)
  .regex(/^[^\s:]+$/);
const VENUE_FILL_ID = z.string().max(128).regex(VENUE_FILL_ID_PATTERN);
const builderFeeEarnWire = z
  .object({
    venueId: VENUE_ID,
    venueAccount: VENUE_REF,
    fillId: VENUE_FILL_ID,
    assetId: ACCOUNT_ASSET,
    amount: AMOUNT,
    userId: z
      .string()
      .max(128)
      .regex(/^[^\s]+$/),
  })
  .strict();
const builderFeeReceiveWire = z.object({ venueId: VENUE_ID, claimId: VENUE_REF, assetId: ACCOUNT_ASSET, amount: AMOUNT }).strict();
const OWN_FUNDS_COST = z.object({ kind: z.enum(['venue-withdrawal-fee', 'network-fee']), paidTo: PLACE_ID, amount: AMOUNT }).strict();
const ownFundsMoveWire = z
  .object({
    from: PLACE,
    to: PLACE,
    assetId: ACCOUNT_ASSET,
    amount: AMOUNT,
    reference: OWN_REFERENCE,
    costs: z.array(OWN_FUNDS_COST).max(4).optional(),
  })
  .strict();

const feeShareBudgetFundWire = z
  .object({ venueId: VENUE_ID, claimId: VENUE_REF, assetId: ACCOUNT_ASSET, claimAmount: AMOUNT, amount: AMOUNT })
  .strict();
const feeShareOweWire = z
  .object({
    venueId: VENUE_ID,
    venueAccount: VENUE_REF,
    fillId: VENUE_FILL_ID,
    recipient: z.object({ kind: z.enum(['lead-trader', 'affiliate']), userId: UUID }).strict(),
    assetId: ACCOUNT_ASSET,
    feeEarned: AMOUNT,
    rate: z.object({ bps: z.number().int().min(0).max(10_000).nullable() }).strict(),
    amount: AMOUNT,
    sharedSoFarOnFill: AMOUNT,
  })
  .strict();

const RECIPE_DOORS = {
  academyPurchase: door(academyPurchaseWire, (i) => recipes.academyPurchase({ ...i, n: BigInt(i.n), amount: parseAmount(i.amount) })),
  academyPurchaseRefund: door(academyRefundWire, (i) =>
    recipes.academyPurchaseRefund({ ...i, n: BigInt(i.n), amount: parseAmount(i.amount) }),
  ),
  chargeEarn: door(chargeEarnWire, (i) => {
    const perUnit = parseAmount(i.price.perUnit);
    const units = BigInt(i.units);
    parseAmount(perUnit * units);
    return recipes.chargeEarn({ ...i, price: { perUnit }, units });
  }),
  chargeCollect: door(chargeCollectWire, (i) => recipes.chargeCollect({ ...i, amount: parseAmount(i.amount) })),
  merchantFeeEarn: door(merchantFeeEarnWire, (i) => recipes.merchantFeeEarn({ ...i, grossAmount: parseAmount(i.grossAmount) })),
  partnerFeeEarn: door(partnerFeeEarnWire, (i) => recipes.partnerFeeEarn({ ...i, grossAmount: parseAmount(i.grossAmount) })),
  partnerShareEarn: door(partnerShareEarnWire, (i) => recipes.partnerShareEarn({ ...i, amount: parseAmount(i.amount) })),
  partnerShareReturn: door(partnerShareReturnWire, (i) => recipes.partnerShareReturn({ ...i, amount: parseAmount(i.amount) })),
  sweepFeesToRewards: door(sweepFeesWire, (i) => recipes.sweepFeesToRewards({ ...i, amount: parseAmount(i.amount) })),
  campaignRewardLock: door(campaignLockWire, (i) => recipes.campaignRewardLock({ ...i, amount: parseAmount(i.amount) })),
  campaignRewardForfeit: door(campaignLockWire, (i) => recipes.campaignRewardForfeit({ ...i, amount: parseAmount(i.amount) })),
  campaignBudgetFund: door(campaignBudgetFundWire, (i) => recipes.campaignBudgetFund({ ...i, amount: parseAmount(i.amount) })),
  rewardOwe: door(rewardOweWire, (i) => {
    const amount = parseAmount(i.amount);
    const owedSoFar = { campaign: parseAmount(i.owedSoFar.campaign), total: parseAmount(i.owedSoFar.total) };
    parseAmount(owedSoFar.campaign + amount);
    parseAmount(owedSoFar.total + amount);
    const ceiling = {
      perCampaign: i.ceiling.perCampaign === null ? null : parseAmount(i.ceiling.perCampaign),
      total: i.ceiling.total === null ? null : parseAmount(i.ceiling.total),
    };
    return recipes.rewardOwe({ ...i, amount, ceiling, owedSoFar });
  }),
  rewardPayOut: door(rewardPayOutWire, (i) => recipes.rewardPayOut({ ...i, amount: parseAmount(i.amount) })),
  rewardReclaim: door(rewardReclaimWire, (i) => recipes.rewardReclaim({ ...i, amount: parseAmount(i.amount) })),
  builderFeeEarn: door(builderFeeEarnWire, (i) => recipes.builderFeeEarn({ ...i, amount: parseAmount(i.amount) })),
  builderFeeReceive: door(builderFeeReceiveWire, (i) => recipes.builderFeeReceive({ ...i, amount: parseAmount(i.amount) })),
  ownFundsMove: door(ownFundsMoveWire, ({ costs: sent, ...i }) => {
    const amount = parseAmount(i.amount);
    const costs = sent?.map((c) => ({ ...c, amount: parseAmount(c.amount) }));
    parseAmount(sum([amount, ...(costs ?? []).map((c) => c.amount)]));
    return recipes.ownFundsMove({ ...i, amount, ...(costs === undefined ? {} : { costs }) });
  }),
  feeShareBudgetFund: door(feeShareBudgetFundWire, (i) =>
    recipes.feeShareBudgetFund({ ...i, claimAmount: parseAmount(i.claimAmount), amount: parseAmount(i.amount) }),
  ),
  feeShareOwe: door(feeShareOweWire, (i) => {
    const amount = parseAmount(i.amount);
    const sharedSoFarOnFill = parseAmount(i.sharedSoFarOnFill);
    parseAmount(sharedSoFarOnFill + amount);
    return recipes.feeShareOwe({ ...i, feeEarned: parseAmount(i.feeEarned), amount, sharedSoFarOnFill });
  }),
} as const satisfies Partial<Record<RecipeName, RecipeDoor>>;

export type PostRecipeName = keyof typeof RECIPE_DOORS;

export function isPostRecipeName(name: unknown): name is PostRecipeName {
  return typeof name === 'string' && Object.hasOwn(RECIPE_DOORS, name);
}

export const POST_RECIPE_NAMES: readonly PostRecipeName[] = Object.keys(RECIPE_DOORS).filter(isPostRecipeName);

export const POST_RECIPE_UNKNOWN = 'ledger.recipe_unknown';
export const POST_RECIPE_INPUT_INVALID = 'ledger.recipe_input_invalid';

const variant = <N extends PostRecipeName>(name: N) => z.object({ recipe: z.literal(name), input: RECIPE_DOORS[name].wire }).strict();
const postRecipeInput = z.discriminatedUnion('recipe', [
  variant('academyPurchase'),
  variant('academyPurchaseRefund'),
  variant('chargeEarn'),
  variant('chargeCollect'),
  variant('merchantFeeEarn'),
  variant('partnerFeeEarn'),
  variant('partnerShareEarn'),
  variant('partnerShareReturn'),
  variant('sweepFeesToRewards'),
  variant('campaignRewardLock'),
  variant('campaignRewardForfeit'),
  variant('campaignBudgetFund'),
  variant('rewardOwe'),
  variant('rewardPayOut'),
  variant('rewardReclaim'),
  variant('builderFeeEarn'),
  variant('builderFeeReceive'),
  variant('ownFundsMove'),
  variant('feeShareBudgetFund'),
  variant('feeShareOwe'),
]);

const postedEntry = z.object({
  id: z.string(),
  txId: z.string(),
  accountId: z.string(),
  assetId: z.string(),
  direction: z.enum(['debit', 'credit']),
  amount: z.string(),
  balanceAfter: z.string(),
});

const SAMPLE_USER = '11111111-1111-4111-8111-111111111111';
const SAMPLE_TX = `0x${'ab'.repeat(32)}`;
const samplePurchase = {
  course: 'perps-101',
  userId: SAMPLE_USER,
  n: '1',
  assetId: 'USDC',
  amount: '2.5',
  to: { kind: 'treasury-wallet', walletId: '0x00000000000000000000000000000000000000aa' },
  paymentId: SAMPLE_TX,
};
const SAMPLE_BUSINESS = '22222222-2222-4222-8222-222222222222';
const sampleEarn = {
  module: 'agents',
  saleId: `${SAMPLE_BUSINESS}.w1`,
  userId: SAMPLE_BUSINESS,
  memberUserId: SAMPLE_USER,
  assetId: 'USDC',
  price: { perUnit: '0.25' },
  units: '1',
};
const sampleCollect = {
  module: 'agents',
  userId: SAMPLE_USER,
  to: { kind: 'partner-reserve', partnerId: 'reserve-a' },
  paymentId: 'pay_123',
  assetId: 'USDC',
  amount: '0.25',
};

const SAMPLE_PAYEE = '33333333-3333-4333-8333-333333333333';
const SAMPLE_LOAN = '55555555-5555-4555-8555-555555555555';
const sampleMerchantFeeEarn = {
  module: 'pay',
  merchantId: SAMPLE_BUSINESS,
  paymentId: SAMPLE_LOAN,
  assetId: 'USDC',
  grossAmount: '100',
  rate: { bps: 100 },
};
const samplePartnerFeeEarn = {
  partnerId: 'card-sandbox',
  module: 'pay',
  paymentId: SAMPLE_LOAN,
  assetId: 'USDC',
  grossAmount: '100',
  rate: { bps: 100 },
};
const samplePartnerShareEarn = { partnerId: 'shop-partner', module: 'bank', paymentId: SAMPLE_LOAN, assetId: 'USDC', amount: '0.32' };
const samplePartnerShareReturn = { ...samplePartnerShareEarn, refundId: SAMPLE_USER, amount: '0.1' };
const sampleSweep = { windowId: 'bank.card:2026-11', sourceModule: 'bank', assetId: 'USDC', amount: '10' };
const SAMPLE_CAMPAIGN = '77777777-7777-4777-8777-777777777777';
const sampleRewardKey = `task:${SAMPLE_CAMPAIGN}:${SAMPLE_USER}:once`;
const sampleCampaignLock = { rewardKey: sampleRewardKey, userId: SAMPLE_USER, assetId: 'USDC', amount: '5' };
const sampleRewardId = `campaign:${SAMPLE_CAMPAIGN}:task-${SAMPLE_CAMPAIGN}-${SAMPLE_USER}-once`;
const sampleOwe = {
  campaignId: SAMPLE_CAMPAIGN,
  rewardId: sampleRewardId,
  userId: SAMPLE_USER,
  kind: 'reward',
  assetId: 'USDC',
  amount: '5',
  ceiling: { perCampaign: '1000', total: '10000' },
  owedSoFar: { campaign: '0', total: '0' },
};
const sampleBuilderEarn = {
  venueId: 'test-venue-sim',
  venueAccount: `0x${'aa'.repeat(20)}`,
  fillId: '9001',
  assetId: 'USDC',
  amount: '0.25',
  userId: SAMPLE_USER,
};
const sampleBuilderClaim = { venueId: 'test-venue-sim', claimId: 'claim-1', assetId: 'USDC', amount: '0.25' };
const sampleFeeShareFund = { venueId: 'test-venue-sim', claimId: 'claim-1', assetId: 'USDC', claimAmount: '0.25', amount: '0.1' };
const sampleFeeShareOwe = {
  venueId: 'test-venue-sim',
  venueAccount: `0x${'aa'.repeat(20)}`,
  fillId: '9001',
  recipient: { kind: 'lead-trader', userId: SAMPLE_USER },
  assetId: 'USDC',
  feeEarned: '0.25',
  rate: { bps: 2000 },
  amount: '0.05',
  sharedSoFarOnFill: '0',
};
const sampleOwnFundsMove = {
  from: { kind: 'venue-builder-account', venueId: 'test-venue-sim' },
  to: { kind: 'treasury-wallet', walletId: 'base:ops' },
  assetId: 'USDC',
  amount: '9.5',
  reference: SAMPLE_TX,
  costs: [{ kind: 'venue-withdrawal-fee', paidTo: 'test-venue-sim', amount: '0.5' }],
};

export const LEDGER_POST_RECIPE = defineProcedure({
  name: 'ledger.postRecipe',
  service: 'svc-ledger',
  transport: 'http',
  method: 'POST',
  path: '/trpc/postRecipe',
  access: {
    caller: 'service',
    callers: ['svc-bank', 'svc-trade'],
  },
  refusals: {
    [POST_RECIPE_UNKNOWN]: 'BAD_REQUEST',
    [POST_RECIPE_INPUT_INVALID]: 'BAD_REQUEST',
    'ledger.recipe_required': 'BAD_REQUEST',
    'ledger.insufficient_funds': 'BAD_REQUEST',
    'ledger.owner_identity_space': 'BAD_REQUEST',
    [REWARD_CEILING_UNSET_CODE]: 'BAD_REQUEST',
    [REWARD_CEILING_EXCEEDED_CODE]: 'BAD_REQUEST',
    [FEE_SHARE_OVER_CLAIM_CODE]: 'BAD_REQUEST',
    [FEE_SHARE_RATE_UNSET_CODE]: 'BAD_REQUEST',
    [FEE_SHARE_EXCEEDED_CODE]: 'BAD_REQUEST',
    [MERCHANT_FEE_UNSET_CODE]: 'BAD_REQUEST',
    [PARTNER_FEE_RATE_UNSET_CODE]: 'BAD_REQUEST',
    'ledger.unauthenticated': 'UNAUTHORIZED',
    'ledger.caller_unbound': 'UNAUTHORIZED',
    'ledger.caller_forbidden': 'FORBIDDEN',
    'ledger.idempotency_conflict': 'CONFLICT',
    'ledger.frozen': 'PRECONDITION_FAILED',
    'ledger.custody_layer_off': 'PRECONDITION_FAILED',
    'ledger.writes_blocked_store_unavailable': 'SERVICE_UNAVAILABLE',
    'ledger.writes_blocked_store_disk_full': 'SERVICE_UNAVAILABLE',
    'ledger.writes_blocked_clock_skew': 'SERVICE_UNAVAILABLE',
    'ledger.writes_blocked_post_expired': 'SERVICE_UNAVAILABLE',
  },
  input: postRecipeInput,
  samples: [
    { verdict: 'accept', input: { recipe: 'academyPurchase', input: samplePurchase } },
    {
      verdict: 'accept',
      input: {
        recipe: 'academyPurchaseRefund',
        input: {
          course: 'perps-101',
          userId: SAMPLE_USER,
          n: '12',
          assetId: 'USDC',
          amount: '0.000000000000000001',
          from: { kind: 'partner-reserve', partnerId: 'reserve-a' },
          paymentId: SAMPLE_TX,
        },
      },
    },
    { verdict: 'accept', input: { recipe: 'chargeEarn', input: sampleEarn } },
    { verdict: 'accept', input: { recipe: 'chargeCollect', input: sampleCollect } },
    { verdict: 'accept', input: { recipe: 'merchantFeeEarn', input: sampleMerchantFeeEarn } },
    { verdict: 'accept', input: { recipe: 'merchantFeeEarn', input: { ...sampleMerchantFeeEarn, rate: { bps: null } } } },
    { verdict: 'accept', input: { recipe: 'partnerFeeEarn', input: samplePartnerFeeEarn } },
    { verdict: 'accept', input: { recipe: 'partnerFeeEarn', input: { ...samplePartnerFeeEarn, rate: { bps: null } } } },
    { verdict: 'accept', input: { recipe: 'partnerShareEarn', input: samplePartnerShareEarn } },
    { verdict: 'accept', input: { recipe: 'partnerShareReturn', input: samplePartnerShareReturn } },
    { verdict: 'accept', input: { recipe: 'sweepFeesToRewards', input: sampleSweep } },
    {
      verdict: 'accept',
      input: {
        recipe: 'sweepFeesToRewards',
        input: { ...sampleSweep, windowId: `affiliate:fill-1:${SAMPLE_PAYEE}:h1`, sourceModule: 'trade' },
      },
    },
    { verdict: 'accept', input: { recipe: 'campaignRewardLock', input: sampleCampaignLock } },
    { verdict: 'accept', input: { recipe: 'campaignRewardForfeit', input: sampleCampaignLock } },
    {
      verdict: 'accept',
      input: {
        recipe: 'campaignBudgetFund',
        input: { campaignId: SAMPLE_CAMPAIGN, decisionId: `claim-task-${SAMPLE_USER}`, assetId: 'USDC', amount: '5' },
      },
    },
    { verdict: 'accept', input: { recipe: 'rewardOwe', input: sampleOwe } },
    { verdict: 'accept', input: { recipe: 'rewardOwe', input: { ...sampleOwe, ceiling: { perCampaign: null, total: null } } } },
    {
      verdict: 'accept',
      input: {
        recipe: 'rewardPayOut',
        input: {
          rewardId: sampleRewardId,
          from: { kind: 'treasury-wallet', walletId: 'base:ops' },
          toWallet: `0x${'Ab'.repeat(20)}`,
          chainTx: SAMPLE_TX,
          assetId: 'USDC',
          amount: '5',
        },
      },
    },
    {
      verdict: 'accept',
      input: {
        recipe: 'rewardReclaim',
        input: { campaignId: SAMPLE_CAMPAIGN, rewardId: sampleRewardId, caseId: `risk-${SAMPLE_USER}`, assetId: 'USDC', amount: '5' },
      },
    },
    { verdict: 'accept', input: { recipe: 'builderFeeEarn', input: sampleBuilderEarn } },
    {
      verdict: 'accept',
      input: { recipe: 'builderFeeEarn', input: { ...sampleBuilderEarn, fillId: '1797158544158:BTC:130201961300938' } },
    },
    { verdict: 'accept', input: { recipe: 'builderFeeReceive', input: sampleBuilderClaim } },
    { verdict: 'accept', input: { recipe: 'ownFundsMove', input: sampleOwnFundsMove } },
    { verdict: 'accept', input: { recipe: 'feeShareBudgetFund', input: sampleFeeShareFund } },
    { verdict: 'accept', input: { recipe: 'feeShareOwe', input: sampleFeeShareOwe } },
    { verdict: 'accept', input: { recipe: 'feeShareOwe', input: { ...sampleFeeShareOwe, fillId: '1797158544158:BTC:130201961300938' } } },
    { verdict: 'accept', input: { recipe: 'feeShareOwe', input: { ...sampleFeeShareOwe, rate: { bps: null } } } },
    { verdict: 'refuse', input: { recipe: 'feeShareBudgetFund', input: { ...sampleFeeShareFund, claimId: 'claim:1' } } },
    { verdict: 'refuse', input: { recipe: 'feeShareOwe', input: { ...sampleFeeShareOwe, rate: { bps: 10_001 } } } },
    {
      verdict: 'refuse',
      input: { recipe: 'feeShareOwe', input: { ...sampleFeeShareOwe, recipient: { kind: 'follower', userId: SAMPLE_USER } } },
    },
    { verdict: 'refuse', input: { recipe: 'builderFeeEarn', input: { ...sampleBuilderEarn, fillId: 'fill 1' } } },
    { verdict: 'refuse', input: { recipe: 'builderFeeEarn', input: { ...sampleBuilderEarn, venueId: 'Test-Venue' } } },
    { verdict: 'refuse', input: { recipe: 'builderFeeEarn', input: { ...sampleBuilderEarn, venueAccount: `0x${'aa'.repeat(20)}:1` } } },
    { verdict: 'refuse', input: { recipe: 'builderFeeReceive', input: { ...sampleBuilderClaim, amount: 0.25 } } },
    { verdict: 'refuse', input: { recipe: 'ownFundsMove', input: { ...sampleOwnFundsMove, reference: 'two words' } } },
    {
      verdict: 'refuse',
      input: { recipe: 'ownFundsMove', input: { ...sampleOwnFundsMove, costs: [{ kind: 'gas', paidTo: 'base', amount: '0.1' }] } },
    },
    { verdict: 'refuse', input: { recipe: 'merchantFeeEarn', input: { ...sampleMerchantFeeEarn, paymentId: 'a:b' } } },
    { verdict: 'refuse', input: { recipe: 'merchantFeeEarn', input: { ...sampleMerchantFeeEarn, rate: { bps: 10_001 } } } },
    { verdict: 'refuse', input: { recipe: 'partnerFeeEarn', input: { ...samplePartnerFeeEarn, partnerId: 'Card-Sandbox' } } },
    { verdict: 'refuse', input: { recipe: 'partnerShareEarn', input: samplePartnerShareReturn } },
    { verdict: 'refuse', input: { recipe: 'partnerShareReturn', input: samplePartnerShareEarn } },
    { verdict: 'refuse', input: { recipe: 'sweepFeesToRewards', input: { ...sampleSweep, sourceModule: 'Trade' } } },
    { verdict: 'refuse', input: { recipe: 'sweepFeesToRewards', input: { ...sampleSweep, sourceModule: 'm'.repeat(33) } } },
    { verdict: 'refuse', input: { recipe: 'chargeEarn', input: { ...sampleEarn, price: { perUnit: null } } } },
    { verdict: 'refuse', input: { recipe: 'chargeEarn', input: { ...sampleEarn, units: '0' } } },
    { verdict: 'refuse', input: { recipe: 'chargeEarn', input: { ...sampleEarn, saleId: 'a:b' } } },
    { verdict: 'refuse', input: { recipe: 'chargeCollect', input: { ...sampleCollect, amount: '-1' } } },
    { verdict: 'refuse', input: { recipe: 'chargeCollect', input: { ...sampleCollect, to: { kind: 'vault', walletId: 'w' } } } },
    { verdict: 'refuse', input: { recipe: 'academyPurchase', input: { ...samplePurchase, amount: 2.5 } } },
    { verdict: 'refuse', input: { recipe: 'academyPurchase', input: { ...samplePurchase, amount: '-1' } } },
    { verdict: 'refuse', input: { recipe: 'academyPurchase', input: { ...samplePurchase, n: '0' } } },
    { verdict: 'refuse', input: { recipe: 'academyPurchase', input: { ...samplePurchase, amount: '1.0000000000000000001' } } },
    {
      verdict: 'refuse',
      input: { recipe: 'academyPurchase', input: { ...samplePurchase, userId: 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA' } },
    },
    { verdict: 'refuse', input: { recipe: 'rewardOwe', input: { ...sampleOwe, assetId: 'USDT' } } },
    { verdict: 'refuse', input: { recipe: 'rewardOwe', input: { ...sampleOwe, ceiling: { perCampaign: '1000' } } } },
    { verdict: 'refuse', input: { recipe: 'campaignRewardLock', input: { ...sampleCampaignLock, rewardKey: 'task 1' } } },
    {
      verdict: 'refuse',
      input: {
        recipe: 'rewardPayOut',
        input: {
          rewardId: sampleRewardId,
          from: { kind: 'treasury-wallet', walletId: 'base:ops' },
          toWallet: '0x1',
          chainTx: 'c',
          assetId: 'USDC',
          amount: '5',
        },
      },
    },
    { verdict: 'refuse', input: { recipe: 'academyPurchase', input: { ...samplePurchase, extra: true } } },
    { verdict: 'refuse', input: { recipe: 'academyPurchase', input: samplePurchase, idempotencyKey: 'mine' } },
  ],
  output: z.object({
    txId: z.string().min(1),
    idempotencyKey: z.string().min(1),
    module: z.string(),
    reason: z.string(),
    hash: z.string().min(1),
    postedAt: z.string(),
    entries: z.array(postedEntry),
  }),
});

export type PostRecipeCall = z.input<typeof LEDGER_POST_RECIPE.input>;
export type PostRecipeReceipt = z.output<typeof LEDGER_POST_RECIPE.output>;

export function postRecipeRequest(body: unknown): { readonly recipe: PostRecipeName; readonly request: PostRequest } {
  const named = isRecord(body) ? body.recipe : undefined;
  if (!isPostRecipeName(named)) {
    throw new LedgerError(
      `postRecipe posts only ${POST_RECIPE_NAMES.join(', ')}; got ${JSON.stringify(named ?? null)}`,
      POST_RECIPE_UNKNOWN,
    );
  }
  const parsed = LEDGER_POST_RECIPE.input.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new LedgerError(
      `${named}: ${issue ? `${issue.path.join('.') || '(body)'}: ${issue.message}` : 'invalid'}`,
      POST_RECIPE_INPUT_INVALID,
    );
  }
  try {
    return { recipe: named, request: RECIPE_DOORS[named].run(parsed.data.input) };
  } catch (err) {
    if (err instanceof MoneyError || (err instanceof LedgerError && err.code === 'ledger.invalid_entry')) {
      throw new LedgerError(`${named}: ${err.message}`, POST_RECIPE_INPUT_INVALID);
    }
    throw err;
  }
}
