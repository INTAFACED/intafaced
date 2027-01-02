import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const CRATE = fileURLToPath(new URL('../', import.meta.url));
const NAME = 'record-post-recipe';
const CHECK = process.argv.includes('--check');
if (process.env.TZ !== 'UTC') {
  console.error(`${NAME}: run with TZ=UTC`);
  process.exit(2);
}

const record = await import('../../../packages/ledger-client/src/post-recipe-record.ts');
const { LEDGER_OPERATOR_REVERSE } = await import('../../../packages/ledger-client/src/operator-reverse-record.ts');
const gate = await import('../../../packages/ledger-client/src/gate/index.ts');
const { LedgerError, postRequestSchema } = await import('../../../packages/ledger-client/src/types.ts');
const { ledgerPostWire } = await import('../../../packages/ledger-client/src/http-client.ts');
const { formatAmount, parseAmount } = await import('../../../packages/ledger-client/src/money.ts');
const { z } = await import(
  pathToFileURL(createRequire(fileURLToPath(new URL('../../../packages/ledger-client/src/types.ts', import.meta.url))).resolve('zod')).href
);

const { isRecord } = await import('../../../packages/contracts/src/guards.ts');
const { LEDGER_POST_RECIPE, POST_RECIPE_NAMES, POST_RECIPE_UNKNOWN, POST_RECIPE_INPUT_INVALID, isPostRecipeName, postRecipeRequest } =
  record;
const { CALLER_FORBIDDEN, CALLER_UNBOUND, RECIPE_REQUIRED_CODE, assertKnownRecipePost, grantFor, judgeCallerPost } = gate;

function violationMessage(v) {
  if (v.code === CALLER_UNBOUND) return 'Ledger post requires a per-service key.';
  if (v.reason === 'module') return `Caller ${v.service} may not post module ${v.module}${v.recipe ? ` as ${v.recipe}` : ''}.`;
  return `Caller ${v.service} may not post recipe ${v.recipe ?? 'unknown'} (module ${v.module}).`;
}

function door(caller, body) {
  const named = isRecord(body) ? body.recipe : undefined;
  if (!isPostRecipeName(named)) throw new LedgerError(`postRecipe does not post ${JSON.stringify(named ?? null)}.`, POST_RECIPE_UNKNOWN);
  const grant = caller?.kind === 'bound' ? grantFor(caller.service, named) : undefined;
  if (caller?.kind === 'bound' && !grant) throw new LedgerError(`Caller ${caller.service} may not post recipe ${named}.`, CALLER_FORBIDDEN);
  const { request } = postRecipeRequest(body);
  if (caller?.kind === 'bound' && grant?.module !== request.module) {
    throw new LedgerError(`Caller ${caller.service} may not post module ${request.module} as ${named}.`, CALLER_FORBIDDEN);
  }
  const input = postRequestSchema.parse(ledgerPostWire(request));
  if (caller) {
    const judged = judgeCallerPost(caller, input);
    if (!judged.ok && caller.kind === 'bound') throw new LedgerError(violationMessage(judged.violation), judged.violation.code);
  }
  assertKnownRecipePost(input);
  return {
    post: {
      idempotencyKey: input.idempotencyKey,
      module: input.module,
      reason: input.reason,
      entries: input.entries.map((e) => ({ account: e.account, direction: e.direction, amount: formatAmount(parseAmount(e.amount)) })),
      ...(input.meta ? { meta: input.meta } : {}),
      ...(input.correlationId ? { correlationId: input.correlationId } : {}),
    },
  };
}

const STATUS = {
  [POST_RECIPE_UNKNOWN]: 400,
  [POST_RECIPE_INPUT_INVALID]: 400,
  [RECIPE_REQUIRED_CODE]: 400,
  'ledger.owner_identity_space': 400,
  'ledger.reward_ceiling_unset': 400,
  'ledger.reward_ceiling_exceeded': 400,
  'ledger.fee_share_over_claim': 400,
  'ledger.fee_share_rate_unset': 400,
  'ledger.fee_share_exceeded': 400,
  'ledger.merchant_fee_unset': 400,
  'ledger.partner_fee_rate_unset': 400,
  [CALLER_UNBOUND]: 401,
  [CALLER_FORBIDDEN]: 403,
};
function answer(caller, body) {
  try {
    return JSON.stringify(door(caller, body));
  } catch (err) {
    if (err instanceof z.ZodError) return JSON.stringify({ status: 400, body: { message: err.message } });
    if (err instanceof LedgerError && STATUS[err.code]) {
      return JSON.stringify({ status: STATUS[err.code], body: { message: err.message, code: err.code } });
    }
    throw err;
  }
}

const CAMPAIGNS_RECIPES = [
  'campaignRewardLock',
  'campaignRewardForfeit',
  'campaignBudgetFund',
  'rewardOwe',
  'rewardPayOut',
  'rewardReclaim',
  'sweepFeesToRewards',
];
const TRADE_RECIPES = ['builderFeeEarn', 'builderFeeReceive', 'ownFundsMove', 'feeShareBudgetFund', 'feeShareOwe'];
const PAY_RECIPES = ['merchantFeeEarn', 'partnerFeeEarn'];
const BANK_RECIPES = ['partnerShareEarn', 'partnerShareReturn'];

