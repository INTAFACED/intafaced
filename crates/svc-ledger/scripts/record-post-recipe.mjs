// Records, from `@intafaced/ledger-client` in this checkout, what the Rust ledger's `postRecipe` door is held to now
// that the TypeScript svc-ledger is gone (`record-door.mjs` recorded the rest before it was deleted, and its files are
// the reference for what they hold):
//
// - `src/door/schemas.json`: the `postRecipe` input and the `postRecipeReply` output, as the record
//   (`post-recipe-record.ts`) writes them, in the tree of zod 4 parts the kit's schema engine runs; and the
//   `operatorReverse` input and `operatorReverseReply` output from that door's record (`operator-reverse-record.ts`),
//   a door the TypeScript service never had. Every other part is kept as recorded; a part nothing names any more is
//   dropped.
// - `tests/fixtures/input-parity.golden.json`: zod's verdict on each `postRecipe` and `postRecipeReply` input there,
//   and on the record's own samples; the same for the `operatorReverse` record's samples.
// - `tests/fixtures/post-recipe-bank.golden.jsonl`: what the door answers each caller for bodies made to reach each
//   check of svc-bank's recipes (`bankTransfer`, `payReceivedHold`, `payReceivedRelease`, `payReceivedReturn`,
//   `earnDeposit`, `earnWithdraw`, `earnPoolFund`, `earnInterest`): its refusal on the wire, or the post it hands the
//   ledger. Same shape as `post-recipe.golden.jsonl`.
// - `tests/fixtures/post-recipe-bank-2.golden.jsonl`: the same for svc-bank's other recipes (`BANK_RECIPES_2`: loans,
//   business approvals and payroll, ramps and card holds, cashback), in its own file so each stays reviewable.
// - `tests/fixtures/post-recipe-ops.golden.jsonl`: the same for svc-ops' staff holds (`OPS_RECIPES`), recorded for svc-ops
//   and for callers with no grant for them.
// - `tests/fixtures/post-recipe-token.golden.jsonl`: the same for svc-token's staking, burn and emission
//   (`TOKEN_RECIPES`), recorded for svc-token and for callers with no grant for them.
// - `tests/fixtures/post-recipe-campaigns.golden.jsonl`: the same for svc-campaigns' locked rewards and the launch path's
//   budget, Owe, Pay and reclaim (`CAMPAIGNS_RECIPES`), recorded for svc-campaigns and for callers with no grant for them.
// - `tests/fixtures/post-recipe-p2p.golden.jsonl`: the same for svc-p2p's escrow (`P2P_RECIPES`), recorded for svc-p2p and
//   for callers with no grant for them.
// - `tests/fixtures/post-recipe-market.golden.jsonl`: the same for svc-market's purchases (`MARKET_RECIPES`), recorded for
//   svc-market and for callers with no grant for them.
// - `tests/fixtures/post-recipe-trade.golden.jsonl`: the same for svc-trade's builder fees, own-funds sweep, copy fee
//   share, house-maker quotes, futures insurance top-up, futures payout and futures close legs (`TRADE_RECIPES`), recorded for svc-trade and for callers with no grant for them.
// - `tests/fixtures/post-recipe-trade-2.golden.jsonl`: the same for svc-trade's futures margin (`TRADE_RECIPES_2`: a
//   position's lock and top-ups, an order's hold, fill and release) and funding (a period's payment between two
//   positions), kept apart so neither file's first line outgrows what one review reads.
// - `tests/fixtures/post-recipe-trade-3.golden.jsonl`: the same for svc-trade's spot holds (`TRADE_RECIPES_3`: the token
//   buyback's hold and its release) and for a call's `attribution` (the session and API key ids the door writes into the
//   post's meta) on the spot holds and on another recipe.
// - `tests/fixtures/post-recipe-trade-4.golden.jsonl`: the same for svc-trade's spot fills (`TRADE_RECIPES_4`: two
//   customers matched, the maker's rebate, the token buyback taking a resting ask) and a fill's `attribution` (one stamp
//   for the maker and one for the taker).
// - `tests/fixtures/post-recipe-trade-5.golden.jsonl`: the same for the fee charge in both modes (`TRADE_RECIPES_5`:
//   svc-agents' usage charge in the asset, svc-trade's spot fee in the token), recorded for both and for a caller with
//   no grant for it; it holds the frozen `feeCharge` bodies too.
// - `tests/fixtures/post-recipe-pay.golden.jsonl`: the same for svc-pay's ramps (`PAY_RECIPES`: a deposit the chain
//   took back, and svc-pay's deposits and withdrawals with the quoted network fee on the recipes svc-bank's recording
//   holds), recorded for svc-pay and for callers with no grant for them.
// - `tests/fixtures/post-recipe-pay-chargebacks.golden.jsonl`: the same for svc-pay's chargebacks (`PAY_CHARGEBACK_RECIPES`:
//   a chargeback's debit, the fund's cover, a won representment and the fund's repayment).
// - `tests/fixtures/post-recipe-pay-fx.golden.jsonl`: the same for svc-pay's FX conversions (`PAY_FX_RECIPES`:
//   holds, releases, fills, below-minimum settlements and late fills), in its own recording so no golden hunk outgrows review.
//
// The door is `handleS2sPostRecipe` as the deleted service ran it up to `ledger.post` (read it in git history:
// `git show 653924e16^:services/svc-ledger/src/s2s-http.ts`), over this package's own record, gate and recipes. Before
// it writes anything, it replays every body of the frozen `post-recipe.golden.jsonl` and stops unless it gives each
// recorded caller the very answer the TypeScript service gave: the stand-in is held to the service it replaces.
//
// Run from the repository root, with the workspace packages built (`pnpm --filter "@intafaced/ledger-client^..." build`):
//   TZ=UTC node --import tsx crates/svc-ledger/scripts/record-post-recipe.mjs          writes the files
//   TZ=UTC node --import tsx crates/svc-ledger/scripts/record-post-recipe.mjs --check  fails when a written file is stale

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

// Literal paths, so the dead-code scan (knip.jsonc) sees what this reads.
const record = await import('../../../packages/ledger-client/src/post-recipe-record.ts');
const { LEDGER_OPERATOR_REVERSE } = await import('../../../packages/ledger-client/src/operator-reverse-record.ts');
const gate = await import('../../../packages/ledger-client/src/gate/index.ts');
const { LedgerError, postRequestSchema } = await import('../../../packages/ledger-client/src/types.ts');
const { ledgerPostWire } = await import('../../../packages/ledger-client/src/http-client.ts');
const { formatAmount, parseAmount } = await import('../../../packages/ledger-client/src/money.ts');
// zod as the ledger client resolves it, so a refusal of its schemas is this zod's error.
const { z } = await import(
  pathToFileURL(createRequire(fileURLToPath(new URL('../../../packages/ledger-client/src/types.ts', import.meta.url))).resolve('zod')).href
);

const { isRecord } = await import('../../../packages/contracts/src/guards.ts');
const { LEDGER_POST_RECIPE, POST_RECIPE_NAMES, POST_RECIPE_UNKNOWN, POST_RECIPE_INPUT_INVALID, isPostRecipeName, postRecipeRequest } =
  record;
const { CALLER_FORBIDDEN, CALLER_UNBOUND, RECIPE_REQUIRED_CODE, assertKnownRecipePost, grantFor, judgeCallerPost } = gate;

// ── The door, up to `ledger.post` ──────────────────────────────────────────────────────────────────────────────────

/** `caller-binding.ts` `violationMessage`. */
function violationMessage(v) {
  if (v.code === CALLER_UNBOUND) return 'Ledger post requires a per-service key.';
  if (v.reason === 'module') return `Caller ${v.service} may not post module ${v.module}${v.recipe ? ` as ${v.recipe}` : ''}.`;
  return `Caller ${v.service} may not post recipe ${v.recipe ?? 'unknown'} (module ${v.module}).`;
}

/**
 * `handleS2sPostRecipe` then `postChecked` up to `ledger.post`, with no binding options (no keys configured): only a
 * proven caller is held to the allowlist. The four binding checks that read the book run inside `ledger.post`, after
 * this: on both doors alike. Of the door's recipes only svc-campaigns' locked rewards meet one (`campaign_lock`: an
 * unlock or forfeit is bound to its posted lock), and `tests/post_recipe_pg.rs` books them through the door.
 */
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
  // What `ledger.post` was handed, written as the recording writes it.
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

/** `s2s-http.ts` `httpError`, for the refusals the door raises before the ledger; any other stops the recording. */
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

const BANK_RECIPES = [
  'bankTransfer',
  'payReceivedHold',
  'payReceivedRelease',
  'payReceivedReturn',
  'earnDeposit',
  'earnWithdraw',
  'earnPoolFund',
  'earnInterest',
];
const BANK_RECIPES_2 = [
  'loanCollateralLock',
  'loanCollateralRelease',
  'loanDraw',
  'loanRepay',
  'loanReserveFund',
  'loanLiquidate',
  'loanBadDebt',
  'businessApprovalHold',
  'businessApprovalRelease',
  'businessApprovalSettle',
  'businessPayroll',
  'deposit',
  'withdrawHold',
  'withdrawSettle',
  'withdrawReverse',
  'rewardPay',
  'sweepFeesToRewards',
];
// svc-ops' staff holds, recorded below.
const OPS_RECIPES = ['staffHoldPlace', 'staffHoldRelease', 'staffHoldConfirm'];
// svc-token's staking, buyback burn and emission, recorded below.
const TOKEN_RECIPES = ['stake', 'unstake', 'burn', 'mintEmission'];
// svc-campaigns' locked rewards and the launch path, recorded below.
const CAMPAIGNS_RECIPES = [
  'campaignRewardLock',
  'campaignRewardUnlock',
  'campaignRewardForfeit',
  'campaignBudgetFund',
  'rewardOwe',
  'rewardPayOut',
  'rewardReclaim',
];
// svc-p2p's escrow, recorded below.
const P2P_RECIPES = ['escrowLock', 'escrowRelease', 'escrowRefund'];
// svc-market's purchases, recorded below.
const MARKET_RECIPES = ['marketPurchase', 'marketPurchaseHold', 'marketPurchaseRefund', 'marketPurchaseRelease'];
// svc-trade's builder fees, own-funds sweep, copy fee share, house-maker quotes, futures insurance top-up, futures payout and close legs, recorded below.
const TRADE_RECIPES = [
  'builderFeeEarn',
  'builderFeeReceive',
  'ownFundsMove',
  'feeShareBudgetFund',
  'feeShareOwe',
  'orderHold',
  'orderHoldRelease',
  'marketMakerOrderHold',
  'marketMakerOrderHoldRelease',
  'marketMakerMakerFill',
  'futuresInsuranceTopup',
  'futuresRealizeProfit',
  'futuresRealizeLoss',
  'futuresMarginRelease',
];
// svc-trade's futures margin, recorded below in a file of its own.
const TRADE_RECIPES_2 = [
  'futuresMarginLock',
  'futuresMarginAdd',
  'futuresOrderMarginHold',
  'futuresOrderMarginRelease',
  'futuresOrderMarginApply',
  'futuresFundingPay',
];
// svc-trade's spot holds, recorded below in a file of its own.
const TRADE_RECIPES_3 = ['buybackOrderHold', 'buybackOrderHoldRelease'];
// svc-trade's spot fills, recorded below in a file of its own.
const TRADE_RECIPES_4 = ['tradeFill', 'tradeFillMakerRebate', 'buybackTakerFill'];
const TRADE_RECIPES_5 = ['feeCharge'];
// svc-pay's ramps, recorded below. Its deposit and withdrawals are svc-bank's recipes, held there by name.
const PAY_RECIPES = ['depositReverse'];
// svc-pay's chargebacks, in their own recording so no golden hunk outgrows review.
const PAY_CHARGEBACK_RECIPES = ['chargebackOpen', 'chargebackShortfall', 'chargebackWon', 'chargebackShortfallRecovered'];
// svc-pay's FX conversions, in their own recording so no golden hunk outgrows review.
const PAY_FX_RECIPES = ['fxConversionHold', 'fxConversionRelease', 'fxConversion', 'fxConversionReverse', 'fxConversionLateFill'];
// svc-pay's payment capture, outside-custody fees and refunds, in their own recording so no golden diff outgrows review.
const PAY_RECIPES_2 = ['paymentCapture', 'merchantFeeEarn', 'partnerFeeEarn', 'paymentRefund', 'paymentRefundReverse'];
// svc-pay's settlements, merchant proceeds payouts and returned withdrawals, in their own recording so no golden diff outgrows review.
const PAY_RECIPES_3 = [
  'merchantSettlement',
  'merchantProceedsPayoutHold',
  'merchantProceedsPayoutSettle',
  'merchantProceedsPayoutReverse',
  'withdrawReturned',
];
// A frozen body that names one of svc-bank's recipes (the deleted service did not post `deposit`) is held by svc-bank's
// recording instead: the frozen answer was the door before it took the recipe.
const SUPERSEDED = [];
// A frozen `feeCharge` body is held by the fee charge's own recording: the frozen answer was the door before it took the
// token mode, so a token body it refused for its mode alone is now refused for its fields.
const FEE_SUPERSEDED = [];

// ── The frozen recording, replayed ─────────────────────────────────────────────────────────────────────────────────