const FROZEN = `${CRATE}tests/fixtures/post-recipe.golden.jsonl`;
{
  const [head, ...lines] = readFileSync(FROZEN, 'utf8').trimEnd().split('\n');
  const { callers, answers } = JSON.parse(head);
  let replayed = 0;
  for (const line of lines) {
    const [text, said] = JSON.parse(line);
    const body = text === null ? undefined : JSON.parse(text);
    // The recordings below ask these, with today's rights.
    if (isRecord(body) && [...CAMPAIGNS_RECIPES, ...TRADE_RECIPES].includes(body.recipe)) continue;
    callers.forEach((caller, i) => {
      const got = answer(caller, body);
      if (got !== answers[said[i]]) {
        console.error(
          `${NAME}: the door no longer answers as the TypeScript service did\n  body ${text}\n  caller ${JSON.stringify(caller)}`,
        );
        console.error(`  then ${answers[said[i]]}\n  now  ${got}`);
        process.exit(1);
      }
      replayed++;
    });
  }
  console.log(`${replayed} frozen answers replayed, all the same`);
}

const USER = '22222222-2222-4222-8222-222222222222';
const PAYEE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const MAX = `${'9'.repeat(20)}.${'9'.repeat(18)}`;

const FIELDS = {};

// Bodies made field by field: of these, one of each shape is enough. A body written by hand always keeps its case.
const MADE = new WeakSet();
function fuzz(bodies, recipe, base) {
  const make = (body) => {
    MADE.add(body);
    bodies.push(body);
  };
  bodies.push({ recipe, input: base });
  for (const [field, values] of Object.entries(FIELDS[recipe])) {
    const without = { ...base };
    delete without[field];
    make({ recipe, input: without });
    for (const v of values) make({ recipe, input: { ...base, [field]: v } });
  }
  make({ recipe, input: { ...base, extra: 1 } });
  make({ recipe, input: base, idempotencyKey: 'mine' });
}
const ASSETS = ['BTC', 'U'.repeat(16), 'U'.repeat(17), ' USDC', ''];
const SOME_AMOUNTS = ['0', '12.50', '0.000000000000000001', MAX, `1${'0'.repeat(20)}`, '-1', 12.5];
const SOME_IDS = [USER.toUpperCase(), 'x', null];
const SWEEP = { windowId: 'bank.card:2026-11', sourceModule: 'bank', assetId: 'USDC', amount: '10' };
FIELDS.sweepFeesToRewards = {
  windowId: ['w', 'w'.repeat(128), 'w'.repeat(129), 'a b', '', 7, null],
  sourceModule: ['trade', 'Bank', '', 'm'.repeat(32), 'm'.repeat(33), 'fees:bank', 7, null],
  assetId: ASSETS,
  amount: SOME_AMOUNTS,
};

const CAMPAIGNS_CALLERS = [
  { kind: 'bound', service: 'svc-campaigns' },
  { kind: 'bound', service: 'svc-ops' },
  { kind: 'legacy', claimed: 'svc-campaigns' },
  { kind: 'legacy', claimed: null },
  null,
];
const CAMPAIGN = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const REWARD_KEY = `task:${CAMPAIGN}:${USER}:once`;
const REWARD_ID = `campaign:${CAMPAIGN}:task-${CAMPAIGN}-${USER}-once`;
const LOCK = { rewardKey: REWARD_KEY, userId: USER, assetId: 'USDC', amount: '5' };
const BUDGET_FUND = { campaignId: CAMPAIGN, decisionId: `claim-task-${CAMPAIGN}-${USER}-once`, assetId: 'USDC', amount: '5' };
const OWE = {
  campaignId: CAMPAIGN,
  rewardId: REWARD_ID,
  userId: USER,
  kind: 'reward',
  assetId: 'USDC',
  amount: '5',
  ceiling: { perCampaign: '1000', total: '10000' },
  owedSoFar: { campaign: '10', total: '100' },
};
const WALLET = `0x${'Ab'.repeat(20)}`;
const CHAIN = `0x${'cd'.repeat(32)}`;
const PAY_OUT = {
  rewardId: REWARD_ID,
  from: { kind: 'treasury-wallet', walletId: 'base:ops' },
  toWallet: WALLET,
  chainTx: CHAIN,
  assetId: 'USDC',
  amount: '5',
};
const RECLAIM = { campaignId: CAMPAIGN, rewardId: REWARD_ID, caseId: `risk-${USER}`, assetId: 'USDC', amount: '5' };
const REWARD_KEYS = [
  'task:x',
  `task:${'k'.repeat(177)}`,
  `task:${'k'.repeat(178)}`,
  'task',
  'Task:x',
  'task:a.b',
  'task::x',
  'task:a b',
  '',
  7,
  null,
];
const CAMPAIGN_IDS = [CAMPAIGN.toUpperCase(), 'c_1', 'a:b', 'a.b', '-a', 'c'.repeat(64), 'c'.repeat(65), '', null];
const REWARD_IDS = [
  `campaign:${CAMPAIGN}`,
  `campaign:${CAMPAIGN}:${'r'.repeat(152)}`,
  `campaign:${CAMPAIGN}:${'r'.repeat(153)}`,
  `campaign:other:x`,
  `Campaign:${CAMPAIGN}:x`,
  `campaign:${CAMPAIGN}:a.b`,
  'r'.repeat(201),
  '',
  null,
];
const REFERENCES = ['c', 'a:b', 'a.b', 'a b', 'r'.repeat(128), 'r'.repeat(129), '', 7, null];
const USDC_ONLY = ['USDT', 'usdc', ' USDC', '', null];
FIELDS.campaignRewardLock = { rewardKey: REWARD_KEYS, userId: SOME_IDS, assetId: ASSETS, amount: SOME_AMOUNTS };
FIELDS.campaignRewardForfeit = FIELDS.campaignRewardLock;
FIELDS.campaignBudgetFund = { campaignId: CAMPAIGN_IDS, decisionId: REFERENCES, assetId: USDC_ONLY, amount: SOME_AMOUNTS };
FIELDS.rewardOwe = {
  campaignId: CAMPAIGN_IDS,
  rewardId: REWARD_IDS,
  userId: SOME_IDS,
  kind: ['cashback', 'rebate', 'referral', 'prize', 'bonus', '', null],
  assetId: USDC_ONLY,
  amount: SOME_AMOUNTS,
  ceiling: [
    { perCampaign: null, total: null },
    { perCampaign: null, total: '1' },
    { perCampaign: '1', total: null },
    { perCampaign: '15', total: '10000' },
    { perCampaign: '14.99', total: '10000' },
    { perCampaign: '1000', total: '105' },
    { perCampaign: '1000', total: '104.999999999999999999' },
    { perCampaign: '0', total: '0' },
    { perCampaign: MAX, total: MAX },
    { perCampaign: `1${'0'.repeat(20)}`, total: '1' },
    { perCampaign: '1000' },
    { perCampaign: '-1', total: '1' },
    { perCampaign: '1000', total: '10000', extra: 1 },
    {},
    null,
  ],
  owedSoFar: [
    { campaign: '0', total: '0' },
    { campaign: '101', total: '100' },
    { campaign: MAX, total: MAX },
    { campaign: '995', total: '995' },
    { campaign: `1${'0'.repeat(20)}`, total: '0' },
    { campaign: '-1', total: '0' },
    { campaign: '0' },
    null,
  ],
};
FIELDS.rewardPayOut = {
  rewardId: REWARD_IDS,
  from: [
    { kind: 'venue-builder-account', venueId: 'hl' },
    { kind: 'partner-reserve', partnerId: 'reserve-a' },
    { kind: 'treasury-wallet', walletId: 'Base' },
    { kind: 'treasury-wallet', walletId: '' },
    { kind: 'customer', walletId: 'x' },
    null,
  ],
  toWallet: [WALLET.toLowerCase(), '0x1', `0x${'g'.repeat(40)}`, '', null],
  chainTx: REFERENCES,
  assetId: USDC_ONLY,
  amount: SOME_AMOUNTS,
};
FIELDS.rewardReclaim = {
  campaignId: CAMPAIGN_IDS,
  rewardId: REWARD_IDS,
  caseId: REFERENCES,
  assetId: USDC_ONLY,
  amount: SOME_AMOUNTS,
};
const CAMPAIGNS_BODIES = [
  { recipe: 'campaignRewardForfeit', input: { ...LOCK, rewardKey: `task:${'k'.repeat(177)}`, amount: '0.000000000000000001' } },
  { recipe: 'rewardReclaim', input: { ...RECLAIM, rewardId: `campaign:${CAMPAIGN}:${'r'.repeat(152)}` } },
  { recipe: 'rewardOwe', input: { ...OWE, rewardId: `campaign:${CAMPAIGN}:${'r'.repeat(150)}` } },
  { recipe: 'rewardOwe', input: { ...OWE, rewardId: `campaign:${CAMPAIGN}:${'r'.repeat(151)}` } },
  {
    recipe: 'rewardOwe',
    input: { ...OWE, amount: MAX, owedSoFar: { campaign: '0', total: '0' }, ceiling: { perCampaign: MAX, total: MAX } },
  },
  { recipe: 'campaignBudgetFund', input: { ...BUDGET_FUND, campaignId: 'c'.repeat(50), decisionId: 'd'.repeat(128) } },
  {
    recipe: 'sweepFeesToRewards',
    input: { windowId: `campaigns:${'f'.repeat(40)}`, sourceModule: 'trade', assetId: 'USDC', amount: '10' },
  },
  {
    recipe: 'sweepFeesToRewards',
    input: { windowId: `affiliate:fill-7:${PAYEE}:h1`, sourceModule: 'trade', assetId: 'USDT', amount: '1.25' },
  },
  { recipe: 'campaignRewardLock', input: OWE },
  { recipe: 'rewardOwe', input: LOCK },
  { recipe: 'rewardPayOut', input: RECLAIM },
  { recipe: 'rewardReclaim', input: BUDGET_FUND },
];
for (const [recipe, base] of [
  ['campaignRewardLock', LOCK],
  ['campaignRewardForfeit', LOCK],
  ['campaignBudgetFund', BUDGET_FUND],
  ['rewardOwe', OWE],
  ['rewardPayOut', PAY_OUT],
  ['rewardReclaim', RECLAIM],
  ['sweepFeesToRewards', SWEEP],
]) {
  fuzz(CAMPAIGNS_BODIES, recipe, base);
}
// A recipe that left (project-state decision PR #5488) is as unknown as one that never was.
CAMPAIGNS_BODIES.push({ recipe: 'campaignRewardUnlock', input: LOCK });