const FROZEN = `${CRATE}tests/fixtures/post-recipe.golden.jsonl`;
{
  const [head, ...lines] = readFileSync(FROZEN, 'utf8').trimEnd().split('\n');
  const { callers, answers } = JSON.parse(head);
  let replayed = 0;
  for (const line of lines) {
    const [text, said] = JSON.parse(line);
    const body = text === null ? undefined : JSON.parse(text);
    if (
      isRecord(body) &&
      [
        ...BANK_RECIPES,
        ...BANK_RECIPES_2,
        ...OPS_RECIPES,
        ...TOKEN_RECIPES,
        ...CAMPAIGNS_RECIPES,
        ...P2P_RECIPES,
        ...MARKET_RECIPES,
        ...TRADE_RECIPES,
        ...TRADE_RECIPES_2,
        ...TRADE_RECIPES_3,
        ...TRADE_RECIPES_4,
      ].includes(body.recipe)
    ) {
      SUPERSEDED.push(body);
      continue;
    }
    if (isRecord(body) && TRADE_RECIPES_5.includes(body.recipe)) {
      FEE_SUPERSEDED.push(body);
      continue;
    }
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
  console.log(
    `${replayed} frozen answers replayed, all the same; ${SUPERSEDED.length} bodies held by svc-bank's recording, ${FEE_SUPERSEDED.length} by the fee charge's`,
  );
}

// ── svc-bank's bodies ──────────────────────────────────────────────────────────────────────────────────────────────

const CALLERS = [
  { kind: 'bound', service: 'svc-bank' },
  { kind: 'bound', service: 'svc-academy' },
  { kind: 'bound', service: 'svc-pay' },
  { kind: 'legacy', claimed: 'svc-bank' },
  { kind: 'legacy', claimed: null },
  null,
];
const USER = '22222222-2222-4222-8222-222222222222';
const PAYEE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const SPACE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const user = (ownerId, assetId = 'USDC') => ({ ownerType: 'user', ownerId, assetId, kind: 'available' });
const space = (ownerId, assetId = 'USDC') => ({ ownerType: 'subaccount', ownerId, assetId, kind: 'available' });
const rail = (railId, assetId = 'USDC') => ({ ownerType: 'treasury', ownerId: `rail:${railId}`, assetId, kind: 'available' });
const TRANSFER = {
  transferId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  occurrence: 0,
  from: user(USER),
  to: user(PAYEE),
  amount: '12.5',
  kind: 'manual',
  keySpace: 'p2p',
};
const HOLD = { holdId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', userId: PAYEE, assetId: 'USDC', amount: '12.5' };
const OUTCOME = { ...HOLD, heldAmount: '12.5' };
const RETURN = { ...OUTCOME, payerUserId: USER };
const POOL = '99999999-9999-4999-8999-999999999999';
const POSITION = { positionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', poolId: POOL, userId: USER, assetId: 'USDT', amount: '100' };
const FUND = { poolId: POOL, fundingId: 'treasury-2026-11', assetId: 'USDT', amount: '50' };
const INTEREST = {
  poolId: POOL,
  date: '2026-11-22',
  assetId: 'USDT',
  payouts: [
    { userId: USER, amount: '0.013698630136986301' },
    { userId: PAYEE, amount: '0.5' },
  ],
};
const MAX = `${'9'.repeat(20)}.${'9'.repeat(18)}`;

const AMOUNTS = [
  '0',
  '0.0',
  '00',
  '01',
  '1.',
  '.5',
  '+1',
  '-1',
  '1e3',
  ' 1',
  '12.50',
  '0.000000000000000001',
  '1.0000000000000000001',
  '9'.repeat(20),
  `${'9'.repeat(20)}.${'9'.repeat(18)}`,
  `1${'0'.repeat(20)}`,
  '9'.repeat(64),
  '9'.repeat(65),
  '',
  12.5,
  null,
];
const IDS = [USER.toUpperCase(), USER.replaceAll('-', ''), `${USER}0`, 'x', '', 7, null];
const ACCOUNTS = [
  user(USER),
  user(PAYEE),
  space(SPACE),
  space(USER),
  rail('card-sandbox'),
  rail('crypto-native:base'),
  rail('A_b.c'),
  user(PAYEE, 'USDT'),
  user(PAYEE, 'U'.repeat(16)),
  user(PAYEE, 'U'.repeat(17)),
  user(PAYEE, ' USDC'),
  user(PAYEE, ''),
  user(PAYEE.toUpperCase()),
  user('fees:bank'),
  space('rail:x'),
  { ...rail('x'), ownerId: 'rail:' },
  { ...rail('x'), ownerId: 'rail:a b' },
  { ...rail('x'), ownerId: `rail:${'r'.repeat(123)}` },
  { ...rail('x'), ownerId: `rail:${'r'.repeat(124)}` },
  { ...rail('x'), ownerId: 'fees:bank' },
  { ...rail('x'), ownerId: PAYEE },
  { ...user(PAYEE), ownerType: 'house', ownerId: 'fees:bank' },
  { ...user(PAYEE), ownerType: 'module', ownerId: 'bank:x' },
  { ...user(PAYEE), kind: 'hold', purpose: 'x' },
  { ...user(PAYEE), purpose: '' },
  { ...user(PAYEE), extra: 1 },
  { ownerType: 'user', ownerId: PAYEE, assetId: 'USDC' },
  { ownerId: PAYEE, assetId: 'USDC', kind: 'available' },
  'user',
  null,
];
const FIELDS = {
  bankTransfer: {
    transferId: ['x', 'a:b', 'a b', '', ' x', 'x ', 't'.repeat(160), 't'.repeat(161), 7, null],
    occurrence: [1, 2_147_483_647, 2_147_483_648, -1, 1.5, '0', true, null],
    from: ACCOUNTS,
    to: ACCOUNTS,
    amount: AMOUNTS,
    kind: ['scheduled', 'auto', '', null],
    keySpace: ['own', 'sched', 'rail', 'recovery', 'legacy', '', null],
  },
  payReceivedHold: {
    holdId: ['x', 'a:b', 'a b', '', ' h', 'h'.repeat(119), 'h'.repeat(120), 7, null],
    userId: IDS,
    assetId: ['BTC', '', 'U'.repeat(16), 'U'.repeat(17), ' USDC', 'US DC', 'ü', 7, null],
    amount: AMOUNTS,
  },
};
FIELDS.payReceivedRelease = { ...FIELDS.payReceivedHold, heldAmount: [...AMOUNTS, '5'] };
FIELDS.payReceivedReturn = { ...FIELDS.payReceivedRelease, payerUserId: [PAYEE, ...IDS] };
const EARN_ASSETS = FIELDS.payReceivedHold.assetId;
FIELDS.earnDeposit = { positionId: IDS, poolId: IDS, userId: IDS, assetId: EARN_ASSETS, amount: AMOUNTS };
FIELDS.earnWithdraw = FIELDS.earnDeposit;
FIELDS.earnPoolFund = {
  poolId: IDS,
  fundingId: ['x', 'a:b', 'a b', '', ' f', 'ü', 'f'.repeat(128), 'f'.repeat(129), 7, null],
  assetId: EARN_ASSETS,
  amount: AMOUNTS,
  from: [{ ownerType: 'house', ownerId: 'fees:bank', assetId: 'USDT', kind: 'available' }],
};
const payout = (userId, amount) => ({ userId, amount });
FIELDS.earnInterest = {
  poolId: IDS,
  date: [
    '2026-02-31',
    '2026-02-29',
    '2028-02-29',
    '2000-02-29',
    '2100-02-29',
    '0000-02-29',
    '2026-04-31',
    '2026-04-30',
    '2026-12-31',
    '2026-13-01',
    '2026-00-10',
    '2026-01-00',
    '2026-01-32',
    '2026-1-01',
    '2026-01-01T00:00:00Z',
    ' 2026-01-01',
    '2026/01/01',
    '',
    20260101,
    null,
  ],
  assetId: EARN_ASSETS,
  payouts: [
    [],
    [payout(USER, '0')],
    [payout(USER, '1'), payout(PAYEE, '0')],
    [payout(USER, '1')],
    [payout(USER, '1'), payout(USER, '2')],
    [payout(USER, MAX)],
    [payout(USER, MAX), payout(PAYEE, '0.000000000000000001')],
    [payout(USER, MAX), payout(PAYEE, MAX)],
    [payout(USER, '1'), payout(PAYEE, '9'.repeat(21))],
    ...AMOUNTS.map((a) => [payout(USER, a)]),
    ...IDS.map((id) => [payout(id, '1')]),
    [{ userId: USER }],
    [{ amount: '1' }],
    [{ ...payout(USER, '1'), extra: 1 }],
    [null],
    'x',
    {},
    null,
  ],
};

const BODIES = [
  // Every key space as svc-bank books it, in the kind that goes with it.
  { recipe: 'bankTransfer', input: { ...TRANSFER, keySpace: 'own', to: space(SPACE) } },
  { recipe: 'bankTransfer', input: { ...TRANSFER, keySpace: 'own', from: space(SPACE), to: user(USER) } },
  { recipe: 'bankTransfer', input: { ...TRANSFER, occurrence: 4, kind: 'scheduled', keySpace: 'sched' } },
  { recipe: 'bankTransfer', input: { ...TRANSFER, keySpace: 'rail', to: rail('card-sandbox') } },
  { recipe: 'bankTransfer', input: { ...TRANSFER, occurrence: 1, keySpace: 'rail', from: rail('card-sandbox'), to: user(USER) } },
  {
    recipe: 'bankTransfer',
    input: {
      ...TRANSFER,
      transferId: `ffffffff-ffff-4fff-8fff-ffffffffffff:user:${USER}:USDC:available:`,
      occurrence: 2,
      keySpace: 'recovery',
    },
  },
  { recipe: 'bankTransfer', input: { ...TRANSFER, occurrence: 4, kind: 'scheduled', keySpace: 'p2p' } },
  { recipe: 'bankTransfer', input: { ...TRANSFER, kind: 'manual', keySpace: 'sched' } },
  // A longest key: the record's widest transfer id and occurrence.
  { recipe: 'bankTransfer', input: { ...TRANSFER, transferId: 't'.repeat(160), occurrence: 2_147_483_647, keySpace: 'recovery' } },
  { recipe: 'payReceivedHold', input: { ...HOLD, holdId: 'h'.repeat(119), assetId: 'U'.repeat(16) } },
  { recipe: 'payReceivedRelease', input: { ...OUTCOME, amount: '5' } },
  { recipe: 'payReceivedReturn', input: { ...RETURN, amount: '12.50', heldAmount: '12.5' } },
  { recipe: 'payReceivedReturn', input: { ...RETURN, payerUserId: PAYEE } },
  // Another service's recipe and body, and svc-bank's recipe with another's inputs.
  { recipe: 'academyPurchase', input: { ...TRANSFER } },
  { recipe: 'bankTransfer', input: HOLD },
  { recipe: 'payReceivedHold', input: TRANSFER },
  { recipe: 'payReceivedHold', input: OUTCOME },
  { recipe: 'payReceivedRelease', input: RETURN },
  // The earn recipes' own mix-ups: one's inputs under another's name.
  { recipe: 'earnPoolFund', input: POSITION },
  { recipe: 'earnInterest', input: FUND },
  { recipe: 'earnDeposit', input: FUND },
  { recipe: 'bankTransfer', input: POSITION },
  // svc-bank's own shapes: a funding id at its widest, a position in another asset.
  { recipe: 'earnPoolFund', input: { ...FUND, fundingId: `ops:${'x'.repeat(60)}` } },
  { recipe: 'earnDeposit', input: { ...POSITION, assetId: 'BTC', amount: '0.000000000000000001' } },
  { recipe: 'earnWithdraw', input: { ...POSITION, amount: MAX } },
];
for (const [recipe, base] of [
  ['bankTransfer', TRANSFER],
  ['payReceivedHold', HOLD],
  ['payReceivedRelease', OUTCOME],
  ['payReceivedReturn', RETURN],
  ['earnDeposit', POSITION],
  ['earnWithdraw', POSITION],
  ['earnPoolFund', FUND],
  ['earnInterest', INTEREST],
]) {
  BODIES.push({ recipe, input: base });
  for (const [field, values] of Object.entries(FIELDS[recipe])) {
    const without = { ...base };
    delete without[field];
    BODIES.push({ recipe, input: without });
    for (const v of values) BODIES.push({ recipe, input: { ...base, [field]: v } });
  }
  BODIES.push({ recipe, input: { ...base, extra: 1 } }, { recipe, input: base, idempotencyKey: 'mine' });
}

// svc-bank's loans (`loans/service.rs`, `loans/sweep.rs`), business (`business/service.rs`), ramps and card holds
// (`ramps/`, `cards/moves/`, `partner_account/cash_out/ledger.rs`) and cashback (`cards/moves/cashback.rs`), as it
// sends them.
const LOAN = '55555555-5555-4555-8555-555555555555';
// Shorter lists than the earlier recipes' (the schema engine is held field by field by the zod verdicts): each still
// reaches the record's bound, a value the recipe refuses, and one the book cannot hold.
const SEQUENCES = [1, 2_147_483_648, -1, '0'];
const ASSETS = ['BTC', 'U'.repeat(16), 'U'.repeat(17), ' USDC', ''];
const SOME_AMOUNTS = ['0', '12.50', '0.000000000000000001', MAX, `1${'0'.repeat(20)}`, '-1', 12.5];
const SOME_IDS = [USER.toUpperCase(), 'x', null];
const COLLATERAL = { loanId: LOAN, userId: USER, collateralAssetId: 'BTC', amount: '0.5', sequence: 0 };
const DRAW = { loanId: LOAN, userId: USER, debtAssetId: 'USDT', principal: '1000' };
const REPAY = { ...DRAW, principal: '100', interest: '1.25', sequence: 1 };
const RESERVE = { fundingId: 'treasury-2026-11', debtAssetId: 'USDT', amount: '50000' };
const mm = (assetId) => ({ ownerType: 'house', ownerId: 'market-maker', assetId, kind: 'available' });
const LIQUIDATE = {
  loanId: LOAN,
  userId: USER,
  tranche: 0,
  collateralAssetId: 'BTC',
  collateralSold: '0.1',
  debtAssetId: 'USDT',
  proceeds: '6000',
  principalRepaid: '5000',
  interestRepaid: '10',
  penalty: '300',
  surplusToBorrower: '690',
  buyer: { collateralTo: mm('BTC'), proceedsFrom: mm('USDT') },
  markPrice: '60000',
};
const BAD_DEBT = { loanId: LOAN, debtAssetId: 'USDT', shortfall: '12.5' };
const APPROVAL = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const APPROVE = { approvalId: APPROVAL, from: user(USER), amount: '250' };
const SETTLE = { ...APPROVE, to: space(SPACE) };
const PAYROLL = {
  payrollId: APPROVAL,
  from: user(USER),
  recipients: [
    { to: space(SPACE), amount: '100' },
    { to: user(PAYEE), amount: '50' },
  ],
};
const DEPOSIT = { userId: USER, assetId: 'USDC', amount: '25', rail: 'bank-crypto-ledger', railRef: '0xabc' };
const WITHDRAW = { userId: USER, assetId: 'USDC', amount: '25', rail: 'bank-crypto-ledger', withdrawalId: SPACE };
const REWARD = { rewardId: `bank.card.cashback:${SPACE}`, userId: USER, assetId: 'USDC', amount: '0.25', reason: 'bank.card.cashback' };
const SWEEP = { windowId: 'bank.card:2026-11', sourceModule: 'bank', assetId: 'USDC', amount: '10' };
const SPACE_ACCOUNTS = [
  space(SPACE),
  user(USER, 'USDT'),
  rail('card-sandbox'),
  { ...user(PAYEE), ownerType: 'house', ownerId: 'fees:bank' },
  { ...user(PAYEE), kind: 'hold', purpose: 'x' },
  null,
];
const RAILS = ['card-sim', 'crypto-native:base', 'r'.repeat(123), 'r'.repeat(124), 'a b', 'a:', ''];
FIELDS.loanCollateralLock = { loanId: SOME_IDS, userId: SOME_IDS, collateralAssetId: ASSETS, amount: SOME_AMOUNTS, sequence: SEQUENCES };
FIELDS.loanCollateralRelease = FIELDS.loanCollateralLock;
FIELDS.loanDraw = { loanId: SOME_IDS, userId: SOME_IDS, debtAssetId: ASSETS, principal: SOME_AMOUNTS };
FIELDS.loanRepay = { ...FIELDS.loanDraw, interest: SOME_AMOUNTS, sequence: SEQUENCES };
FIELDS.loanReserveFund = {
  fundingId: FIELDS.earnPoolFund.fundingId,
  debtAssetId: ASSETS,
  amount: SOME_AMOUNTS,
  from: [{ ownerType: 'house', ownerId: 'fees:bank', assetId: 'USDT', kind: 'available' }],
};
FIELDS.loanLiquidate = {
  loanId: ['x'],
  userId: ['x'],
  tranche: SEQUENCES,
  collateralAssetId: ['USDT', 'U'.repeat(17), ''],
  collateralSold: ['0', '1.0000000000000000001', MAX],
  debtAssetId: ['BTC', ''],
  proceeds: ['6001', '0', '-1', 6000],
  principalRepaid: ['5001', '6000', MAX],
  interestRepaid: ['9', MAX],
  penalty: ['301', MAX],
  surplusToBorrower: ['691', '0'],
  buyer: [
    { collateralTo: mm('USDT'), proceedsFrom: mm('USDT') },
    { collateralTo: mm('BTC'), proceedsFrom: mm('BTC') },
    { collateralTo: user(USER, 'BTC'), proceedsFrom: mm('USDT') },
    { collateralTo: mm('BTC'), proceedsFrom: { ...mm('USDT'), ownerId: 'fees:bank' } },
    { collateralTo: mm('BTC') },
    { collateralTo: mm('BTC'), proceedsFrom: mm('USDT'), extra: 1 },
    null,
  ],
  markPrice: ['0', 60000],
};
FIELDS.loanBadDebt = { loanId: SOME_IDS, debtAssetId: ASSETS, shortfall: SOME_AMOUNTS };
FIELDS.businessApprovalHold = { approvalId: SOME_IDS, from: SPACE_ACCOUNTS, amount: SOME_AMOUNTS };
FIELDS.businessApprovalRelease = FIELDS.businessApprovalHold;
FIELDS.businessApprovalSettle = { ...FIELDS.businessApprovalHold, to: [user(USER), ...SPACE_ACCOUNTS] };
const line = (to, amount) => ({ to, amount });
FIELDS.businessPayroll = {
  payrollId: [APPROVAL.toUpperCase(), ...SOME_IDS],
  from: SPACE_ACCOUNTS,
  recipients: [
    [],
    [line(user(USER), '1')],
    [line(space(SPACE), '1'), line(space(SPACE), '2')],
    [line(space(SPACE), '0')],
    [line(user(PAYEE, 'USDT'), '1')],
    [line(space(SPACE), MAX), line(user(PAYEE), MAX)],
    [line(space(SPACE), MAX)],
    [line(space(SPACE), '-1')],
    [line(user(PAYEE.toUpperCase()), '1')],
    [line(rail('card-sandbox'), '1')],
    [{ to: space(SPACE) }],
    [{ ...line(space(SPACE), '1'), extra: 1 }],
    [null],
    'x',
    null,
  ],
};
FIELDS.deposit = {
  userId: SOME_IDS,
  assetId: ASSETS,
  amount: SOME_AMOUNTS,
  rail: RAILS,
  railRef: ['tx 0xabc', `cash-out-return:${SPACE}`, 'r'.repeat(256), 'r'.repeat(257), '', 7, null],
  subAccountId: [SPACE],
  confirmed: [true, false],
};
FIELDS.withdrawHold = {
  userId: SOME_IDS,
  assetId: ASSETS,
  amount: SOME_AMOUNTS,
  rail: RAILS,
  withdrawalId: [`cash-out:${SPACE}`, 'w'.repeat(119), 'w'.repeat(120), 'a b', ''],
  fee: ['0', '0.0', '1', '0.000000000000000001', '12.50', MAX, '-1', '1e3', '', 7, null],
};
FIELDS.withdrawSettle = FIELDS.withdrawHold;
FIELDS.withdrawReverse = FIELDS.withdrawHold;
FIELDS.rewardPay = {
  rewardId: ['r', 'r'.repeat(160), 'r'.repeat(161), 'a b', '', 7, null],
  userId: SOME_IDS,
  assetId: ASSETS,
  amount: SOME_AMOUNTS,
  reason: ['staking.yield', 'Cash Back', '', 'r'.repeat(65), 7, null],
};
FIELDS.sweepFeesToRewards = {
  windowId: ['w', 'w'.repeat(128), 'w'.repeat(129), 'a b', '', 7, null],
  sourceModule: ['trade', 'Bank', '', 'm'.repeat(32), 'm'.repeat(33), 'fees:bank', 7, null],
  assetId: ASSETS,
  amount: SOME_AMOUNTS,
};

const BODIES_2 = [
  // svc-bank's own shapes for the rest: a repayment of only interest or only principal, a liquidation with no house share
  // or no surplus, a release from a named space, the widest payroll run, a card hold on its issuer's rail.
  { recipe: 'loanRepay', input: { ...REPAY, principal: '0' } },
  { recipe: 'loanRepay', input: { ...REPAY, interest: '0' } },
  { recipe: 'loanRepay', input: { ...REPAY, principal: '0', interest: '0' } },
  { recipe: 'loanRepay', input: { ...REPAY, principal: MAX, interest: '1' } },
  { recipe: 'loanLiquidate', input: { ...LIQUIDATE, interestRepaid: '0', penalty: '0', principalRepaid: '5310' } },
  { recipe: 'loanLiquidate', input: { ...LIQUIDATE, surplusToBorrower: '0', principalRepaid: '5690' } },
  { recipe: 'loanLiquidate', input: { ...LIQUIDATE, principalRepaid: '0', surplusToBorrower: '5690' } },
  { recipe: 'businessApprovalRelease', input: { ...APPROVE, from: space(SPACE) } },
  { recipe: 'businessApprovalSettle', input: { ...SETTLE, from: space(SPACE), to: user(USER) } },
  { recipe: 'businessApprovalSettle', input: { ...SETTLE, to: space(SPACE, 'USDT') } },
  { recipe: 'withdrawHold', input: { ...WITHDRAW, rail: 'card-sim' } },
  { recipe: 'deposit', input: { ...DEPOSIT, railRef: `cash-out-return:${SPACE}` } },
  { recipe: 'deposit', input: { ...DEPOSIT, rail: 'r'.repeat(60), railRef: 'r'.repeat(131) } },
  { recipe: 'deposit', input: { ...DEPOSIT, rail: 'r'.repeat(60), railRef: 'r'.repeat(132) } },
  // svc-identity's affiliate payout (`affiliates/payout-engine.ts`): one sweep from the fee's own module and one payout
  // per row, both keyed by the row (`affiliate:<feeEventId>:<beneficiary>:h<hop>`).
  ...['trade', 'pay', 'identity'].map((sourceModule) => ({
    recipe: 'sweepFeesToRewards',
    input: { windowId: `affiliate:fill-7:${PAYEE}:h1`, sourceModule, assetId: 'USDT', amount: '1.25' },
  })),
  {
    recipe: 'rewardPay',
    input: {
      rewardId: `affiliate:fill-7:${PAYEE}:h1`,
      userId: PAYEE,
      assetId: 'USDT',
      amount: '1.25',
      reason: 'identity.affiliate.commission',
    },
  },
  // One recipe's inputs under another's name.
  { recipe: 'loanDraw', input: COLLATERAL },
  { recipe: 'loanCollateralLock', input: DRAW },
  { recipe: 'withdrawHold', input: DEPOSIT },
  { recipe: 'deposit', input: WITHDRAW },
  { recipe: 'businessApprovalSettle', input: APPROVE },
  // The frozen bodies that name one of these recipes.
  ...SUPERSEDED,
];
/** Each recipe's own body, then each field missing and each of its values, then an extra field and a key of its own. */
function fuzz(bodies, recipe, base) {
  bodies.push({ recipe, input: base });
  for (const [field, values] of Object.entries(FIELDS[recipe])) {
    const without = { ...base };
    delete without[field];
    bodies.push({ recipe, input: without });
    for (const v of values) bodies.push({ recipe, input: { ...base, [field]: v } });
  }
  bodies.push({ recipe, input: { ...base, extra: 1 } }, { recipe, input: base, idempotencyKey: 'mine' });
}
for (const [recipe, base] of [
  ['loanCollateralLock', COLLATERAL],
  ['loanCollateralRelease', COLLATERAL],
  ['loanDraw', DRAW],
  ['loanRepay', REPAY],
  ['loanReserveFund', RESERVE],
  ['loanLiquidate', LIQUIDATE],
  ['loanBadDebt', BAD_DEBT],
  ['businessApprovalHold', APPROVE],
  ['businessApprovalRelease', APPROVE],
  ['businessApprovalSettle', SETTLE],
  ['businessPayroll', PAYROLL],
  ['deposit', DEPOSIT],
  ['withdrawHold', WITHDRAW],
  ['withdrawSettle', WITHDRAW],
  ['withdrawReverse', WITHDRAW],
  ['rewardPay', REWARD],
  ['sweepFeesToRewards', SWEEP],
]) {
  fuzz(BODIES_2, recipe, base);
}

// svc-ops' staff holds (`services/svc-ops/src/staff-holds/desk.ts`), as it sends them: a hold's own number, the
// customer, and each movement's stored number. Recorded for svc-ops first, then for a caller with no grant for them.
const OPS_CALLERS = [
  { kind: 'bound', service: 'svc-ops' },
  { kind: 'bound', service: 'svc-bank' },
  { kind: 'legacy', claimed: 'svc-ops' },
  { kind: 'legacy', claimed: null },
  null,
];
const STAFF_APPROVAL = 'abababab-abab-4bab-8bab-abababababab';
const STAFF_HOLD = { holdNo: '12', userId: USER, assetId: 'USDC', amount: '25' };
const STAFF_RELEASE = { ...STAFF_HOLD, releaseNo: '1', cause: { kind: 'approval', approvalId: STAFF_APPROVAL } };
const STAFF_CONFIRM = { ...STAFF_HOLD, heldRemaining: '25', attempt: '1', approvalId: STAFF_APPROVAL, confirmAccount: 'ops-review' };
const STAFF_SEQUENCES = ['1', '9'.repeat(19), '1'.repeat(20), '0', '01', '-1', ' 1', 7, null];
const STAFF_APPROVALS = [' x ', 'a b', '   ', '', 'a'.repeat(128), 'a'.repeat(129), 7, null];
FIELDS.staffHoldPlace = { holdNo: STAFF_SEQUENCES, userId: SOME_IDS, assetId: ASSETS, amount: SOME_AMOUNTS };
FIELDS.staffHoldRelease = {
  ...FIELDS.staffHoldPlace,
  releaseNo: STAFF_SEQUENCES,
  cause: [
    { kind: 'expiry', expiresAt: '2026-11-30T15:00:00Z' },
    { kind: 'expiry', expiresAt: '2026-11-30T15:00:00.123456Z' },
    { kind: 'expiry', expiresAt: '2026-11-30T15:00:00.1234567Z' },
    { kind: 'expiry', expiresAt: '2026-11-30T15:00:00+00:00' },
    { kind: 'expiry', expiresAt: '2026-11-30' },
    { kind: 'expiry', expiresAt: '２０２６-11-30T15:00:00Z' },
    { kind: 'expiry', expiresAt: '' },
    { kind: 'expiry', expiresAt: 'x'.repeat(65) },
    { kind: 'expiry' },
    ...STAFF_APPROVALS.map((approvalId) => ({ kind: 'approval', approvalId })),
    { kind: 'approval' },
    { kind: 'approval', approvalId: STAFF_APPROVAL, extra: 1 },
    { kind: 'founder', approvalId: STAFF_APPROVAL },
    null,
  ],
};
FIELDS.staffHoldConfirm = {
  ...FIELDS.staffHoldPlace,
  heldRemaining: ['24', '25.0', '0', MAX, '-1', 25],
  attempt: STAFF_SEQUENCES,
  approvalId: STAFF_APPROVALS,
  confirmAccount: ['a', 'a'.repeat(63), 'a'.repeat(64), 'a'.repeat(65), 'Ops', '1ops', 'ops_review', 'ops review', '', 7, null],
};
const OPS_BODIES = [
  // svc-ops' own shapes: a release in part, a confirm of the whole remainder at its widest, the expiry worker.
  { recipe: 'staffHoldRelease', input: { ...STAFF_RELEASE, amount: '0.000000000000000001', releaseNo: '4' } },
  { recipe: 'staffHoldConfirm', input: { ...STAFF_CONFIRM, amount: MAX, heldRemaining: MAX } },
  { recipe: 'staffHoldConfirm', input: { ...STAFF_CONFIRM, amount: '25.5', heldRemaining: '25.50' } },
  { recipe: 'staffHoldRelease', input: { ...STAFF_RELEASE, cause: { kind: 'expiry', expiresAt: '2026-11-30T15:00:00.000Z' } } },
  // One recipe's inputs under another's name.
  { recipe: 'staffHoldPlace', input: STAFF_RELEASE },
  { recipe: 'staffHoldRelease', input: STAFF_CONFIRM },
  { recipe: 'staffHoldConfirm', input: STAFF_HOLD },
  { recipe: 'payReceivedHold', input: STAFF_HOLD },
];
for (const [recipe, base] of [
  ['staffHoldPlace', STAFF_HOLD],
  ['staffHoldRelease', STAFF_RELEASE],
  ['staffHoldConfirm', STAFF_CONFIRM],
]) {
  fuzz(OPS_BODIES, recipe, base);
}

// svc-token's staking, buyback burn and emission (`services/svc-token/src/token-service.ts`), as it sends them: a stake
// row's own id, a buyback run's id, an epoch's number. Burn and mint name no account: the door holds them to the rewards
// engine. Recorded for svc-token first, then for a caller with no grant for them.
const TOKEN_CALLERS = [
  { kind: 'bound', service: 'svc-token' },
  { kind: 'bound', service: 'svc-ops' },
  { kind: 'legacy', claimed: 'svc-token' },
  { kind: 'legacy', claimed: null },
  null,
];
const STAKE = { stakeId: 'abababab-abab-4bab-8bab-abababababab', userId: USER, assetId: 'IFC', amount: '1000', tier: 'flex' };
const BURN = { runId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', assetId: 'IFC', amount: '12.5' };
const MINT = { epoch: 3, assetId: 'IFC', amount: '136000' };
const RUN_IDS = ['r1', 'r'.repeat(160), 'r'.repeat(161), 'r 1', ' r1', '', 7, null];
FIELDS.stake = {
  stakeId: SOME_IDS,
  userId: SOME_IDS,
  assetId: ASSETS,
  amount: SOME_AMOUNTS,
  tier: ['m3', 'm12', 'm6', 'FLEX', '', 7, null],
};
FIELDS.unstake = FIELDS.stake;
FIELDS.burn = { runId: RUN_IDS, assetId: ASSETS, amount: SOME_AMOUNTS };
FIELDS.mintEmission = {
  epoch: [0, 2_147_483_647, 2_147_483_648, -1, 1.5, '3', null],
  assetId: ASSETS,
  amount: SOME_AMOUNTS,
};
const TOKEN_BODIES = [
  // svc-token's own shapes: the widest key it can make, the smallest stake, the first epoch.
  { recipe: 'burn', input: { ...BURN, assetId: 'U'.repeat(16), runId: 'r'.repeat(160) } },
  { recipe: 'unstake', input: { ...STAKE, amount: '0.000000000000000001', tier: 'm3' } },
  { recipe: 'mintEmission', input: { ...MINT, epoch: 0, amount: MAX } },
  // An account the door does not take: burn and mint name none.
  { recipe: 'burn', input: { ...BURN, from: { ownerType: 'user', ownerId: USER, assetId: 'IFC', kind: 'available' } } },
  { recipe: 'mintEmission', input: { ...MINT, destination: { ownerType: 'user', ownerId: USER, assetId: 'IFC', kind: 'available' } } },
  // One recipe's inputs under another's name.
  { recipe: 'stake', input: BURN },
  { recipe: 'burn', input: MINT },
  { recipe: 'mintEmission', input: STAKE },
  { recipe: 'rewardPay', input: STAKE },
];
for (const [recipe, base] of [
  ['stake', STAKE],
  ['unstake', STAKE],
  ['burn', BURN],
  ['mintEmission', MINT],
]) {
  fuzz(TOKEN_BODIES, recipe, base);
}

// svc-campaigns' rewards (`services/svc-campaigns/src/payouts.ts`, `reward-payer.ts`, `risk.ts`), as it sends them: the
// stored reward key for a locked reward, the decision record's id (`ledgerRewardId`) for the launch path, our own-funds
// place and the chain transaction for a payment. Recorded for svc-campaigns first, then for a caller with no grant.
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
FIELDS.campaignRewardUnlock = FIELDS.campaignRewardLock;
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
  // svc-campaigns' own shapes: the longest reward key and reward id it can send, the smallest amount.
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
    recipe: 'rewardPay',
    input: { rewardId: 'r'.repeat(193), userId: USER, assetId: 'USDC', amount: '1', reason: 'campaigns.task.reward' },
  },
  {
    recipe: 'rewardPay',
    input: { rewardId: 'r'.repeat(194), userId: USER, assetId: 'USDC', amount: '1', reason: 'campaigns.task.reward' },
  },
  { recipe: 'rewardPay', input: { rewardId: REWARD_KEY, userId: USER, assetId: 'USDC', amount: '1', reason: 'campaigns.task.reward' } },
  {
    recipe: 'sweepFeesToRewards',
    input: { windowId: `campaigns:${'f'.repeat(40)}`, sourceModule: 'trade', assetId: 'USDC', amount: '10' },
  },
  // One recipe's inputs under another's name.
  { recipe: 'campaignRewardLock', input: OWE },
  { recipe: 'rewardOwe', input: LOCK },
  { recipe: 'rewardPayOut', input: RECLAIM },
  { recipe: 'rewardReclaim', input: BUDGET_FUND },
];
for (const [recipe, base] of [
  ['campaignRewardLock', LOCK],
  ['campaignRewardUnlock', LOCK],
  ['campaignRewardForfeit', LOCK],
  ['campaignBudgetFund', BUDGET_FUND],
  ['rewardOwe', OWE],
  ['rewardPayOut', PAY_OUT],
  ['rewardReclaim', RECLAIM],
]) {
  fuzz(CAMPAIGNS_BODIES, recipe, base);
}

// svc-p2p's escrow (`services/svc-p2p/src/p2p-service.ts` `ensureEscrowed`, `settleOnce`), as it sends them: the trade's
// stored id, seller and buyer, its stored fee bps on a release, its stored resolution reason on a refund. Recorded for
// svc-p2p first, then for a caller with no grant for them.
const P2P_CALLERS = [
  { kind: 'bound', service: 'svc-p2p' },
  { kind: 'bound', service: 'svc-ops' },
  { kind: 'legacy', claimed: 'svc-p2p' },
  { kind: 'legacy', claimed: null },
  null,
];
const TRADE = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const BUYER = '33333333-3333-4333-8333-333333333333';
const ESCROW = { tradeId: TRADE, sellerId: USER, buyerId: BUYER, assetId: 'USDT', amount: '100' };
const RELEASE = { ...ESCROW, feeBps: 30 };
const REFUND = { ...ESCROW, resolution: 'seller.cancelled' };
const ESCROW_IDS = [USER.toUpperCase(), USER.replaceAll('-', ''), 'trade-1', '', 7, null];
FIELDS.escrowLock = { tradeId: ESCROW_IDS, sellerId: ESCROW_IDS, buyerId: ESCROW_IDS, assetId: ASSETS, amount: SOME_AMOUNTS };
FIELDS.escrowRelease = { ...FIELDS.escrowLock, feeBps: [0, 1, 9_999, 10_000, -1, 1.5, '30', null] };
FIELDS.escrowRefund = {
  ...FIELDS.escrowLock,
  resolution: [
    'cancelled',
    'buyer.reason:changed_mind',
    'moderator:refunded',
    'timeout.payment_window_elapsed',
    'timeout.seller_did_not_confirm',
    'timeout',
    ' Timeout ',
    'TIMEOUT.x',
    'backstop',
    'auto',
    'Auto-Refund',
    'auto-refunded',
    'system:p2p-backstop',
    'SYSTEM:x',
    'timer:1',
    'automation:x',
    'autom',
    '\u017Fystem:x',
    'r'.repeat(256),
    'r'.repeat(257),
    '   ',
    '',
    7,
    null,
  ],
};
const P2P_BODIES = [
  // svc-p2p's own shapes: the smallest release whose fee rounds up, a fee that leaves the buyer nothing, the widest.
  { recipe: 'escrowRelease', input: { ...RELEASE, amount: '0.000000000000000001', feeBps: 1 } },
  { recipe: 'escrowRelease', input: { ...RELEASE, amount: '0.000000000000000001', feeBps: 9_999 } },
  { recipe: 'escrowRelease', input: { ...RELEASE, amount: '0.000000000000000002', feeBps: 9_999 } },
  { recipe: 'escrowRelease', input: { ...RELEASE, amount: MAX, feeBps: 9_999 } },
  { recipe: 'escrowRelease', input: { ...RELEASE, amount: '12.345678901234567891', feeBps: 0 } },
  { recipe: 'escrowLock', input: { ...ESCROW, amount: MAX, assetId: 'U'.repeat(16) } },
  // A dispute ruling: svc-p2p sends none, and the door takes none.
  { recipe: 'escrowRelease', input: { ...RELEASE, ruling: { disputeId: 'd1', rulingBy: USER } } },
  { recipe: 'escrowRefund', input: { ...REFUND, ruling: { disputeId: 'd1', rulingBy: USER } } },
  // One recipe's inputs under another's name.
  { recipe: 'escrowLock', input: RELEASE },
  { recipe: 'escrowRelease', input: REFUND },
  { recipe: 'escrowRefund', input: ESCROW },
  { recipe: 'staffHoldPlace', input: ESCROW },
];
for (const [recipe, base] of [
  ['escrowLock', ESCROW],
  ['escrowRelease', RELEASE],
  ['escrowRefund', REFUND],
]) {
  fuzz(P2P_BODIES, recipe, base);
}

// svc-market's purchases (`services/svc-market/src/commerce/commerce-service.ts` `purchase`, `held-purchase.ts`), as it
// sends them: the purchase row's id, listing, buyer, seller and asset, its snapshotted price and commission, refund number
// 1, and a release of the whole held price. Recorded for svc-market first, then for callers with no grant for them.
const MARKET_CALLERS = [
  { kind: 'bound', service: 'svc-market' },
  { kind: 'bound', service: 'svc-p2p' },
  { kind: 'legacy', claimed: 'svc-market' },
  { kind: 'legacy', claimed: null },
  null,
];
const PURCHASE = '12121212-1212-4212-8212-121212121212';
const LISTING = '34343434-3434-4434-8434-343434343434';
const MARKET = { purchaseId: PURCHASE, listingId: LISTING, buyerId: USER, assetId: 'USDC' };
const SALE = { ...MARKET, vendorUserId: PAYEE, price: '25', commissionBps: 500 };
const MARKET_HOLD = { ...MARKET, amount: '25' };
const MARKET_REFUND = { ...MARKET_HOLD, refundNo: 1 };
const MARKET_RELEASE = { ...MARKET_HOLD, heldAmount: '25', refundedAmount: '0', vendorUserId: PAYEE, commissionBps: 500 };
const MARKET_IDS = [USER.toUpperCase(), USER.replaceAll('-', ''), 'purchase-1', '', 7, null];
const BPS = [0, 1, 9_999, 10_000, -1, 1.5, '500', null];
FIELDS.marketPurchase = {
  purchaseId: MARKET_IDS,
  listingId: MARKET_IDS,
  buyerId: [...MARKET_IDS, PAYEE],
  assetId: ASSETS,
  vendorUserId: [...MARKET_IDS, USER],
  price: SOME_AMOUNTS,
  commissionBps: BPS,
};
FIELDS.marketPurchaseHold = { purchaseId: MARKET_IDS, listingId: MARKET_IDS, buyerId: MARKET_IDS, assetId: ASSETS, amount: SOME_AMOUNTS };
FIELDS.marketPurchaseRefund = { ...FIELDS.marketPurchaseHold, refundNo: [1, 2, 2_147_483_647, 2_147_483_648, 0, -1, 1.5, '1', null] };
FIELDS.marketPurchaseRelease = {
  ...FIELDS.marketPurchaseHold,
  heldAmount: SOME_AMOUNTS,
  refundedAmount: SOME_AMOUNTS,
  vendorUserId: [...MARKET_IDS, USER],
  commissionBps: BPS,
};
const MARKET_BODIES = [
  // svc-market's own shapes: the smallest sale and release whose commission rounds down to nothing, the widest, a
  // release after a part refund, a remainder left behind, and a release larger than the pot could have held.
  { recipe: 'marketPurchase', input: { ...SALE, price: '0.000000000000000001', commissionBps: 9_999 } },
  { recipe: 'marketPurchase', input: { ...SALE, price: '0.000000000000000002', commissionBps: 9_999 } },
  { recipe: 'marketPurchase', input: { ...SALE, price: MAX, commissionBps: 9_999 } },
  { recipe: 'marketPurchase', input: { ...SALE, price: '12.345678901234567891', commissionBps: 0 } },
  { recipe: 'marketPurchase', input: { ...SALE, price: '12.345678901234567891', commissionBps: 333 } },
  { recipe: 'marketPurchaseHold', input: { ...MARKET_HOLD, amount: MAX, assetId: 'U'.repeat(16) } },
  { recipe: 'marketPurchaseRefund', input: { ...MARKET_REFUND, amount: '0.000000000000000001', refundNo: 2_147_483_647 } },
  {
    recipe: 'marketPurchaseRelease',
    input: { ...MARKET_RELEASE, amount: '0.000000000000000001', heldAmount: '0.000000000000000001', commissionBps: 9_999 },
  },
  { recipe: 'marketPurchaseRelease', input: { ...MARKET_RELEASE, amount: '15', refundedAmount: '10' } },
  { recipe: 'marketPurchaseRelease', input: { ...MARKET_RELEASE, amount: '15', refundedAmount: '9.999999999999999999' } },
  { recipe: 'marketPurchaseRelease', input: { ...MARKET_RELEASE, amount: MAX, heldAmount: MAX, refundedAmount: MAX } },
  {
    recipe: 'marketPurchaseRelease',
    input: { ...MARKET_RELEASE, amount: MAX, heldAmount: MAX, refundedAmount: '0', commissionBps: 9_999 },
  },
  {
    recipe: 'marketPurchaseRelease',
    input: { ...MARKET_RELEASE, amount: '12.345678901234567891', heldAmount: '12.345678901234567891', commissionBps: 333 },
  },
  // One recipe's inputs under another's name.
  { recipe: 'marketPurchase', input: MARKET_RELEASE },
  { recipe: 'marketPurchaseHold', input: MARKET_REFUND },
  { recipe: 'marketPurchaseRefund', input: MARKET_HOLD },
  { recipe: 'marketPurchaseRelease', input: SALE },
  { recipe: 'escrowLock', input: MARKET_HOLD },
];
for (const [recipe, base] of [
  ['marketPurchase', SALE],
  ['marketPurchaseHold', MARKET_HOLD],
  ['marketPurchaseRefund', MARKET_REFUND],
  ['marketPurchaseRelease', MARKET_RELEASE],
]) {
  fuzz(MARKET_BODIES, recipe, base);
}

// svc-trade's builder fees (`services/svc-trade/src/builder-fee/builder-fee-poster.ts`, `builder-fee-collect.ts`) and
// own-funds sweep (`own-funds-sweep.ts`), as it sends them: a venue fill of one of our users' venue accounts
// (`<owner>/<subAccount>`), one claim the venue paid us, and a done withdrawal from our builder account to our wallet with
// the venue's fee and the network fee. Recorded for svc-trade first, then for callers with no grant for them.
const TRADE_CALLERS = [
  { kind: 'bound', service: 'svc-trade' },
  { kind: 'bound', service: 'svc-market' },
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
  // svc-trade's own shapes: the smallest fee and claim, the largest, a fill and a claim whose key is too long for the
  // book, a sweep that cost nothing, a sweep whose total leaving the source does not fit the book, and one that just does.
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
  // One recipe's inputs under another's name.
  { recipe: 'builderFeeEarn', input: CLAIM },
  { recipe: 'builderFeeReceive', input: EARN },
  { recipe: 'ownFundsMove', input: CLAIM },
  { recipe: 'rewardPayOut', input: MOVE },
];
// svc-trade's copy fee share on a venue copy (`services/svc-trade/src/copy/venue-fee-share.ts`): a claim's set-aside for
// the lead's shares, and one lead's share on one copied fill, at the owner's rate; and the protocol-fee share on a
// follower fill (`copy/fee-share.ts`), a sweep from `trade`'s fee pot and the lead's pay.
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
  // A set-aside of the whole claim, one unit past it, and the smallest.
  { recipe: 'feeShareBudgetFund', input: { ...SHARE_FUND, amount: '0.65' } },
  { recipe: 'feeShareBudgetFund', input: { ...SHARE_FUND, amount: '0.650000000000000001' } },
  { recipe: 'feeShareBudgetFund', input: { ...SHARE_FUND, amount: '0.000000000000000001', claimAmount: MAX } },
  { recipe: 'feeShareBudgetFund', input: { ...SHARE_FUND, venueId: 'v'.repeat(32), claimId: 'c'.repeat(128) } },
  // A share at the rate exactly, one unit past it, at a rate of nothing, and at the whole fee.
  { recipe: 'feeShareOwe', input: { ...OWE_SHARE, amount: '0.05' } },
  { recipe: 'feeShareOwe', input: { ...OWE_SHARE, amount: '0.050000000000000001' } },
  { recipe: 'feeShareOwe', input: { ...OWE_SHARE, rate: { bps: 0 }, amount: '0.000000000000000001' } },
  { recipe: 'feeShareOwe', input: { ...OWE_SHARE, rate: { bps: 10_000 }, amount: '0.25' } },
  // The rate rounds down: 1 bps of the smallest fee is nothing.
  { recipe: 'feeShareOwe', input: { ...OWE_SHARE, feeEarned: '0.000000000000000001', rate: { bps: 1 }, amount: '0.000000000000000001' } },
  // Shares on one fill up to the fee, and one unit past it.
  { recipe: 'feeShareOwe', input: { ...OWE_SHARE, sharedSoFarOnFill: '0.2' } },
  { recipe: 'feeShareOwe', input: { ...OWE_SHARE, sharedSoFarOnFill: '0.200000000000000001' } },
  // What would be shared does not fit the book.
  {
    recipe: 'feeShareOwe',
    input: { ...OWE_SHARE, feeEarned: MAX, rate: { bps: 10_000 }, amount: MAX, sharedSoFarOnFill: '0.000000000000000001' },
  },
  // The rate unset with an amount past the fee: unset is answered first.
  { recipe: 'feeShareOwe', input: { ...OWE_SHARE, rate: { bps: null }, amount: '1' } },
  // The longest key the book takes, and one past it.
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
  // One recipe's inputs under another's name.
  { recipe: 'feeShareBudgetFund', input: OWE_SHARE },
  { recipe: 'feeShareOwe', input: SHARE_FUND },
  { recipe: 'feeShareOwe', input: CLAIM },
  // The protocol-fee share as svc-trade sends it: a sweep from `trade`'s fee pot, then the lead's pay.
  { recipe: 'sweepFeesToRewards', input: { windowId: 'copy-fee:fill-1', sourceModule: 'trade', assetId: 'USDT', amount: '0.5' } },
  {
    recipe: 'rewardPay',
    input: { rewardId: `copy-leader-share:fill-1:${LEAD}`, userId: LEAD, assetId: 'USDT', amount: '0.5', reason: 'trade.copy.fee_share' },
  },
);
// svc-trade's house-maker quotes (`services/svc-trade/src/otc/settle.ts`, `mm/seed-market.ts`, `convert/settle.ts`), as
// it sends them: the customer's order hold and its release, the house maker's inventory hold and its release, and the
// fill where the house is the maker, all on ids `spot/ids.ts` derives (lowercase UUIDs).
const TAKER_ORDER = '0a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d';
const MM_ORDER = '1a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d';
const ORDER_HOLD = { orderId: TAKER_ORDER, userId: USER, assetId: 'USDT', amount: '100' };
const ORDER_RELEASE = { ...ORDER_HOLD, sequence: 0 };
const MM_HOLD = { orderId: MM_ORDER, assetId: 'BTC', amount: '0.001' };
const MM_RELEASE = { ...MM_HOLD, sequence: 0 };
const MM_FILL = {
  fillId: '2a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d',
  takerId: USER,
  makerOrderId: MM_ORDER,
  takerOrderId: TAKER_ORDER,
  baseAsset: 'BTC',
  quoteAsset: 'USDT',
  qty: '0.001',
  quoteAmount: '100',
  takerSide: 'buy',
  makerFeeBps: 0,
  takerFeeBps: 0,
};
const ORDER_IDS = [TAKER_ORDER.toUpperCase(), USER.replaceAll('-', ''), 'order-1', 'a:b', '', 7, null];
const FILL_BPS = [0, 1, 9_999, 10_000, -1, 1.5, '10', null];
FIELDS.orderHold = { orderId: ORDER_IDS, userId: ORDER_IDS, assetId: ASSETS, amount: SOME_AMOUNTS };
FIELDS.orderHoldRelease = { ...FIELDS.orderHold, sequence: SEQUENCES };
FIELDS.marketMakerOrderHold = { orderId: ORDER_IDS, assetId: ASSETS, amount: SOME_AMOUNTS };
FIELDS.marketMakerOrderHoldRelease = { ...FIELDS.marketMakerOrderHold, sequence: SEQUENCES };
FIELDS.marketMakerMakerFill = {
  fillId: ORDER_IDS,
  takerId: ORDER_IDS,
  makerOrderId: ORDER_IDS,
  takerOrderId: ORDER_IDS,
  baseAsset: ASSETS,
  quoteAsset: ASSETS,
  qty: SOME_AMOUNTS,
  quoteAmount: SOME_AMOUNTS,
  takerSide: ['sell', 'long', 'BUY', '', null],
  makerFeeBps: FILL_BPS,
  takerFeeBps: FILL_BPS,
  product: ['convert', 'otc', '', null],
};
TRADE_BODIES.push(
  // A release under a later sequence, and the largest.
  { recipe: 'marketMakerOrderHoldRelease', input: { ...MM_RELEASE, sequence: 7 } },
  { recipe: 'marketMakerOrderHoldRelease', input: { ...MM_RELEASE, sequence: 2_147_483_647 } },
  // Convert's release of the customer's hold, under a later sequence, the largest, and at the smallest amount.
  { recipe: 'orderHoldRelease', input: { ...ORDER_RELEASE, sequence: 7 } },
  { recipe: 'orderHoldRelease', input: { ...ORDER_RELEASE, sequence: 2_147_483_647 } },
  { recipe: 'orderHoldRelease', input: { ...ORDER_RELEASE, amount: '0.000000000000000001' } },
  // The holds at the largest and smallest amounts the book takes.
  { recipe: 'orderHold', input: { ...ORDER_HOLD, amount: MAX } },
  { recipe: 'marketMakerOrderHold', input: { ...MM_HOLD, amount: '0.000000000000000001' } },
  // A sell, a Convert quote, and fees on each side (rounded up; no leg at zero).
  { recipe: 'marketMakerMakerFill', input: { ...MM_FILL, takerSide: 'sell' } },
  { recipe: 'marketMakerMakerFill', input: { ...MM_FILL, product: 'convert' } },
  { recipe: 'marketMakerMakerFill', input: { ...MM_FILL, makerFeeBps: 10, takerFeeBps: 25 } },
  { recipe: 'marketMakerMakerFill', input: { ...MM_FILL, takerSide: 'sell', makerFeeBps: 1, takerFeeBps: 0 } },
  { recipe: 'marketMakerMakerFill', input: { ...MM_FILL, qty: '0.000000000000000003', makerFeeBps: 1, takerFeeBps: 1 } },
  // A fee that would leave a side nothing, on each side.
  { recipe: 'marketMakerMakerFill', input: { ...MM_FILL, qty: '0.000000000000000001', takerFeeBps: 9_999 } },
  { recipe: 'marketMakerMakerFill', input: { ...MM_FILL, quoteAmount: '0.000000000000000001', makerFeeBps: 9_999 } },
  // The largest fill the book takes, with fees.
  { recipe: 'marketMakerMakerFill', input: { ...MM_FILL, qty: MAX, quoteAmount: MAX, makerFeeBps: 9_999, takerFeeBps: 9_999 } },
  // One recipe's inputs under another's name.
  { recipe: 'orderHold', input: MM_HOLD },
  { recipe: 'orderHoldRelease', input: ORDER_HOLD },
  { recipe: 'orderHoldRelease', input: MM_RELEASE },
  { recipe: 'marketMakerOrderHold', input: ORDER_HOLD },
  { recipe: 'marketMakerOrderHoldRelease', input: MM_HOLD },
  { recipe: 'marketMakerMakerFill', input: MM_RELEASE },
);
// svc-trade's operator top-up of the futures insurance fund (`services/svc-trade/src/admin/insurance-topup.ts`), keyed by
// the operator's request id.
const TOPUP = { topupId: 'ops-topup-2026-12-01', assetId: 'USDT', amount: '250' };
FIELDS.futuresInsuranceTopup = {
  topupId: ['x', 't'.repeat(128), 't'.repeat(129), 'top up', ' t', 'a:b', '', 7, null],
  assetId: ASSETS,
  amount: SOME_AMOUNTS,
};
TRADE_BODIES.push(
  // The smallest and largest amounts the book takes, and the longest id.
  { recipe: 'futuresInsuranceTopup', input: { ...TOPUP, amount: '0.000000000000000001' } },
  { recipe: 'futuresInsuranceTopup', input: { ...TOPUP, amount: MAX, topupId: 't'.repeat(128) } },
  // One recipe's inputs under another's name.
  { recipe: 'futuresInsuranceTopup', input: ORDER_HOLD },
  { recipe: 'orderHold', input: TOPUP },
);
// svc-trade's futures payout (`services/svc-trade/src/futures/futures-payouts.ts`): a winner paid from the clearing pot,
// keyed by the close's, reduce fill's or ADL pair's profit id.
const PROFIT = {
  profitId: `fill:${TAKER_ORDER}:profit`,
  positionId: '3a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d',
  userId: USER,
  assetId: 'USDT',
  amount: '42.5',
};
FIELDS.futuresRealizeProfit = {
  profitId: ['x', 'p'.repeat(185), 'p'.repeat(186), 'a b:profit', ' p', '', 7, null],
  positionId: ['x', 'p'.repeat(128), 'p'.repeat(129), 'pos 1', '', 7, null],
  userId: ORDER_IDS,
  assetId: ASSETS,
  amount: SOME_AMOUNTS,
};
TRADE_BODIES.push(
  // The smallest and largest amounts the book takes, and the longest ids.
  { recipe: 'futuresRealizeProfit', input: { ...PROFIT, amount: '0.000000000000000001' } },
  { recipe: 'futuresRealizeProfit', input: { ...PROFIT, amount: MAX, profitId: 'p'.repeat(185), positionId: 'p'.repeat(128) } },
  // One recipe's inputs under another's name.
  { recipe: 'futuresRealizeProfit', input: ORDER_HOLD },
  { recipe: 'orderHold', input: PROFIT },
);
// svc-trade's futures close legs (`matched-orders.ts`, `adl-pairing.ts`, `position-service.ts`): a loss from the
// position's margin and the insurance fund into the clearing pot, and the margin pot's release with a closing fee.
const LOSS = {
  lossId: `fill:BTC-PERP:7:${PROFIT.positionId}:loss`,
  positionId: PROFIT.positionId,
  userId: USER,
  assetId: 'USDT',
  fromMargin: '10',
  fromInsurance: '2.5',
};
FIELDS.futuresRealizeLoss = {
  lossId: ['x', 'l'.repeat(187), 'l'.repeat(188), 'a b:loss', '', 7, null],
  positionId: ['x', 'p'.repeat(128), 'p'.repeat(129), 'pos 1', '', 7, null],
  userId: ORDER_IDS,
  assetId: ASSETS,
  fromMargin: SOME_AMOUNTS,
  fromInsurance: SOME_AMOUNTS,
};
const MARGIN_RELEASE = {
  releaseId: `fill:BTC-PERP:7:${PROFIT.positionId}:release`,
  positionId: PROFIT.positionId,
  userId: USER,
  assetId: 'USDT',
  amount: '30',
  fee: '0.25',
};
FIELDS.futuresMarginRelease = {
  releaseId: ['2', 'r'.repeat(112), 'r'.repeat(113), 'a b', '', 7, null],
  positionId: ['x', 'p'.repeat(64), 'p'.repeat(65), 'pos 1', '', 7, null],
  userId: ORDER_IDS,
  assetId: ASSETS,
  amount: SOME_AMOUNTS,
  fee: SOME_AMOUNTS,
};
TRADE_BODIES.push(
  // Each leg alone, both zero, and the largest amounts the book takes with the longest ids.
  { recipe: 'futuresRealizeLoss', input: { ...LOSS, fromInsurance: '0' } },
  { recipe: 'futuresRealizeLoss', input: { ...LOSS, fromMargin: '0' } },
  { recipe: 'futuresRealizeLoss', input: { ...LOSS, fromMargin: '0', fromInsurance: '0' } },
  {
    recipe: 'futuresRealizeLoss',
    input: { ...LOSS, fromMargin: MAX, fromInsurance: '0', lossId: 'l'.repeat(187), positionId: 'p'.repeat(128) },
  },
  { recipe: 'futuresRealizeLoss', input: { ...LOSS, fromMargin: MAX, fromInsurance: MAX } },
  // A release with no fee, a fee alone, neither, and a sum the book cannot hold.
  { recipe: 'futuresMarginRelease', input: { ...MARGIN_RELEASE, fee: undefined, releaseId: '2' } },
  { recipe: 'futuresMarginRelease', input: { ...MARGIN_RELEASE, fee: '0' } },
  { recipe: 'futuresMarginRelease', input: { ...MARGIN_RELEASE, amount: '0' } },
  { recipe: 'futuresMarginRelease', input: { ...MARGIN_RELEASE, amount: '0', fee: '0' } },
  { recipe: 'futuresMarginRelease', input: { ...MARGIN_RELEASE, amount: MAX, fee: '0.000000000000000001' } },
  { recipe: 'futuresMarginRelease', input: { ...MARGIN_RELEASE, amount: MAX, releaseId: 'r'.repeat(112), positionId: 'p'.repeat(64) } },
  // One recipe's inputs under another's name.
  { recipe: 'futuresRealizeLoss', input: MARGIN_RELEASE },
  { recipe: 'futuresMarginRelease', input: LOSS },
  { recipe: 'futuresRealizeProfit', input: LOSS },
);
for (const [recipe, base] of [
  ['futuresInsuranceTopup', TOPUP],

  ['futuresRealizeProfit', PROFIT],
  ['futuresRealizeLoss', LOSS],
  ['futuresMarginRelease', MARGIN_RELEASE],
  ['orderHold', ORDER_HOLD],
  ['orderHoldRelease', ORDER_RELEASE],
  ['marketMakerOrderHold', MM_HOLD],
  ['marketMakerOrderHoldRelease', MM_RELEASE],
  ['marketMakerMakerFill', MM_FILL],
  ['builderFeeEarn', EARN],
  ['builderFeeReceive', CLAIM],
  ['ownFundsMove', MOVE],
  ['feeShareBudgetFund', SHARE_FUND],
  ['feeShareOwe', OWE_SHARE],
]) {
  fuzz(TRADE_BODIES, recipe, base);
}
// svc-trade's futures margin (`position-service.ts`, `matched-orders.ts`): a position's lock and top-ups, and an order's
// hold, fill and release, on the uuids svc-trade derives.
const FUT_ORDER = '4a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d';
const MARGIN_LOCK = { positionId: PROFIT.positionId, userId: USER, assetId: 'USDT', amount: '40' };
const MARGIN_ADD = { ...MARGIN_LOCK, amount: '5', sequence: 2 };
const FUT_HOLD = { orderId: FUT_ORDER, userId: USER, assetId: 'USDT', amount: '41' };
const FUT_RELEASE = { ...FUT_HOLD, amount: '0.75', sequence: 0 };
const FUT_APPLY = {
  orderId: FUT_ORDER,
  userId: USER,
  assetId: 'USDT',
  positionId: PROFIT.positionId,
  fillId: `${FUT_ORDER}:7:${PROFIT.positionId}`,
  amount: '40',
  fee: '0.25',
};
const POSITION_IDS = ['x', 'p'.repeat(128), 'p'.repeat(129), 'pos 1', '', 7, null];
FIELDS.futuresMarginLock = { positionId: POSITION_IDS, userId: ORDER_IDS, assetId: ASSETS, amount: SOME_AMOUNTS };
FIELDS.futuresMarginAdd = { ...FIELDS.futuresMarginLock, sequence: SEQUENCES };
FIELDS.futuresOrderMarginHold = { orderId: ORDER_IDS, userId: ORDER_IDS, assetId: ASSETS, amount: SOME_AMOUNTS };
FIELDS.futuresOrderMarginRelease = { ...FIELDS.futuresOrderMarginHold, sequence: SEQUENCES };
FIELDS.futuresOrderMarginApply = {
  orderId: ORDER_IDS,
  userId: ORDER_IDS,
  assetId: ASSETS,
  positionId: POSITION_IDS,
  fillId: ['x', 'f'.repeat(187), 'f'.repeat(188), 'a b', '', 7, null],
  amount: SOME_AMOUNTS,
  fee: SOME_AMOUNTS,
};
const TRADE_BODIES_2 = [];
TRADE_BODIES_2.push(
  // A top-up's first and zero sequence, the longest ids, and the largest amounts the book takes.
  { recipe: 'futuresMarginAdd', input: { ...MARGIN_ADD, sequence: 1 } },
  { recipe: 'futuresMarginAdd', input: { ...MARGIN_ADD, sequence: 0 } },
  { recipe: 'futuresMarginAdd', input: { ...MARGIN_ADD, amount: '0', sequence: 0 } },
  { recipe: 'futuresMarginLock', input: { ...MARGIN_LOCK, amount: MAX, positionId: 'p'.repeat(128) } },
  { recipe: 'futuresOrderMarginRelease', input: { ...FUT_RELEASE, sequence: 3 } },
  // A fill with no fee, a zero fee, a fee past the book's sum, and the longest fill id.
  { recipe: 'futuresOrderMarginApply', input: { ...FUT_APPLY, fee: undefined } },
  { recipe: 'futuresOrderMarginApply', input: { ...FUT_APPLY, fee: '0' } },
  { recipe: 'futuresOrderMarginApply', input: { ...FUT_APPLY, amount: '0' } },
  { recipe: 'futuresOrderMarginApply', input: { ...FUT_APPLY, amount: MAX, fee: '0.000000000000000001' } },
  { recipe: 'futuresOrderMarginApply', input: { ...FUT_APPLY, fillId: 'f'.repeat(187), positionId: 'p'.repeat(128) } },
  // One recipe's inputs under another's name.
  { recipe: 'futuresMarginLock', input: MARGIN_ADD },
  { recipe: 'futuresMarginAdd', input: MARGIN_LOCK },
  { recipe: 'futuresOrderMarginHold', input: FUT_RELEASE },
  { recipe: 'futuresOrderMarginRelease', input: FUT_HOLD },
  { recipe: 'futuresOrderMarginApply', input: FUT_HOLD },
);
// svc-trade's funding (`funding-settlement.ts`): one period's payment from a payer position's pot to the payee's
// available, keyed on `<periodId>:<payerPositionId>:<payeePositionId>`.
const PAYEE_POSITION = '5b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e';
const FUNDING = {
  fundingId: `BTC-PERP:2026-09-03T00:00:00.000Z:${PROFIT.positionId}:${PAYEE_POSITION}`,
  payerUserId: USER,
  payerPositionId: PROFIT.positionId,
  payeeUserId: PAYEE,
  payeePositionId: PAYEE_POSITION,
  assetId: 'USDT',
  amount: '2.5',
};
FIELDS.futuresFundingPay = {
  fundingId: ['x', 'f'.repeat(184), 'f'.repeat(185), 'a b', '', 7, null],
  payerUserId: ORDER_IDS,
  payerPositionId: POSITION_IDS,
  payeeUserId: ORDER_IDS,
  payeePositionId: POSITION_IDS,
  assetId: ASSETS,
  amount: SOME_AMOUNTS,
};
TRADE_BODIES_2.push(
  // A payment to oneself, the longest funding id, and another recipe's inputs under its name and its own under another's.
  { recipe: 'futuresFundingPay', input: { ...FUNDING, payeeUserId: USER } },
  { recipe: 'futuresFundingPay', input: { ...FUNDING, fundingId: 'f'.repeat(184), payerPositionId: 'p'.repeat(128) } },
  { recipe: 'futuresFundingPay', input: MARGIN_LOCK },
  { recipe: 'futuresMarginLock', input: FUNDING },
);
for (const [recipe, base] of [
  ['futuresFundingPay', FUNDING],
  ['futuresMarginLock', MARGIN_LOCK],
  ['futuresMarginAdd', MARGIN_ADD],
  ['futuresOrderMarginHold', FUT_HOLD],
  ['futuresOrderMarginRelease', FUT_RELEASE],
  ['futuresOrderMarginApply', FUT_APPLY],
]) {
  fuzz(TRADE_BODIES_2, recipe, base);
}

// svc-trade's spot holds (`spot/trade-service/`): the token buyback's IOC order holds the rewards engine's quote in its
// own hold and returns what did not fill, keyed on the order id; and the session and API key ids a call names, which the
// door writes into the post's meta as svc-trade stamped a post it built (`auth-attribution.ts`).
const BUYBACK_HOLD = { orderId: TAKER_ORDER, quoteAsset: 'USDT', amount: '100' };
const BUYBACK_RELEASE = { ...BUYBACK_HOLD, amount: '12.5', sequence: 0 };
FIELDS.buybackOrderHold = { orderId: ORDER_IDS, quoteAsset: ASSETS, amount: SOME_AMOUNTS };
FIELDS.buybackOrderHoldRelease = { ...FIELDS.buybackOrderHold, sequence: SEQUENCES };
const SESSION = '6c6d6e6f-7071-4273-8475-767778797a7b';
const ATTRIBUTIONS = [
  { sessionId: SESSION, apiKeyId: null },
  { sessionId: null, apiKeyId: 'house-buyback' },
  { sessionId: SESSION, apiKeyId: 'k'.repeat(256) },
  { sessionId: null, apiKeyId: null },
  { sessionId: SESSION },
  { apiKeyId: 'house-mm' },
  { sessionId: SESSION, apiKeyId: null, extra: 1 },
  { sessionId: '', apiKeyId: 'house-mm' },
  { sessionId: null, apiKeyId: 'k'.repeat(257) },
  { sessionId: ' x', apiKeyId: null },
  { sessionId: 7, apiKeyId: null },
  {},
  null,
  'house-mm',
];
const TRADE_BODIES_3 = [
  // A later release, the largest sequence, and the smallest and largest amounts the book takes.
  { recipe: 'buybackOrderHoldRelease', input: { ...BUYBACK_RELEASE, sequence: 7 } },
  { recipe: 'buybackOrderHoldRelease', input: { ...BUYBACK_RELEASE, sequence: 2_147_483_647 } },
  { recipe: 'buybackOrderHold', input: { ...BUYBACK_HOLD, amount: MAX } },
  { recipe: 'buybackOrderHold', input: { ...BUYBACK_HOLD, amount: '0.000000000000000001' } },
  // One recipe's inputs under another's name.
  { recipe: 'buybackOrderHold', input: ORDER_HOLD },
  { recipe: 'orderHold', input: BUYBACK_HOLD },
  { recipe: 'buybackOrderHoldRelease', input: BUYBACK_HOLD },
];
for (const [recipe, base] of [
  ['buybackOrderHold', BUYBACK_HOLD],
  ['buybackOrderHoldRelease', BUYBACK_RELEASE],
]) {
  fuzz(TRADE_BODIES_3, recipe, base);
}
// Every attribution on the spot holds, and the first three on a recipe from each other recording.
for (const attribution of ATTRIBUTIONS) {
  for (const [recipe, input] of [
    ['orderHold', ORDER_HOLD],
    ['orderHoldRelease', ORDER_RELEASE],
    ['buybackOrderHold', BUYBACK_HOLD],
    ['buybackOrderHoldRelease', BUYBACK_RELEASE],
  ]) {
    TRADE_BODIES_3.push({ recipe, input, attribution });
  }
}
for (const attribution of ATTRIBUTIONS.slice(0, 3)) {
  TRADE_BODIES_3.push(
    { recipe: 'marketMakerMakerFill', input: MM_FILL, attribution },
    { recipe: 'futuresMarginLock', input: MARGIN_LOCK, attribution },
    { recipe: 'escrowLock', input: ESCROW, attribution },
    { recipe: 'bankTransfer', input: TRANSFER, attribution },
  );
}
// An attribution on a body the recipe refuses, and an attribution named before the recipe.
TRADE_BODIES_3.push(
  { recipe: 'buybackOrderHold', input: { ...BUYBACK_HOLD, amount: '0' }, attribution: ATTRIBUTIONS[0] },
  { attribution: ATTRIBUTIONS[1], recipe: 'orderHold', input: ORDER_HOLD },
);

// svc-trade's spot fills (`spot/trade-service/fills.ts`): two customers' orders matched on the book, the maker's rebate
// from that fill's taker fee, and the token buyback's IOC order taking a customer's resting ask; and a fill's stamps, one
// for each side's order, which the door writes into the post's meta as svc-trade stamped a fill it built.
const MAKER = '33333333-3333-4333-8333-333333333333';
const MAKER_ORDER = '4a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d';
const TRADE_FILL = { ...MM_FILL, makerId: MAKER, makerOrderId: MAKER_ORDER, makerFeeBps: 10, takerFeeBps: 20 };
const REBATE = { ...TRADE_FILL, makerFeeBps: 0, makerRebateBps: 5 };
const BUYBACK_FILL = {
  fillId: MM_FILL.fillId,
  makerId: MAKER,
  makerOrderId: MAKER_ORDER,
  takerOrderId: TAKER_ORDER,
  baseAsset: 'IFC',
  quoteAsset: 'USDT',
  qty: '5',
  quoteAmount: '100',
  makerFeeBps: 10,
};
const { product: _product, ...FILL_FIELDS } = FIELDS.marketMakerMakerFill;
FIELDS.tradeFill = { ...FILL_FIELDS, makerId: ORDER_IDS };
FIELDS.tradeFillMakerRebate = { ...FIELDS.tradeFill, makerRebateBps: FILL_BPS };
FIELDS.buybackTakerFill = {
  fillId: ORDER_IDS,
  makerId: ORDER_IDS,
  makerOrderId: ORDER_IDS,
  takerOrderId: ORDER_IDS,
  baseAsset: ASSETS,
  quoteAsset: ASSETS,
  qty: SOME_AMOUNTS,
  quoteAmount: SOME_AMOUNTS,
  makerFeeBps: FILL_BPS,
};
const TRADE_BODIES_4 = [
  // The taker sells; no fees; a fee that leaves a side nothing; the smallest fill with a fee.
  { recipe: 'tradeFill', input: { ...TRADE_FILL, takerSide: 'sell' } },
  { recipe: 'tradeFill', input: { ...TRADE_FILL, makerFeeBps: 0, takerFeeBps: 0 } },
  { recipe: 'tradeFill', input: { ...TRADE_FILL, qty: '0.000000000000000001', takerFeeBps: 1 } },
  { recipe: 'tradeFill', input: { ...TRADE_FILL, qty: '0.000000000000000001', takerFeeBps: 0, makerFeeBps: 0 } },
  { recipe: 'tradeFill', input: { ...TRADE_FILL, qty: MAX, quoteAmount: MAX } },
  // A maker and taker who are the same person on two orders.
  { recipe: 'tradeFill', input: { ...TRADE_FILL, makerId: USER } },
  // The rebate: the taker sells, a rate at the taker fee, above it, a maker fee, a rate that rounds to nothing.
  { recipe: 'tradeFillMakerRebate', input: { ...REBATE, takerSide: 'sell' } },
  { recipe: 'tradeFillMakerRebate', input: { ...REBATE, makerRebateBps: 20 } },
  { recipe: 'tradeFillMakerRebate', input: { ...REBATE, makerRebateBps: 21 } },
  { recipe: 'tradeFillMakerRebate', input: { ...REBATE, makerFeeBps: 1 } },
  { recipe: 'tradeFillMakerRebate', input: { ...REBATE, qty: '0.000000000000000001' } },
  { recipe: 'tradeFillMakerRebate', input: { ...REBATE, qty: '0', makerRebateBps: 0 } },
  { recipe: 'tradeFillMakerRebate', input: { ...REBATE, takerFeeBps: 0 } },
  // The buyback: no fee, one asset on both sides, a fee that leaves the maker nothing.
  { recipe: 'buybackTakerFill', input: { ...BUYBACK_FILL, makerFeeBps: 0 } },
  { recipe: 'buybackTakerFill', input: { ...BUYBACK_FILL, baseAsset: 'USDT' } },
  { recipe: 'buybackTakerFill', input: { ...BUYBACK_FILL, quoteAmount: '0.000000000000000001', makerFeeBps: 1 } },
  // One recipe's inputs under another's name.
  { recipe: 'tradeFill', input: MM_FILL },
  { recipe: 'tradeFill', input: REBATE },
  { recipe: 'tradeFillMakerRebate', input: TRADE_FILL },
  { recipe: 'buybackTakerFill', input: TRADE_FILL },
  { recipe: 'marketMakerMakerFill', input: TRADE_FILL },
];
for (const [recipe, base] of [
  ['tradeFill', TRADE_FILL],
  ['tradeFillMakerRebate', REBATE],
  ['buybackTakerFill', BUYBACK_FILL],
]) {
  fuzz(TRADE_BODIES_4, recipe, base);
}
const STAMPS = ATTRIBUTIONS.slice(0, 3);
const FILL_ATTRIBUTIONS = [
  ...STAMPS.flatMap((maker) => STAMPS.map((taker) => ({ maker, taker }))),
  ...ATTRIBUTIONS.slice(3).map((bad) => ({ maker: STAMPS[0], taker: bad })),
  ...ATTRIBUTIONS.slice(3).map((bad) => ({ maker: bad, taker: STAMPS[1] })),
  { maker: STAMPS[0] },
  { taker: STAMPS[0] },
  { maker: STAMPS[0], taker: STAMPS[1], extra: 1 },
  { maker: STAMPS[0], taker: STAMPS[1], sessionId: STAMPS[0].sessionId },
  { ...STAMPS[0], maker: STAMPS[0], taker: STAMPS[1] },
];
// Every fill stamp on each fill, a single stamp on each fill, and a fill stamp on a hold and on the house maker's fill.
for (const attribution of FILL_ATTRIBUTIONS) {
  for (const [recipe, input] of [
    ['tradeFill', TRADE_FILL],
    ['buybackTakerFill', BUYBACK_FILL],
    ['marketMakerMakerFill', MM_FILL],
  ]) {
    TRADE_BODIES_4.push({ recipe, input, attribution });
  }
}
for (const attribution of STAMPS) {
  TRADE_BODIES_4.push(
    { recipe: 'tradeFill', input: TRADE_FILL, attribution },
    { recipe: 'tradeFillMakerRebate', input: REBATE, attribution },
  );
}
TRADE_BODIES_4.push(
  { recipe: 'tradeFillMakerRebate', input: REBATE, attribution: FILL_ATTRIBUTIONS[1] },
  { recipe: 'orderHold', input: ORDER_HOLD, attribution: FILL_ATTRIBUTIONS[0] },
  { recipe: 'tradeFill', input: { ...TRADE_FILL, takerFeeBps: 10_000 }, attribution: FILL_ATTRIBUTIONS[0] },
);

// ── The fee charge in both modes (`TRADE_RECIPES_5`): svc-agents' usage charge in the asset, svc-trade's spot fee in the
// token at the payer's stake discount (`fee-ifc.ts`) ────────────────────────────────────────────────────────────────

const FEE_CALLERS = [
  { kind: 'bound', service: 'svc-trade' },
  { kind: 'bound', service: 'svc-agents' },
  { kind: 'bound', service: 'svc-market' },
  { kind: 'legacy', claimed: 'svc-trade' },
  { kind: 'legacy', claimed: null },
  null,
];
const TOKEN_FEE = {
  chargeId: `ifc:${TAKER_ORDER}:7:taker`,
  userId: USER,
  module: 'trade',
  reason: 'trade.fill.fee_ifc',
  mode: 'token',
  tokenAssetId: 'IFC',
  grossTokenAmount: '100',
  discountBps: 2000,
};
const ASSET_FEE = { chargeId: 'agent.usage:w1', userId: USER, module: 'agents', mode: 'asset', assetId: 'USDC', amount: '0.25' };
const CHARGE_IDS = ['a:b', 'x', '', 'a b', 'c'.repeat(128), 'c'.repeat(129), 7, null];
const FEE_MODULES = ['agents', 'Trade', 'a.b', '', 7, null];
const FEE_REASONS = ['fee.charged', 'Fee', 'r'.repeat(64), 'r'.repeat(65), '', 7, null];
FIELDS.feeCharge = {
  chargeId: CHARGE_IDS,
  userId: SOME_IDS,
  module: FEE_MODULES,
  reason: FEE_REASONS,
  mode: ['asset', 'TOKEN', '', null],
  tokenAssetId: ASSETS,
  grossTokenAmount: SOME_AMOUNTS,
  discountBps: FILL_BPS,
};
const FEE_BODIES = [
  // The discount rounds up, in the payer's favour; the smallest net; a net of nothing; the largest gross; no discount.
  { recipe: 'feeCharge', input: { ...TOKEN_FEE, grossTokenAmount: '100.000000000000000001' } },
  { recipe: 'feeCharge', input: { ...TOKEN_FEE, grossTokenAmount: '0.000000000000000003', discountBps: 3_333 } },
  { recipe: 'feeCharge', input: { ...TOKEN_FEE, grossTokenAmount: '0.000000000000000001', discountBps: 1 } },
  { recipe: 'feeCharge', input: { ...TOKEN_FEE, grossTokenAmount: MAX, discountBps: 9_999 } },
  // The column's limit is the net's: a gross past it whose net fits, the same with no discount, a gross past 128 bits at
  // half off, the largest gross whose net fits at the largest discount and one unit more, and a gross past 256 bits.
  { recipe: 'feeCharge', input: { ...TOKEN_FEE, grossTokenAmount: `1${'0'.repeat(20)}` } },
  { recipe: 'feeCharge', input: { ...TOKEN_FEE, grossTokenAmount: `1${'0'.repeat(20)}`, discountBps: 0 } },
  { recipe: 'feeCharge', input: { ...TOKEN_FEE, grossTokenAmount: `18${'0'.repeat(19)}`, discountBps: 5_000 } },
  { recipe: 'feeCharge', input: { ...TOKEN_FEE, grossTokenAmount: `${'9'.repeat(24)}.${'9'.repeat(18)}`, discountBps: 9_999 } },
  { recipe: 'feeCharge', input: { ...TOKEN_FEE, grossTokenAmount: `1${'0'.repeat(24)}`, discountBps: 9_999 } },
  { recipe: 'feeCharge', input: { ...TOKEN_FEE, grossTokenAmount: '9'.repeat(64), discountBps: 9_999 } },
  { recipe: 'feeCharge', input: { ...TOKEN_FEE, discountBps: 0 } },
  { recipe: 'feeCharge', input: (({ reason: _r, ...rest }) => rest)(TOKEN_FEE) },
  // One mode's fields under the other mode, and both at once.
  { recipe: 'feeCharge', input: { ...ASSET_FEE, mode: 'token' } },
  { recipe: 'feeCharge', input: { ...TOKEN_FEE, mode: 'asset' } },
  { recipe: 'feeCharge', input: { ...TOKEN_FEE, assetId: 'IFC', amount: '80' } },
  { recipe: 'feeCharge', input: ASSET_FEE },
  // The frozen bodies that name the fee charge.
  ...FEE_SUPERSEDED,
];
fuzz(FEE_BODIES, 'feeCharge', TOKEN_FEE);
// The order's stamp on the token charge, as svc-trade stamps it, and each malformed stamp.
for (const attribution of [...ATTRIBUTIONS, FILL_ATTRIBUTIONS[0]]) {
  FEE_BODIES.push({ recipe: 'feeCharge', input: TOKEN_FEE, attribution });
}

// svc-pay's ramps (`services/svc-pay/src/user-money-service.ts`, `rails/deposit-reorg.ts`), as it sends them: a custody
// deposit keyed by its chain output (`<network>:<tx>:<index>`) and its reversal by `<rail>:<railRef>`, and a withdrawal
// attempt (`<id>:<attempt>`) with the network fee it was quoted. Recorded for svc-pay first, then for callers with no grant.
const PAY_CALLERS = [
  { kind: 'bound', service: 'svc-pay' },
  { kind: 'bound', service: 'svc-bank' },
  { kind: 'legacy', claimed: 'svc-pay' },
  { kind: 'legacy', claimed: null },
  null,
];
const CHAIN_REF = `base-sepolia:0x${'ab'.repeat(32)}:0`;
const PAY_DEPOSIT = { userId: USER, assetId: 'USDC', amount: '25', rail: 'crypto-native', railRef: CHAIN_REF };
const PAY_REVERSE = { ...PAY_DEPOSIT, depositId: `crypto-native:${CHAIN_REF}` };
const PAY_WITHDRAW = { userId: USER, assetId: 'USDC', amount: '25', rail: 'crypto-native', withdrawalId: `${SPACE}:0`, fee: '0.5' };
FIELDS.depositReverse = {
  ...FIELDS.deposit,
  depositId: ['d', 'd'.repeat(184), 'd'.repeat(185), 'a b', ' d', '', 7, null],
};
const PAY_BODIES = [
  // svc-pay's own shapes: the smallest and widest reversal, one whose key only just fits, a withdrawal's fee at its
  // smallest and widest, a hold whose total no longer fits the book, and the settle and reverse of the fee-carrying hold.
  { recipe: 'depositReverse', input: { ...PAY_REVERSE, amount: '0.000000000000000001' } },
  { recipe: 'depositReverse', input: { ...PAY_REVERSE, amount: MAX, assetId: 'U'.repeat(16) } },
  { recipe: 'depositReverse', input: { ...PAY_REVERSE, depositId: 'd'.repeat(184) } },
  { recipe: 'deposit', input: PAY_DEPOSIT },
  ...['withdrawHold', 'withdrawSettle', 'withdrawReverse'].flatMap((recipe) => [
    { recipe, input: PAY_WITHDRAW },
    { recipe, input: { ...PAY_WITHDRAW, fee: '0.000000000000000001' } },
    { recipe, input: { ...PAY_WITHDRAW, amount: '0.000000000000000001', fee: '12.345678901234567891' } },
    { recipe, input: { ...PAY_WITHDRAW, fee: '0' } },
    { recipe, input: { ...PAY_WITHDRAW, amount: MAX, fee: '0.000000000000000001' } },
    { recipe, input: { ...PAY_WITHDRAW, amount: `${'9'.repeat(19)}`, fee: `${'9'.repeat(19)}` } },
    { recipe, input: { ...PAY_WITHDRAW, amount: '0', fee: '1' } },
  ]),
  // One recipe's inputs under another's name.
  { recipe: 'depositReverse', input: PAY_DEPOSIT },
  { recipe: 'deposit', input: PAY_REVERSE },
  { recipe: 'depositReverse', input: PAY_WITHDRAW },
];
fuzz(PAY_BODIES, 'depositReverse', PAY_REVERSE);

// svc-pay's chargebacks (`services/svc-pay/src/chargeback-ledger.ts`), as it sends them: a dispute split across the
// unsettled window and settled proceeds (or the owner's available, `settledPot: 'user'`), the fund's cover and its
// repayment.
const MERCHANT = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const PAY_CHARGEBACK = {
  disputeId: 'dsp_1',
  paymentId: 'pay-cb-1',
  merchantId: MERCHANT,
  merchantUserId: USER,
  assetId: 'USDT',
  rail: 'card-sandbox',
  fromClearing: '30',
  fromMerchantBalance: '5',
};
const PAY_SHORTFALL = {
  disputeId: 'dsp_1',
  paymentId: 'pay-cb-1',
  merchantId: MERCHANT,
  assetId: 'USDT',
  rail: 'card-sandbox',
  amount: '10',
};
const CHARGEBACK_IDS = {
  disputeId: ['d', 'd'.repeat(165), 'd'.repeat(166), 'd'.repeat(180), 'd'.repeat(181), 'a b', ' d', '', 7, null],
  paymentId: ['p', 'p'.repeat(128), 'p'.repeat(129), 'a b', '', 7, null],
  merchantId: ['m', 'm'.repeat(114), 'm'.repeat(115), 'a:b', 'a:', 'a b', '', 7, null],
  assetId: ASSETS,
  rail: RAILS,
};
FIELDS.chargebackOpen = {
  ...CHARGEBACK_IDS,
  merchantUserId: SOME_IDS,
  fromClearing: SOME_AMOUNTS,
  fromMerchantBalance: SOME_AMOUNTS,
  settledPot: ['proceeds', 'user', 'house', '', null],
};
FIELDS.chargebackWon = FIELDS.chargebackOpen;
FIELDS.chargebackShortfall = { ...CHARGEBACK_IDS, amount: SOME_AMOUNTS };
FIELDS.chargebackShortfallRecovered = FIELDS.chargebackShortfall;
const PAY_CHARGEBACK_BODIES = [];
for (const recipe of ['chargebackOpen', 'chargebackWon']) {
  PAY_CHARGEBACK_BODIES.push(
    // Each leg alone, both zero, the settled leg on the owner's available, and two legs whose total no longer fits.
    { recipe, input: { ...PAY_CHARGEBACK, fromMerchantBalance: '0' } },
    { recipe, input: { ...PAY_CHARGEBACK, fromClearing: '0' } },
    { recipe, input: { ...PAY_CHARGEBACK, fromClearing: '0', fromMerchantBalance: '0' } },
    { recipe, input: { ...PAY_CHARGEBACK, settledPot: 'user' } },
    { recipe, input: { ...PAY_CHARGEBACK, settledPot: 'user', fromMerchantBalance: '0' } },
    { recipe, input: { ...PAY_CHARGEBACK, fromClearing: MAX, fromMerchantBalance: '0.000000000000000001' } },
    { recipe, input: { ...PAY_CHARGEBACK, fromClearing: `${'9'.repeat(19)}`, fromMerchantBalance: `${'9'.repeat(19)}` } },
    // A shortfall's inputs under its name.
    { recipe, input: PAY_SHORTFALL },
  );
  fuzz(PAY_CHARGEBACK_BODIES, recipe, PAY_CHARGEBACK);
}
for (const recipe of ['chargebackShortfall', 'chargebackShortfallRecovered']) {
  PAY_CHARGEBACK_BODIES.push({ recipe, input: { ...PAY_SHORTFALL, amount: MAX } }, { recipe, input: PAY_CHARGEBACK });
  fuzz(PAY_CHARGEBACK_BODIES, recipe, PAY_SHORTFALL);
}

// svc-pay's FX conversions (`services/svc-pay/src/conversion/service.ts`): clearing holds, releases (with or without
// sequence), booked fills, under-minimum reversals onto house inventory, and late fills (merchant or inventory funded).
const CONVERSION_ID_SAMPLE = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const PAY_FX_HOLD = {
  conversionId: CONVERSION_ID_SAMPLE,
  merchantId: MERCHANT,
  fromAsset: 'USD',
  amount: '100',
};
const PAY_FX_FILL = {
  conversionId: CONVERSION_ID_SAMPLE,
  merchantId: MERCHANT,
  merchantUserId: USER,
  venueId: 'binance-spot',
  fromAsset: 'USD',
  toAsset: 'USDT',
  fromAmount: '100',
  toAmount: '99.5',
  feeAmount: '0.3',
  spreadAmount: '0.2',
};
const PAY_FX_LATE = {
  ...PAY_FX_FILL,
  auditId: 'audit-late-1',
  funding: 'merchant',
};
const FX_CONVERSION_IDS = ['c', 'c'.repeat(117), 'c'.repeat(118), 'a b', ' c', '', 7, null];
const FX_MERCHANT_IDS = ['m', 'm'.repeat(114), 'm'.repeat(115), 'a:b', 'a:', 'a b', '', 7, null];
const FX_VENUES = ['binance-spot', 'BINANCE', 'v'.repeat(122), 'v'.repeat(123), 'a:b', 'a:', 'a b', '', 7, null];
const FX_AUDIT_IDS = ['a', 'a'.repeat(180), 'a'.repeat(181), 'a b', ' a', '', 7, null];
FIELDS.fxConversionHold = {
  conversionId: FX_CONVERSION_IDS,
  merchantId: FX_MERCHANT_IDS,
  fromAsset: ASSETS,
  amount: SOME_AMOUNTS,
};
FIELDS.fxConversionRelease = {
  ...FIELDS.fxConversionHold,
  sequence: [0, 1, 2_147_483_647, 2_147_483_648, -1, 1.5, '0', null],
};
FIELDS.fxConversion = {
  conversionId: FX_CONVERSION_IDS,
  merchantId: FX_MERCHANT_IDS,
  merchantUserId: SOME_IDS,
  venueId: FX_VENUES,
  fromAsset: ASSETS,
  toAsset: ASSETS,
  fromAmount: SOME_AMOUNTS,
  toAmount: SOME_AMOUNTS,
  feeAmount: SOME_AMOUNTS,
  spreadAmount: SOME_AMOUNTS,
};
FIELDS.fxConversionReverse = FIELDS.fxConversion;
FIELDS.fxConversionLateFill = {
  ...FIELDS.fxConversion,
  auditId: FX_AUDIT_IDS,
  funding: ['merchant', 'inventory', 'house', '', null],
};
const PAY_FX_BODIES = [
  { recipe: 'fxConversionHold', input: { ...PAY_FX_HOLD, amount: MAX } },
  { recipe: 'fxConversionHold', input: { ...PAY_FX_HOLD, sequence: 0 } },
  { recipe: 'fxConversionRelease', input: { ...PAY_FX_HOLD, amount: MAX } },
  { recipe: 'fxConversionRelease', input: { ...PAY_FX_HOLD, sequence: 0 } },
  { recipe: 'fxConversionRelease', input: { ...PAY_FX_HOLD, sequence: 1 } },
];
fuzz(PAY_FX_BODIES, 'fxConversionHold', PAY_FX_HOLD);
fuzz(PAY_FX_BODIES, 'fxConversionRelease', PAY_FX_HOLD);
for (const recipe of ['fxConversion', 'fxConversionReverse']) {
  PAY_FX_BODIES.push(
    // Zero fee, zero spread, both zero, same assets, and grossTo overflow.
    { recipe, input: { ...PAY_FX_FILL, feeAmount: '0' } },
    { recipe, input: { ...PAY_FX_FILL, spreadAmount: '0' } },
    { recipe, input: { ...PAY_FX_FILL, feeAmount: '0', spreadAmount: '0' } },
    { recipe, input: { ...PAY_FX_FILL, toAsset: 'USD' } },
    { recipe, input: { ...PAY_FX_FILL, toAmount: MAX, feeAmount: '0.000000000000000001', spreadAmount: '0' } },
    { recipe, input: { ...PAY_FX_FILL, toAmount: `${'9'.repeat(19)}`, feeAmount: `${'9'.repeat(19)}`, spreadAmount: '1' } },
    { recipe, input: PAY_FX_HOLD },
  );
  fuzz(PAY_FX_BODIES, recipe, PAY_FX_FILL);
}
PAY_FX_BODIES.push(
  { recipe: 'fxConversionLateFill', input: { ...PAY_FX_LATE, funding: 'inventory' } },
  { recipe: 'fxConversionLateFill', input: { ...PAY_FX_LATE, feeAmount: '0' } },
  { recipe: 'fxConversionLateFill', input: { ...PAY_FX_LATE, spreadAmount: '0' } },
  { recipe: 'fxConversionLateFill', input: { ...PAY_FX_LATE, feeAmount: '0', spreadAmount: '0' } },
  { recipe: 'fxConversionLateFill', input: { ...PAY_FX_LATE, funding: 'inventory', feeAmount: '0', spreadAmount: '0' } },
  { recipe: 'fxConversionLateFill', input: { ...PAY_FX_LATE, toAsset: 'USD' } },
  { recipe: 'fxConversionLateFill', input: { ...PAY_FX_LATE, toAmount: MAX, feeAmount: '0', spreadAmount: '0.000000000000000001' } },
  { recipe: 'fxConversionLateFill', input: PAY_FX_FILL },
);
fuzz(PAY_FX_BODIES, 'fxConversionLateFill', PAY_FX_LATE);

// svc-pay's payment capture, outside-custody fees and refunds (`payment-service/lifecycle.ts`, `refunds.ts`).
const PAY_CAPTURE = {
  paymentId: 'pay-cap-1',
  merchantId: MERCHANT,
  assetId: 'USDT',
  amount: '100',
  rail: 'card-sandbox',
  railRef: 'cap_ref_1',
};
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
const PAY_REFUND = {
  refundId: 'pay-cap-1:1',
  paymentId: 'pay-cap-1',
  merchantId: MERCHANT,
  merchantUserId: USER,
  assetId: 'USDT',
  amount: '25',
  rail: 'card-sandbox',
  source: 'clearing',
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
FIELDS.paymentCapture = {
  paymentId: ['p', 'p'.repeat(128), 'p'.repeat(129), 'a b', '', 7, null],
  merchantId: FX_MERCHANT_IDS,
  assetId: ASSETS,
  amount: SOME_AMOUNTS,
  rail: RAILS,
  railRef: ['r', 'r'.repeat(256), 'r'.repeat(257), ' ', '', 7, null],
};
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
FIELDS.paymentRefund = {
  refundId: ['r', 'r'.repeat(180), 'r'.repeat(181), 'pay:1', 'a b', '', 7, null],
  paymentId: ['p', 'p'.repeat(128), 'p'.repeat(129), 'a b', '', 7, null],
  merchantId: FX_MERCHANT_IDS,
  merchantUserId: SOME_IDS,
  assetId: ASSETS,
  amount: SOME_AMOUNTS,
  rail: RAILS,
  source: ['clearing', 'settled', 'house', '', null],
  settledPot: ['proceeds', 'user', 'house', '', null],
};
FIELDS.paymentRefundReverse = FIELDS.paymentRefund;
const PAY_BODIES_2 = [
  { recipe: 'paymentCapture', input: { ...PAY_CAPTURE, amount: MAX } },
  { recipe: 'paymentCapture', input: { ...PAY_CAPTURE, amount: '0.000000000000000001' } },
  { recipe: 'paymentCapture', input: PAY_REFUND },
  // Outside-custody fees: canonical grossAmount formatting, rounding to zero, blank rate refusal, and 200-char key edge.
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
fuzz(PAY_BODIES_2, 'paymentCapture', PAY_CAPTURE);
fuzz(PAY_BODIES_2, 'merchantFeeEarn', PAY_MERCHANT_FEE);
fuzz(PAY_BODIES_2, 'partnerFeeEarn', PAY_PARTNER_FEE);
for (const recipe of ['paymentRefund', 'paymentRefundReverse']) {
  PAY_BODIES_2.push(
    { recipe, input: { ...PAY_REFUND, source: 'settled' } },
    { recipe, input: { ...PAY_REFUND, source: 'settled', settledPot: 'proceeds' } },
    { recipe, input: { ...PAY_REFUND, source: 'settled', settledPot: 'user' } },
    { recipe, input: { ...PAY_REFUND, source: 'clearing', settledPot: 'user' } },
    { recipe, input: { ...PAY_REFUND, amount: MAX } },
    // Key length boundary: `payment.refund.reverse:` (23) + 60 + `:` (1) + 116 = 200 vs 117 = 201.
    { recipe, input: { ...PAY_REFUND, paymentId: 'p'.repeat(60), refundId: 'r'.repeat(116) } },
    { recipe, input: { ...PAY_REFUND, paymentId: 'p'.repeat(60), refundId: 'r'.repeat(117) } },
    { recipe, input: PAY_CAPTURE },
  );
  fuzz(PAY_BODIES_2, recipe, PAY_REFUND);
}

// svc-pay's settlements (`payment-service/settlement.ts`), merchant proceeds payouts (`settlement-ledger.ts`,
// `payment-service/payouts.ts`), and returned withdrawals (`withdrawals/returns/service.ts`).
const PAY_SETTLEMENT = {
  merchantId: MERCHANT,
  window: '2026-12-02',
  assetId: 'USDT',
  gross: '100',
  fee: '2.5',
};
const PAY_PROCEEDS_PAYOUT = {
  merchantId: MERCHANT,
  assetId: 'USDT',
  amount: '97.5',
  rail: 'crypto-native',
  withdrawalId: `${SPACE}:0`,
};
const PAY_WITHDRAW_RETURNED = {
  userId: USER,
  assetId: 'USDT',
  amount: '40',
  rail: 'card-sandbox',
  withdrawalId: `${SPACE}:0`,
};
FIELDS.merchantSettlement = {
  merchantId: FX_MERCHANT_IDS,
  window: ['w', 'w'.repeat(128), 'w'.repeat(129), 'a b', '', 7, null],
  assetId: ASSETS,
  gross: SOME_AMOUNTS,
  fee: ['0', '2.5', '100', '100.000000000000000001', MAX, '-1', 2.5, null],
};
FIELDS.merchantProceedsPayoutHold = {
  merchantId: FX_MERCHANT_IDS,
  assetId: ASSETS,
  amount: SOME_AMOUNTS,
  rail: RAILS,
  withdrawalId: ['w', 'w'.repeat(119), 'w'.repeat(120), 'a b', '', 7, null],
};
FIELDS.merchantProceedsPayoutSettle = FIELDS.merchantProceedsPayoutHold;
FIELDS.merchantProceedsPayoutReverse = FIELDS.merchantProceedsPayoutHold;
FIELDS.withdrawReturned = {
  userId: SOME_IDS,
  assetId: ASSETS,
  amount: SOME_AMOUNTS,
  rail: RAILS,
  withdrawalId: ['w', 'w'.repeat(119), 'w'.repeat(120), 'a b', '', 7, null],
};
const PAY_BODIES_3 = [
  { recipe: 'merchantSettlement', input: { ...PAY_SETTLEMENT, fee: '0' } },
  { recipe: 'merchantSettlement', input: { ...PAY_SETTLEMENT, gross: MAX, fee: '0' } },
  { recipe: 'merchantSettlement', input: { ...PAY_SETTLEMENT, gross: MAX, fee: '0.000000000000000001' } },
  { recipe: 'merchantSettlement', input: { ...PAY_SETTLEMENT, gross: '10', fee: '10' } },
  { recipe: 'merchantSettlement', input: { ...PAY_SETTLEMENT, gross: '10', fee: '11' } },
  { recipe: 'merchantSettlement', input: { ...PAY_SETTLEMENT, merchantUserId: USER } },
  // Key length boundary: `settlement:` (11) + 100 + `:` (1) + 83 + `:` (1) + 4 (`USDT`) = 200 vs 84 = 201.
  { recipe: 'merchantSettlement', input: { ...PAY_SETTLEMENT, merchantId: 'm'.repeat(100), window: 'w'.repeat(83) } },
  { recipe: 'merchantSettlement', input: { ...PAY_SETTLEMENT, merchantId: 'm'.repeat(100), window: 'w'.repeat(84) } },
  { recipe: 'merchantSettlement', input: PAY_PROCEEDS_PAYOUT },
  { recipe: 'withdrawReturned', input: { ...PAY_WITHDRAW_RETURNED, amount: MAX } },
  { recipe: 'withdrawReturned', input: { ...PAY_WITHDRAW_RETURNED, amount: '0.000000000000000001' } },
  { recipe: 'withdrawReturned', input: { ...PAY_WITHDRAW_RETURNED, fee: '1' } },
  { recipe: 'withdrawReturned', input: { ...PAY_WITHDRAW_RETURNED, fee: '0' } },
  { recipe: 'withdrawReturned', input: PAY_PROCEEDS_PAYOUT },
];
fuzz(PAY_BODIES_3, 'merchantSettlement', PAY_SETTLEMENT);
for (const recipe of ['merchantProceedsPayoutHold', 'merchantProceedsPayoutSettle', 'merchantProceedsPayoutReverse']) {
  PAY_BODIES_3.push(
    { recipe, input: { ...PAY_PROCEEDS_PAYOUT, amount: MAX } },
    { recipe, input: { ...PAY_PROCEEDS_PAYOUT, amount: '0.000000000000000001' } },
    { recipe, input: PAY_SETTLEMENT },
  );
  fuzz(PAY_BODIES_3, recipe, PAY_PROCEEDS_PAYOUT);
}
fuzz(PAY_BODIES_3, 'withdrawReturned', PAY_WITHDRAW_RETURNED);

/** Each distinct body's answer for each caller; every recipe must book for the first caller at least once. */
function recording(recipes, bodies, callers = CALLERS) {
  const answers = [];
  const answerIndex = new Map();
  const cases = [];
  const seen = new Set();
  for (const body of bodies) {
    const text = JSON.stringify(body);
    if (seen.has(text)) continue;
    seen.add(text);
    const said = callers.map((caller) => {
      const a = answer(caller, JSON.parse(text));
      if (!answerIndex.has(a)) answerIndex.set(a, answers.push(a) - 1);
      return answerIndex.get(a);
    });
    cases.push([text, said]);
  }
  for (const recipe of recipes) {
    if (!POST_RECIPE_NAMES.includes(recipe)) throw new Error(`${NAME}: the door does not post ${recipe}`);
    const booked = cases.some(([text, said]) => JSON.parse(text).recipe === recipe && answers[said[0]].startsWith('{"post"'));
    if (!booked) throw new Error(`${NAME}: no body books ${recipe} for ${JSON.stringify(callers[0])}`);
  }
  const posts = answers.filter((a) => a.startsWith('{"post"')).length;
  // One line each: the recipes, the callers and the distinct answers, then one body a line (`[body, [answer per caller]]`).
  const text = `${[JSON.stringify({ recipes, callers, answers }), ...cases.map((c) => JSON.stringify(c))].join('\n')}\n`;
  return { cases: cases.length, posts, text };
}
const bank = recording(BANK_RECIPES, BODIES);
const bank2 = recording(BANK_RECIPES_2, BODIES_2);
const ops = recording(OPS_RECIPES, OPS_BODIES, OPS_CALLERS);
const token = recording(TOKEN_RECIPES, TOKEN_BODIES, TOKEN_CALLERS);
const campaigns = recording(CAMPAIGNS_RECIPES, CAMPAIGNS_BODIES, CAMPAIGNS_CALLERS);
const p2p = recording(P2P_RECIPES, P2P_BODIES, P2P_CALLERS);
const market = recording(MARKET_RECIPES, MARKET_BODIES, MARKET_CALLERS);
const trade = recording(TRADE_RECIPES, TRADE_BODIES, TRADE_CALLERS);
const trade2 = recording(TRADE_RECIPES_2, TRADE_BODIES_2, TRADE_CALLERS);
const trade3 = recording(TRADE_RECIPES_3, TRADE_BODIES_3, TRADE_CALLERS);
const trade4 = recording(TRADE_RECIPES_4, TRADE_BODIES_4, TRADE_CALLERS);
const trade5 = recording(TRADE_RECIPES_5, FEE_BODIES, FEE_CALLERS);
const pay = recording(PAY_RECIPES, PAY_BODIES, PAY_CALLERS);
const payChargebacks = recording(PAY_CHARGEBACK_RECIPES, PAY_CHARGEBACK_BODIES, PAY_CALLERS);
const payFx = recording(PAY_FX_RECIPES, PAY_FX_BODIES, PAY_CALLERS);
const pay2 = recording(PAY_RECIPES_2, PAY_BODIES_2, PAY_CALLERS);
const pay3 = recording(PAY_RECIPES_3, PAY_BODIES_3, PAY_CALLERS);

// ── The record's schemas, in the door's tree ───────────────────────────────────────────────────────────────────────

const SCHEMAS = `${CRATE}src/door/schemas.json`;
const tree = JSON.parse(readFileSync(SCHEMAS, 'utf8'));
const canon = (v) => JSON.stringify(v);
const byContent = new Map();
tree.nodes.forEach((n, i) => {
  if (!byContent.has(canon(n))) byContent.set(canon(n), i);
});
/** A part already in the tree with this content, or a new one at its end. */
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
      // A record is portable: no refine reaches here (`defineProcedure` refuses one).
      throw new Error(`check ${d.check}`);
  }
}

/** One schema as the door's flat parts (`record-door.mjs` `build`, for what a portable record holds). */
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

// Drop the parts no input reaches any more, keeping the order of the rest.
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

// ── zod's verdicts on the door's inputs ────────────────────────────────────────────────────────────────────────────

/** `record-door.mjs` `verdict`: `ok <output>` (`ok =` when the output is the input as sent), `issues <zod's issues>`. */
function verdict(schema, text) {
  const input = text === null ? undefined : JSON.parse(text);
  let r;
  try {
    r = schema.safeParse(input);
  } catch (err) {
    return `throws ${err.message}`;
  }
  if (!r.success) return `issues ${JSON.stringify(r.error.issues)}`;
  const out = JSON.stringify(r.data) ?? 'undefined';
  return out === text ? 'ok =' : `ok ${out}`;
}
const PARITY = `${CRATE}tests/fixtures/input-parity.golden.json`;
const parity = JSON.parse(readFileSync(PARITY, 'utf8'));
const SCHEMA_OF = {
  postRecipe: LEDGER_POST_RECIPE.input,
  postRecipeReply: LEDGER_POST_RECIPE.output,
  operatorReverse: LEDGER_OPERATOR_REVERSE.input,
  operatorReverseReply: LEDGER_OPERATOR_REVERSE.output,
};
const parityCases = parity.cases.map(([door, text, i]) => [door, text, SCHEMA_OF[door] ? null : parity.verdicts[i]]);
const known = new Set(parityCases.filter(([door]) => door === 'postRecipe').map(([, text]) => text));
for (const { input } of LEDGER_POST_RECIPE.samples) {
  const text = JSON.stringify(input);
  if (known.has(text)) continue;
  parityCases.push(['postRecipe', text, null]);
  known.add(text);
}
// The operatorReverse door's record: its samples, the edges of each field, and replies the door may and may not give.
const REVERSE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const reverseBase = { originalTxId: REVERSE_ID, ordinal: '1', reason: 'LOCAL TEST', caseRef: 'case-1' };
const replyBase = {
  txId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  idempotencyKey: `ops:reversal:${REVERSE_ID}:1`,
  postedAt: '2026-11-24T00:00:00.000Z',
  reverses: REVERSE_ID,
};
const reverseCases = [
  ...LEDGER_OPERATOR_REVERSE.samples.map(({ input }) => ['operatorReverse', input]),
  ['operatorReverse', null],
  ['operatorReverse', {}],
  ['operatorReverse', { ...reverseBase, ordinal: '12345678901234567890' }],
  ['operatorReverse', { ...reverseBase, ordinal: 1 }],
  ['operatorReverse', { ...reverseBase, reason: 'r'.repeat(500) }],
  ['operatorReverse', { ...reverseBase, reason: 'r'.repeat(501) }],
  ['operatorReverse', { ...reverseBase, caseRef: 'c'.repeat(129) }],
  ['operatorReverse', { ...reverseBase, originalTxId: `${REVERSE_ID}0` }],
  ['operatorReverseReply', replyBase],
  ['operatorReverseReply', { ...replyBase, extra: 1 }],
  ['operatorReverseReply', { ...replyBase, txId: replyBase.txId.toUpperCase() }],
  ['operatorReverseReply', { ...replyBase, idempotencyKey: 'deposit:x:1' }],
];
const knownReverse = new Set(parityCases.filter(([door]) => door.startsWith('operatorReverse')).map(([door, text]) => `${door} ${text}`));
for (const [door, input] of reverseCases) {
  const text = JSON.stringify(input);
  if (knownReverse.has(`${door} ${text}`)) continue;
  parityCases.push([door, text, null]);
  knownReverse.add(`${door} ${text}`);
}
const verdictsOut = [];
const verdictIndex = new Map();
const casesOut = parityCases.map(([door, text, kept]) => {
  const v = kept ?? verdict(SCHEMA_OF[door], text);
  if (!verdictIndex.has(v)) verdictIndex.set(v, verdictsOut.push(v) - 1);
  return [door, text, verdictIndex.get(v)];
});

// ── Writing ────────────────────────────────────────────────────────────────────────────────────────────────────────

const PRETTIER = fileURLToPath(new URL('../../../node_modules/.bin/prettier', import.meta.url));
const pretty = (file, text) => execFileSync(PRETTIER, ['--stdin-filepath', file], { input: text, encoding: 'utf8', maxBuffer: 1 << 28 });
const outputs = [
  [SCHEMAS, pretty(SCHEMAS, `${JSON.stringify({ nodes: nodesOut, inputs: inputsOut })}\n`)],
  [PARITY, pretty(PARITY, `${JSON.stringify({ verdicts: verdictsOut, cases: casesOut })}\n`)],
  [`${CRATE}tests/fixtures/post-recipe-bank.golden.jsonl`, bank.text],
  [`${CRATE}tests/fixtures/post-recipe-bank-2.golden.jsonl`, bank2.text],
  [`${CRATE}tests/fixtures/post-recipe-ops.golden.jsonl`, ops.text],
  [`${CRATE}tests/fixtures/post-recipe-token.golden.jsonl`, token.text],
  [`${CRATE}tests/fixtures/post-recipe-campaigns.golden.jsonl`, campaigns.text],
  [`${CRATE}tests/fixtures/post-recipe-p2p.golden.jsonl`, p2p.text],
  [`${CRATE}tests/fixtures/post-recipe-market.golden.jsonl`, market.text],
  [`${CRATE}tests/fixtures/post-recipe-trade.golden.jsonl`, trade.text],
  [`${CRATE}tests/fixtures/post-recipe-trade-2.golden.jsonl`, trade2.text],
  [`${CRATE}tests/fixtures/post-recipe-trade-3.golden.jsonl`, trade3.text],
  [`${CRATE}tests/fixtures/post-recipe-trade-4.golden.jsonl`, trade4.text],
  [`${CRATE}tests/fixtures/post-recipe-trade-5.golden.jsonl`, trade5.text],
  [`${CRATE}tests/fixtures/post-recipe-pay.golden.jsonl`, pay.text],
  [`${CRATE}tests/fixtures/post-recipe-pay-chargebacks.golden.jsonl`, payChargebacks.text],
  [`${CRATE}tests/fixtures/post-recipe-pay-fx.golden.jsonl`, payFx.text],
  [`${CRATE}tests/fixtures/post-recipe-pay-2.golden.jsonl`, pay2.text],
  [`${CRATE}tests/fixtures/post-recipe-pay-3.golden.jsonl`, pay3.text],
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
console.log(
  `${bank.cases} + ${bank2.cases} svc-bank bodies (${bank.posts} + ${bank2.posts} distinct posts) for ${CALLERS.length} callers, ${ops.cases} svc-ops bodies (${ops.posts} distinct posts) for ${OPS_CALLERS.length} callers, ${token.cases} svc-token bodies (${token.posts} distinct posts) for ${TOKEN_CALLERS.length} callers, ${campaigns.cases} svc-campaigns bodies (${campaigns.posts} distinct posts) for ${CAMPAIGNS_CALLERS.length} callers, ${p2p.cases} svc-p2p bodies (${p2p.posts} distinct posts) for ${P2P_CALLERS.length} callers, ${market.cases} svc-market bodies (${market.posts} distinct posts) for ${MARKET_CALLERS.length} callers, ${trade.cases} + ${trade2.cases} + ${trade3.cases} + ${trade4.cases} svc-trade bodies (${trade.posts} + ${trade2.posts} + ${trade3.posts} + ${trade4.posts} distinct posts) for ${TRADE_CALLERS.length} callers, ${trade5.cases} fee charge bodies (${trade5.posts} distinct posts) for ${FEE_CALLERS.length} callers, ${pay.cases} + ${payChargebacks.cases} + ${payFx.cases} + ${pay2.cases} + ${pay3.cases} svc-pay bodies (${pay.posts} + ${payChargebacks.posts} + ${payFx.posts} + ${pay2.posts} + ${pay3.posts} distinct posts) for ${PAY_CALLERS.length} callers, ${nodesOut.length} schema parts, ${casesOut.length} input cases`,
);
if (stale) process.exit(1);