const TRADE_CALLERS = [
  { kind: 'bound', service: 'svc-trade' },
  { kind: 'bound', service: 'svc-p2p' },
  { kind: 'legacy', claimed: 'svc-trade' },
  { kind: 'legacy', claimed: null },
  null,
];
const OWNER = `0x${'aa'.repeat(20)}`;
const EARN = {
  venueId: 'test-venue-sim',
  venueAccount: `${OWNER}/0x${'bb'.repeat(20)}`,
  fillId: '9001',
  assetId: 'USDC',
  amount: '0.25',
  userId: USER,
};
const CLAIM = { venueId: 'test-venue-sim', claimId: 'claim-1', assetId: 'USDC', amount: '0.65' };
const SWEEP_TX = `0x${'cd'.repeat(32)}`;
const MOVE = {
  from: { kind: 'venue-builder-account', venueId: 'test-venue-sim' },
  to: { kind: 'treasury-wallet', walletId: 'arbitrum:ops' },
  assetId: 'USDC',
  amount: '9.49',
  reference: SWEEP_TX,
  costs: [
    { kind: 'venue-withdrawal-fee', paidTo: 'test-venue-sim', amount: '1' },
    { kind: 'network-fee', paidTo: 'arbitrum', amount: '0.01' },
  ],
};
const VENUE_IDS = ['hl', 'v'.repeat(32), 'v'.repeat(33), 'Sim', '-sim', 'a:b', '', 7, null];
const VENUE_REFS = ['x', 'r'.repeat(128), 'r'.repeat(129), 'a:b', 'a b', '', 7, null];
const PLACES = [
  { kind: 'venue-builder-account', venueId: 'hl' },
  { kind: 'partner-reserve', partnerId: 'reserve-a' },
  { kind: 'treasury-wallet', walletId: 'arbitrum:ops' },
  { kind: 'treasury-wallet', walletId: 'Base' },
  { kind: 'treasury-wallet', walletId: '' },
  { kind: 'customer', walletId: 'x' },
  null,
];
FIELDS.builderFeeEarn = {
  venueId: VENUE_IDS,
  venueAccount: VENUE_REFS,
  fillId: VENUE_REFS,
  assetId: ASSETS,
  amount: SOME_AMOUNTS,
  userId: ['u-1', 'u'.repeat(128), 'u'.repeat(129), ' u', '', 7, null],
};
FIELDS.builderFeeReceive = { venueId: VENUE_IDS, claimId: VENUE_REFS, assetId: ASSETS, amount: SOME_AMOUNTS };
FIELDS.ownFundsMove = {
  from: PLACES,
  to: PLACES,
  assetId: ASSETS,
  amount: SOME_AMOUNTS,
  reference: ['x', 'r'.repeat(128), 'r'.repeat(129), 'a b', '', 7, null],
  costs: [
    [],
    [{ kind: 'network-fee', paidTo: 'arbitrum', amount: '0.01' }],
    [{ kind: 'network-fee', paidTo: 'arbitrum', amount: '0' }],
    [{ kind: 'network-fee', paidTo: 'arbitrum', amount: '-1' }],
    [{ kind: 'network-fee', paidTo: 'Arbitrum', amount: '0.01' }],
    [{ kind: 'gas', paidTo: 'arbitrum', amount: '0.01' }],
    [{ kind: 'network-fee', paidTo: 'arbitrum', amount: '0.01', extra: 1 }],
    [
      { kind: 'network-fee', paidTo: 'arbitrum', amount: '0.01' },
      { kind: 'network-fee', paidTo: 'arbitrum', amount: '0.02' },
    ],
    [
      { kind: 'network-fee', paidTo: 'a', amount: '1' },
      { kind: 'network-fee', paidTo: 'b', amount: '1' },
      { kind: 'network-fee', paidTo: 'c', amount: '1' },
      { kind: 'network-fee', paidTo: 'd', amount: '1' },
      { kind: 'network-fee', paidTo: 'e', amount: '1' },
    ],
    { kind: 'network-fee', paidTo: 'arbitrum', amount: '0.01' },
    null,
  ],
};
const TRADE_BODIES = [
  { recipe: 'builderFeeEarn', input: { ...EARN, amount: '0.000000000000000001' } },
  { recipe: 'builderFeeEarn', input: { ...EARN, amount: MAX, assetId: 'U'.repeat(16) } },
  { recipe: 'builderFeeEarn', input: { ...EARN, venueId: 'v'.repeat(32), venueAccount: 'a'.repeat(85), fillId: 'f'.repeat(69) } },
  { recipe: 'builderFeeEarn', input: { ...EARN, venueId: 'v'.repeat(32), venueAccount: 'a'.repeat(85), fillId: 'f'.repeat(70) } },
  { recipe: 'builderFeeReceive', input: { ...CLAIM, amount: '0.000000000000000001' } },
  { recipe: 'builderFeeReceive', input: { ...CLAIM, venueId: 'v'.repeat(32), claimId: 'c'.repeat(128) } },
  { recipe: 'ownFundsMove', input: { ...MOVE, costs: undefined } },
  {
    recipe: 'ownFundsMove',
    input: { ...MOVE, amount: MAX, costs: [{ kind: 'network-fee', paidTo: 'arbitrum', amount: '0.000000000000000001' }] },
  },
  {
    recipe: 'ownFundsMove',
    input: {
      ...MOVE,
      amount: '99999999999999999999.999999999999999998',
      costs: [{ kind: 'network-fee', paidTo: 'arbitrum', amount: '0.000000000000000001' }],
    },
  },
  { recipe: 'ownFundsMove', input: { ...MOVE, to: MOVE.from } },
  { recipe: 'ownFundsMove', input: { ...MOVE, from: { kind: 'treasury-wallet', walletId: 'w'.repeat(128) }, reference: 'r'.repeat(128) } },
  { recipe: 'builderFeeEarn', input: CLAIM },
  { recipe: 'builderFeeReceive', input: EARN },
  { recipe: 'ownFundsMove', input: CLAIM },
  { recipe: 'rewardPayOut', input: MOVE },
];
const LEAD = 'abcdef12-3456-4789-8abc-def012345678';
const SHARE_FUND = { venueId: 'test-venue-sim', claimId: 'claim-1', assetId: 'USDC', claimAmount: '0.65', amount: '0.13' };
const OWE_SHARE = {
  venueId: 'test-venue-sim',
  venueAccount: `${OWNER}/0x${'bb'.repeat(20)}`,
  fillId: '9001',
  recipient: { kind: 'lead-trader', userId: LEAD },
  assetId: 'USDC',
  feeEarned: '0.25',
  rate: { bps: 2000 },
  amount: '0.05',
  sharedSoFarOnFill: '0',
};
FIELDS.feeShareBudgetFund = { venueId: VENUE_IDS, claimId: VENUE_REFS, assetId: ASSETS, claimAmount: SOME_AMOUNTS, amount: SOME_AMOUNTS };
FIELDS.feeShareOwe = {
  venueId: VENUE_IDS,
  venueAccount: VENUE_REFS,
  fillId: VENUE_REFS,
  recipient: [
    { kind: 'affiliate', userId: LEAD },
    { kind: 'follower', userId: LEAD },
    { kind: 'lead-trader', userId: LEAD.toUpperCase() },
    { kind: 'lead-trader', userId: 'lead-1' },
    { kind: 'lead-trader' },
    { kind: 'lead-trader', userId: LEAD, extra: 1 },
    LEAD,
    null,
  ],
  assetId: ASSETS,
  feeEarned: SOME_AMOUNTS,
  rate: [
    { bps: null },
    { bps: 0 },
    { bps: 10_000 },
    { bps: 10_001 },
    { bps: -1 },
    { bps: 1.5 },
    { bps: '2000' },
    {},
    { bps: 2000, x: 1 },
    2000,
    null,
  ],
  amount: SOME_AMOUNTS,
  sharedSoFarOnFill: SOME_AMOUNTS,
};
TRADE_BODIES.push(
  { recipe: 'feeShareBudgetFund', input: { ...SHARE_FUND, amount: '0.65' } },
  { recipe: 'feeShareBudgetFund', input: { ...SHARE_FUND, amount: '0.650000000000000001' } },
  { recipe: 'feeShareBudgetFund', input: { ...SHARE_FUND, amount: '0.000000000000000001', claimAmount: MAX } },
  { recipe: 'feeShareBudgetFund', input: { ...SHARE_FUND, venueId: 'v'.repeat(32), claimId: 'c'.repeat(128) } },
  { recipe: 'feeShareOwe', input: { ...OWE_SHARE, amount: '0.05' } },
  { recipe: 'feeShareOwe', input: { ...OWE_SHARE, amount: '0.050000000000000001' } },
  { recipe: 'feeShareOwe', input: { ...OWE_SHARE, rate: { bps: 0 }, amount: '0.000000000000000001' } },
  { recipe: 'feeShareOwe', input: { ...OWE_SHARE, rate: { bps: 10_000 }, amount: '0.25' } },
  { recipe: 'feeShareOwe', input: { ...OWE_SHARE, feeEarned: '0.000000000000000001', rate: { bps: 1 }, amount: '0.000000000000000001' } },
  { recipe: 'feeShareOwe', input: { ...OWE_SHARE, sharedSoFarOnFill: '0.2' } },
  { recipe: 'feeShareOwe', input: { ...OWE_SHARE, sharedSoFarOnFill: '0.200000000000000001' } },
  {
    recipe: 'feeShareOwe',
    input: { ...OWE_SHARE, feeEarned: MAX, rate: { bps: 10_000 }, amount: MAX, sharedSoFarOnFill: '0.000000000000000001' },
  },
  { recipe: 'feeShareOwe', input: { ...OWE_SHARE, rate: { bps: null }, amount: '1' } },
  { recipe: 'feeShareOwe', input: { ...OWE_SHARE, venueId: 'v'.repeat(32), venueAccount: 'a'.repeat(85), fillId: 'f'.repeat(10) } },
  { recipe: 'feeShareOwe', input: { ...OWE_SHARE, venueId: 'v'.repeat(32), venueAccount: 'a'.repeat(85), fillId: 'f'.repeat(11) } },
  {
    recipe: 'feeShareOwe',
    input: {
      ...OWE_SHARE,
      recipient: { kind: 'affiliate', userId: LEAD },
      venueId: 'v'.repeat(32),
      venueAccount: 'a'.repeat(87),
      fillId: 'f'.repeat(10),
    },
  },
  { recipe: 'feeShareBudgetFund', input: OWE_SHARE },
  { recipe: 'feeShareOwe', input: SHARE_FUND },
  { recipe: 'feeShareOwe', input: CLAIM },
);
for (const [recipe, base] of [
  ['builderFeeEarn', EARN],
  ['builderFeeReceive', CLAIM],
  ['ownFundsMove', MOVE],
  ['feeShareBudgetFund', SHARE_FUND],
  ['feeShareOwe', OWE_SHARE],
]) {
  fuzz(TRADE_BODIES, recipe, base);
}
const PAY_CALLERS = [
  { kind: 'bound', service: 'svc-bank' },
  { kind: 'bound', service: 'svc-pay' },
  { kind: 'legacy', claimed: 'svc-pay' },
  { kind: 'legacy', claimed: null },
  null,
];
const MERCHANT = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const PAY_MERCHANT_FEE = {
  module: 'pay',
  merchantId: MERCHANT,
  paymentId: 'pay-fee-1',
  assetId: 'USDC',
  grossAmount: '100',
  rate: { bps: 100 },
};
const PAY_PARTNER_FEE = {
  partnerId: 'card-sandbox',
  module: 'pay',
  paymentId: 'pay-pfee-1',
  assetId: 'USDC',
  grossAmount: '100',
  rate: { bps: 100 },
};
const PAY_FEE_MODULES = ['pay', 'trade', 'm'.repeat(64), 'm'.repeat(65), 'Pay', 'a:b', 'a.b', '', 7, null];
const PAY_FEE_REFS = ['p', 'p'.repeat(128), 'p'.repeat(129), 'a:b', 'a b', '', 7, null];
const PAY_FEE_RATES = [
  { bps: 0 },
  { bps: 1 },
  { bps: 10_000 },
  { bps: null },
  { bps: -1 },
  { bps: 10_001 },
  { bps: 1.5 },
  { bps: '100' },
  {},
  { bps: 100, extra: 1 },
  null,
  100,
];
FIELDS.merchantFeeEarn = {
  module: PAY_FEE_MODULES,
  merchantId: SOME_IDS,
  paymentId: PAY_FEE_REFS,
  assetId: ASSETS,
  grossAmount: SOME_AMOUNTS,
  rate: PAY_FEE_RATES,
};
FIELDS.partnerFeeEarn = {
  partnerId: PAY_FEE_MODULES,
  module: PAY_FEE_MODULES,
  paymentId: PAY_FEE_REFS,
  assetId: ASSETS,
  grossAmount: SOME_AMOUNTS,
  rate: PAY_FEE_RATES,
};
const PAY_BODIES = [
  { recipe: 'merchantFeeEarn', input: { ...PAY_MERCHANT_FEE, grossAmount: '100.00' } },
  { recipe: 'merchantFeeEarn', input: { ...PAY_MERCHANT_FEE, grossAmount: '0.000000000000000001', rate: { bps: 1 } } },
  { recipe: 'merchantFeeEarn', input: { ...PAY_MERCHANT_FEE, grossAmount: MAX, rate: { bps: 10_000 } } },
  { recipe: 'merchantFeeEarn', input: { ...PAY_MERCHANT_FEE, module: 'm'.repeat(64), paymentId: 'p'.repeat(115) } },
  { recipe: 'merchantFeeEarn', input: { ...PAY_MERCHANT_FEE, module: 'm'.repeat(64), paymentId: 'p'.repeat(116) } },
  { recipe: 'merchantFeeEarn', input: PAY_PARTNER_FEE },
  { recipe: 'partnerFeeEarn', input: { ...PAY_PARTNER_FEE, grossAmount: '100.00' } },
  { recipe: 'partnerFeeEarn', input: { ...PAY_PARTNER_FEE, grossAmount: '0.000000000000000001', rate: { bps: 1 } } },
  { recipe: 'partnerFeeEarn', input: { ...PAY_PARTNER_FEE, grossAmount: MAX, rate: { bps: 10_000 } } },
  { recipe: 'partnerFeeEarn', input: { ...PAY_PARTNER_FEE, partnerId: 'p'.repeat(64), paymentId: 'q'.repeat(116) } },
  { recipe: 'partnerFeeEarn', input: { ...PAY_PARTNER_FEE, partnerId: 'p'.repeat(64), paymentId: 'q'.repeat(117) } },
  { recipe: 'partnerFeeEarn', input: PAY_MERCHANT_FEE },
];
fuzz(PAY_BODIES, 'merchantFeeEarn', PAY_MERCHANT_FEE);
fuzz(PAY_BODIES, 'partnerFeeEarn', PAY_PARTNER_FEE);

const BANK_CALLERS = [
  { kind: 'bound', service: 'svc-bank' },
  { kind: 'bound', service: 'svc-trade' },
  { kind: 'legacy', claimed: 'svc-bank' },
  { kind: 'legacy', claimed: null },
  null,
];
const BANK_EARN = { partnerId: 'shop-partner', module: 'bank', paymentId: 'sale-1', assetId: 'USDC', amount: '0.32' };
const BANK_RETURN = { ...BANK_EARN, refundId: 'refund-1', amount: '0.11' };
FIELDS.partnerShareEarn = {
  partnerId: PAY_FEE_MODULES,
  module: PAY_FEE_MODULES,
  paymentId: PAY_FEE_REFS,
  assetId: ASSETS,
  amount: SOME_AMOUNTS,
};
FIELDS.partnerShareReturn = { ...FIELDS.partnerShareEarn, refundId: PAY_FEE_REFS };
const BANK_BODIES = [
  { recipe: 'partnerShareEarn', input: { ...BANK_EARN, assetId: 'IDR', amount: '15000' } },
  { recipe: 'partnerShareReturn', input: { ...BANK_RETURN, assetId: 'IDR', amount: '15000' } },
  { recipe: 'partnerShareEarn', input: { ...BANK_EARN, amount: '0.000000000000000001' } },
  { recipe: 'partnerShareEarn', input: { ...BANK_EARN, amount: MAX } },
  { recipe: 'partnerShareReturn', input: { ...BANK_RETURN, amount: MAX } },
  { recipe: 'partnerShareEarn', input: { ...BANK_EARN, partnerId: 'p'.repeat(64), paymentId: 'q'.repeat(114) } },
  { recipe: 'partnerShareEarn', input: { ...BANK_EARN, partnerId: 'p'.repeat(64), paymentId: 'q'.repeat(115) } },
  { recipe: 'partnerShareReturn', input: { ...BANK_RETURN, partnerId: 'p'.repeat(64), refundId: 'q'.repeat(112) } },
  { recipe: 'partnerShareReturn', input: { ...BANK_RETURN, partnerId: 'p'.repeat(64), refundId: 'q'.repeat(113) } },
  { recipe: 'partnerShareEarn', input: BANK_RETURN },
  { recipe: 'partnerShareReturn', input: BANK_EARN },
];
fuzz(BANK_BODIES, 'partnerShareEarn', BANK_EARN);
fuzz(BANK_BODIES, 'partnerShareReturn', BANK_RETURN);

function kindOf(asked, said) {
  const recipe = isRecord(asked) ? asked.recipe : null;
  // Who or what ended an escrow decides whether it may be refunded, word by word.
  const input = isRecord(asked) && isRecord(asked.input) ? asked.input : {};
  // The calendar is one sentence for every wrong day, so each day asked keeps its case. So does a list that names one account twice.
  const paid = (Array.isArray(input.recipients) ? input.recipients : []).map((r) => JSON.stringify(r?.to));
  const word =
    input.resolution ?? (/^\d{4}-\d{2}-\d{2}$/.test(input.date) ? input.date : new Set(paid).size < paid.length ? 'twice' : undefined);
  const kinds = said.map((a) => {
    const { post, body } = JSON.parse(a);
    if (post)
      return `${post.module} ${post.reason} ${post.entries.map((e) => `${e.account.kind}${e.direction}`)} ${Object.keys(post.meta ?? {})}`;
    if (body.code === undefined) return 'invalid';
    // Each different sentence keeps a case, because one code can hold two limits. The shape of an input keeps one for all.
    const shape = body.code === POST_RECIPE_INPUT_INVALID && /: (input\b|: |Unrecognized|Invalid)/.test(body.message);
    return !shape ? `${body.code} ${body.message}`.replace(/"[^"]*"|\([^)]*\)|\S*\d\S*/g, '') : body.code;
  });
  return { key: JSON.stringify([recipe, kinds, word ?? null]), most: said.some((a) => a.startsWith('{"post"')) ? 2 : 1 };
}
// The code that posted these left (project-state decision PR #5314 and PR #5488). A door without service keys still shows what they book.
const NO_SERVICE_POSTS = new Set(['merchantFeeEarn', 'partnerFeeEarn', 'feeShareBudgetFund', 'feeShareOwe', ...CAMPAIGNS_RECIPES]);

function recording(recipes, bodies, callers) {
  const answers = [];
  const answerIndex = new Map();
  const cases = [];
  const seen = new Set();
  const kept = new Map();
  for (const body of bodies) {
    const text = JSON.stringify(body);
    if (seen.has(text)) continue;
    seen.add(text);
    const answered = callers.map((caller) => answer(caller, JSON.parse(text)));
    const { key, most } = kindOf(body, answered);
    if (MADE.has(body) && (kept.get(key) ?? 0) >= most) continue;
    kept.set(key, (kept.get(key) ?? 0) + 1);
    const said = answered.map((a) => {
      if (!answerIndex.has(a)) answerIndex.set(a, answers.push(a) - 1);
      return answerIndex.get(a);
    });
    cases.push([text, said]);
  }
  for (const recipe of recipes) {
    if (!POST_RECIPE_NAMES.includes(recipe)) throw new Error(`${NAME}: the door does not post ${recipe}`);
    const books = (caller) =>
      cases.some(([text, said]) => JSON.parse(text).recipe === recipe && answers[said[callers.indexOf(caller)]].startsWith('{"post"'));
    const poster = NO_SERVICE_POSTS.has(recipe) ? null : callers[0];
    if (!books(poster)) throw new Error(`${NAME}: no body books ${recipe} for ${JSON.stringify(poster)}`);
    const keyed = callers.find((caller) => caller?.kind === 'bound' && books(caller));
    if (poster === null && keyed) throw new Error(`${NAME}: ${keyed.service} books ${recipe}, which no service may post`);
  }
  const posts = answers.filter((a) => a.startsWith('{"post"')).length;
  const text = `${[JSON.stringify({ recipes, callers, answers }), ...cases.map((c) => JSON.stringify(c))].join('\n')}\n`;
  return { cases: cases.length, posts, text };
}
const campaigns = recording(CAMPAIGNS_RECIPES, CAMPAIGNS_BODIES, CAMPAIGNS_CALLERS);
const trade = recording(TRADE_RECIPES, TRADE_BODIES, TRADE_CALLERS);
const pay = recording(PAY_RECIPES, PAY_BODIES, PAY_CALLERS);
const bank = recording(BANK_RECIPES, BANK_BODIES, BANK_CALLERS);

const SCHEMAS = `${CRATE}src/door/schemas.json`;
const tree = JSON.parse(readFileSync(SCHEMAS, 'utf8'));
const canon = (v) => JSON.stringify(v);
const byContent = new Map();
tree.nodes.forEach((n, i) => {
  if (!byContent.has(canon(n))) byContent.set(canon(n), i);
});
function place(n) {
  const key = canon(n);
  if (!byContent.has(key)) byContent.set(key, tree.nodes.push(n) - 1);
  return byContent.get(key);
}

function checkOf(c) {
  const d = c._zod.def;
  if (d.when && !(['min_length', 'max_length'].includes(d.check) && d.when.toString().includes('val.length !== undefined'))) {
    throw new Error(`a check with its own when: ${d.check}`);
  }
  if (d.error || d.abort) throw new Error(`a check with its own error or abort: ${d.check}`);
  switch (d.check) {
    case 'min_length':
      return { k: 'min_length', n: d.minimum };
    case 'max_length':
      return { k: 'max_length', n: d.maximum };
    case 'string_format':
      if (d.format === 'regex') return { k: 'regex', src: d.pattern.toString() };
      throw new Error(`string format ${d.format}`);
    case 'greater_than':
      return { k: 'gt', v: d.value, incl: d.inclusive };
    case 'less_than':
      return { k: 'lt', v: d.value, incl: d.inclusive };
    case 'number_format':
      if (d.format !== 'safeint') throw new Error(`number format ${d.format}`);
      return { k: 'int' };
    default:
      throw new Error(`check ${d.check}`);
  }
}

function node(s) {
  const d = s._zod.def;
  if (d.error) throw new Error(`a ${d.type} schema with its own error`);
  const self = s._zod.traits.has('$ZodCheck') && d.type === 'string' ? [s] : [];
  const checks = [...self, ...(d.checks ?? [])].map(checkOf);
  const withChecks = (o) => place(checks.length ? { ...o, checks } : o);
  switch (d.type) {
    case 'string':
    case 'number':
    case 'boolean':
      if (d.coerce) throw new Error('a coerced schema');
      return withChecks({ t: d.type });
    case 'unknown':
      return withChecks({ t: 'unknown' });
    case 'enum':
      return withChecks({ t: 'enum', values: s.options });
    case 'literal':
      return withChecks({ t: 'literal', values: d.values });
    case 'object': {
      const shape = Object.entries(d.shape).map(([k, v]) => [k, node(v)]);
      let catchall = null;
      if (d.catchall) {
        const t = d.catchall._zod.def.type;
        if (t === 'never') catchall = 'strict';
        else if (t === 'unknown') catchall = 'passthrough';
        else throw new Error(`catchall ${t}`);
      }
      return withChecks({ t: 'object', shape, ...(catchall ? { catchall } : {}) });
    }
    case 'array':
      return withChecks({ t: 'array', el: node(d.element) });
    case 'optional':
    case 'nullable':
      return withChecks({ t: d.type, in: node(d.innerType) });
    case 'union':
      if (d.discriminator !== undefined) {
        if (d.unionFallback) throw new Error('a discriminated union with a fallback');
        return withChecks({ t: 'dunion', disc: d.discriminator, options: d.options.map(node) });
      }
      if (d.inclusive === false) throw new Error('an exclusive union');
      return withChecks({ t: 'union', options: d.options.map(node) });
    default:
      throw new Error(`schema type ${d.type}`);
  }
}

tree.inputs.postRecipe = node(LEDGER_POST_RECIPE.input);
tree.inputs.postRecipeReply = node(LEDGER_POST_RECIPE.output);
tree.inputs.operatorReverse = node(LEDGER_OPERATOR_REVERSE.input);
tree.inputs.operatorReverseReply = node(LEDGER_OPERATOR_REVERSE.output);

const reached = new Set();
const visit = (id) => {
  if (reached.has(id)) return;
  reached.add(id);
  const n = tree.nodes[id];
  for (const [, c] of n.shape ?? []) visit(c);
  for (const c of n.options ?? []) visit(c);
  for (const k of ['el', 'in', 'key']) if (n[k] !== undefined) visit(n[k]);
  if (n.t === 'record' || n.t === 'pipe') {
    if (n.value !== undefined) visit(n.value);
    if (n.out !== undefined) visit(n.out);
  }
};
Object.values(tree.inputs).forEach(visit);
const renumber = new Map();
const nodes = [];
tree.nodes.forEach((n, i) => {
  if (reached.has(i)) renumber.set(i, nodes.push(n) - 1);
});
const re = (id) => renumber.get(id);
const nodesOut = nodes.map((n) => {
  const o = { ...n };
  if (o.shape) o.shape = o.shape.map(([k, c]) => [k, re(c)]);
  if (o.options) o.options = o.options.map(re);
  for (const k of ['el', 'in', 'key']) if (o[k] !== undefined) o[k] = re(o[k]);
  if (o.t === 'record' || o.t === 'pipe') {
    if (o.value !== undefined) o.value = re(o.value);
    if (o.out !== undefined) o.out = re(o.out);
  }
  return o;
});
const inputsOut = Object.fromEntries(Object.entries(tree.inputs).map(([k, id]) => [k, re(id)]));

const PRETTIER = fileURLToPath(new URL('../../../node_modules/.bin/prettier', import.meta.url));
const pretty = (file, text) => execFileSync(PRETTIER, ['--stdin-filepath', file], { input: text, encoding: 'utf8', maxBuffer: 1 << 28 });
const outputs = [
  [SCHEMAS, pretty(SCHEMAS, `${JSON.stringify({ nodes: nodesOut, inputs: inputsOut })}\n`)],
  [`${CRATE}tests/fixtures/recipes/campaigns.jsonl`, campaigns.text],
  [`${CRATE}tests/fixtures/recipes/trade.jsonl`, trade.text],
  [`${CRATE}tests/fixtures/recipes/pay.jsonl`, pay.text],
  [`${CRATE}tests/fixtures/recipes/bank.jsonl`, bank.text],
];
let stale = 0;
for (const [file, text] of outputs) {
  if (CHECK) {
    let was = '';
    try {
      was = readFileSync(file, 'utf8');
    } catch {}
    if (was !== text) {
      console.error(`stale: ${file.slice(ROOT.length)}`);
      stale++;
    }
  } else writeFileSync(file, text);
}
const groups = { campaigns, trade, pay, bank };
const counts = Object.entries(groups).map(([name, { cases, posts }]) => `${name} ${cases} bodies (${posts} distinct posts)`);
console.log(`${counts.join(', ')}, ${nodesOut.length} schema parts`);
if (stale) process.exit(1);
