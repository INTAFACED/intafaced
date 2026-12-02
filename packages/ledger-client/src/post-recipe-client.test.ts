import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { MemoryLedger } from './memory-ledger.js';
import { MAX_AMOUNT, formatAmount, parseAmount } from './money.js';
import { classifyPostOutcome } from './post-outcome.js';
import { LEDGER_ACK_INVALID_MESSAGE } from './http-client.js';
import { houseFees, rewardsEngine, userAvailable } from './accounts.js';
import { recipes } from './recipes/index.js';
import { LedgerError } from './types.js';
import { LEDGER_POST_ALLOWLIST } from './gate/caller-allowlist.js';
import {
  LEDGER_POST_RECIPE,
  POST_RECIPE_NAMES,
  POST_RECIPE_INPUT_INVALID,
  POST_RECIPE_UNKNOWN,
  createHttpRecipePoster,
  postRecipeRequest,
  recipePosterOver,
  type PostRecipeCall,
} from './post-recipe-client.js';

const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PURCHASE = {
  course: 'perps-101',
  userId: USER,
  n: '3',
  assetId: 'USDC',
  amount: '2.5',
  to: { kind: 'treasury-wallet', walletId: '0x00000000000000000000000000000000000000aa' },
  paymentId: `0x${'ab'.repeat(32)}`,
} as const;
const CALL: PostRecipeCall = { recipe: 'academyPurchase', input: PURCHASE };
const KEY = `academy:purchase:perps-101:${USER}:3`;

function ack(overrides: Record<string, unknown> = {}) {
  return {
    txId: 'tx-1',
    idempotencyKey: KEY,
    module: 'academy',
    reason: 'academy.purchase.posted',
    hash: 'h',
    postedAt: '2026-11-20T00:00:00.000Z',
    entries: [
      { id: '1', txId: 'tx-1', accountId: 'a', assetId: 'USDC', direction: 'debit', amount: '2.5', balanceAfter: '2.5' },
      { id: '2', txId: 'tx-1', accountId: 'b', assetId: 'USDC', direction: 'credit', amount: '2.5', balanceAfter: '-2.5' },
    ],
    ...overrides,
  };
}

function scripted(answers: (() => Response | Promise<Response>)[]) {
  const sent: { url: string; body: string }[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    sent.push({ url: String(input), body: String(init?.body) });
    const next = answers.shift();
    if (!next) throw new Error('no more answers');
    return next();
  };
  return { fetch, sent };
}
const json = (status: number, body: unknown) => () =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const poster = (fetch: typeof globalThis.fetch, extra: Record<string, unknown> = {}) =>
  createHttpRecipePoster({
    baseUrl: 'http://ledger.test/',
    sign: () => ({ 'x-signed': '1' }),
    fetch,
    retryBaseDelayMs: 0,
    sleep: async () => {},
    ...extra,
  });

const PAYEE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const SPACE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const TRANSFER = {
  transferId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  occurrence: 0,
  from: { ownerType: 'user', ownerId: USER, assetId: 'USDC', kind: 'available' },
  to: { ownerType: 'user', ownerId: PAYEE, assetId: 'USDC', kind: 'available' },
  amount: '12.5',
  kind: 'manual',
  keySpace: 'p2p',
} as const;
const HOLD = { holdId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', userId: PAYEE, assetId: 'USDC', amount: '12.5' } as const;
const refusesInput = (body: unknown) =>
  expect(() => postRecipeRequest(body)).toThrow(expect.objectContaining({ code: POST_RECIPE_INPUT_INVALID }));

describe('who may call the door', () => {
  it("every caller the record names holds a grant for a recipe the door posts (svc-trade's feeCharge goes through post)", () => {
    const granted = Object.entries(LEDGER_POST_ALLOWLIST)
      .filter(([, grants]) => POST_RECIPE_NAMES.some((name) => (grants as Record<string, unknown>)[name]))
      .map(([service]) => service);
    for (const caller of LEDGER_POST_RECIPE.access.callers) expect(granted).toContain(caller);
    expect(LEDGER_POST_RECIPE.access.callers).toContain('svc-bank');
  });
});

describe("postRecipeRequest: svc-bank's recipes are the registry's, key and body", () => {
  it('bankTransfer in every key space svc-bank books is exactly recipes.bankTransfer over the converted inputs', () => {
    const cases = [
      { ...TRANSFER, keySpace: 'own', to: { ownerType: 'subaccount', ownerId: SPACE, assetId: 'USDC', kind: 'available' } },
      TRANSFER,
      { ...TRANSFER, occurrence: 7, kind: 'scheduled', keySpace: 'sched' },
      { ...TRANSFER, keySpace: 'rail', to: { ownerType: 'treasury', ownerId: 'rail:card-sandbox', assetId: 'USDC', kind: 'available' } },
      {
        ...TRANSFER,
        occurrence: 1,
        keySpace: 'rail',
        from: { ownerType: 'treasury', ownerId: 'rail:card-sandbox', assetId: 'USDC', kind: 'available' },
      },
      { ...TRANSFER, transferId: `claim-1:user:${USER}:USDC:available:`, occurrence: 2, keySpace: 'recovery' },
    ] as const;
    for (const input of cases) {
      const { request } = postRecipeRequest({ recipe: 'bankTransfer', input });
      expect(request).toEqual(recipes.bankTransfer({ ...input, amount: 12_500_000_000_000_000_000n }));
      expect(request.idempotencyKey).toBe(`bank.transfer.${input.keySpace}:${input.transferId}:${input.occurrence}`);
      expect(request.entries.map((e) => [e.direction, e.account.ownerId])).toEqual([
        ['credit', input.from.ownerId],
        ['debit', input.to.ownerId],
      ]);
    }
  });

  it('the three holds on received funds are exactly the registry recipes', () => {
    const amount = 12_500_000_000_000_000_000n;
    expect(postRecipeRequest({ recipe: 'payReceivedHold', input: HOLD }).request).toEqual(recipes.payReceivedHold({ ...HOLD, amount }));
    const outcome = { ...HOLD, heldAmount: '12.5' };
    expect(postRecipeRequest({ recipe: 'payReceivedRelease', input: outcome }).request).toEqual(
      recipes.payReceivedRelease({ ...HOLD, amount, heldAmount: amount }),
    );
    expect(postRecipeRequest({ recipe: 'payReceivedReturn', input: { ...outcome, payerUserId: USER } }).request).toEqual(
      recipes.payReceivedReturn({ ...HOLD, amount, heldAmount: amount, payerUserId: USER }),
    );
  });

  it('refuses what the record or the recipe refuses: no key space, a key space with the wrong kind, one account twice, two assets, a lock, a zero amount', () => {
    const { keySpace: _dropped, ...legacy } = TRANSFER;
    refusesInput({ recipe: 'bankTransfer', input: legacy });
    refusesInput({ recipe: 'bankTransfer', input: { ...TRANSFER, kind: 'scheduled' } });
    refusesInput({ recipe: 'bankTransfer', input: { ...TRANSFER, keySpace: 'sched' } });
    refusesInput({ recipe: 'bankTransfer', input: { ...TRANSFER, to: TRANSFER.from } });
    refusesInput({ recipe: 'bankTransfer', input: { ...TRANSFER, to: { ...TRANSFER.to, assetId: 'USDT' } } });
    refusesInput({ recipe: 'bankTransfer', input: { ...TRANSFER, to: { ...TRANSFER.to, kind: 'hold', purpose: 'x' } } });
    refusesInput({ recipe: 'bankTransfer', input: { ...TRANSFER, amount: '0' } });
    refusesInput({ recipe: 'bankTransfer', input: { ...TRANSFER, occurrence: 1.5 } });
  });

  it('refuses a partial release or return, a return to the recipient, and a zero hold', () => {
    refusesInput({ recipe: 'payReceivedHold', input: { ...HOLD, amount: '0' } });
    refusesInput({ recipe: 'payReceivedRelease', input: { ...HOLD, amount: '5', heldAmount: '12.5' } });
    refusesInput({ recipe: 'payReceivedReturn', input: { ...HOLD, amount: '5', heldAmount: '12.5', payerUserId: USER } });
    refusesInput({ recipe: 'payReceivedReturn', input: { ...HOLD, heldAmount: '12.5', payerUserId: PAYEE } });
  });
});

const POOL = '99999999-9999-4999-8999-999999999999';
const POSITION = {
  positionId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  poolId: POOL,
  userId: USER,
  assetId: 'USDT',
  amount: '100',
} as const;
const FUND = { poolId: POOL, fundingId: 'treasury-2026-11', assetId: 'USDT', amount: '50' } as const;
const INTEREST = {
  poolId: POOL,
  date: '2026-11-22',
  assetId: 'USDT',
  payouts: [
    { userId: USER, amount: '0.013698630136986301' },
    { userId: PAYEE, amount: '0.5' },
  ],
} as const;

describe("postRecipeRequest: svc-bank's earn recipes are the registry's, key and body", () => {
  it('earnDeposit and earnWithdraw are exactly the registry recipes, keyed on the position', () => {
    const amount = 100_000_000_000_000_000_000n;
    const deposit = postRecipeRequest({ recipe: 'earnDeposit', input: POSITION }).request;
    expect(deposit).toEqual(recipes.earnDeposit({ ...POSITION, amount }));
    expect(deposit.idempotencyKey).toBe(`bank.earn.deposit:${POSITION.positionId}`);
    const withdraw = postRecipeRequest({ recipe: 'earnWithdraw', input: POSITION }).request;
    expect(withdraw).toEqual(recipes.earnWithdraw({ ...POSITION, amount }));
    expect(withdraw.idempotencyKey).toBe(`bank.earn.withdraw:${POSITION.positionId}`);
  });

  it("earnPoolFund is the registry recipe from the bank's own fee revenue; the wire names no other source", () => {
    const { request } = postRecipeRequest({ recipe: 'earnPoolFund', input: FUND });
    expect(request).toEqual(recipes.earnPoolFund({ ...FUND, amount: 50_000_000_000_000_000_000n }));
    expect(request.idempotencyKey).toBe(`bank.earn.fund:${POOL}:${FUND.fundingId}`);
    expect(request.entries[0]?.account).toEqual({ ownerType: 'house', ownerId: 'fees:bank', assetId: 'USDT', kind: 'available' });
    refusesInput({
      recipe: 'earnPoolFund',
      input: { ...FUND, from: { ownerType: 'user', ownerId: USER, assetId: 'USDT', kind: 'available' } },
    });
  });

  it("earnInterest is the registry recipe: one key per pool and day, the reserve down by the total, each person's payout up", () => {
    const { request } = postRecipeRequest({ recipe: 'earnInterest', input: INTEREST });
    expect(request).toEqual(
      recipes.earnInterest({
        ...INTEREST,
        payouts: [
          { userId: USER, amount: 13_698_630_136_986_301n },
          { userId: PAYEE, amount: 500_000_000_000_000_000n },
        ],
      }),
    );
    expect(request.idempotencyKey).toBe(`bank.interest:${POOL}:2026-11-22`);
    expect(request.entries.map((e) => [e.direction, e.account.ownerId, formatAmount(e.amount)])).toEqual([
      ['credit', `bank:earn:${POOL}`, '0.513698630136986301'],
      ['debit', USER, '0.013698630136986301'],
      ['debit', PAYEE, '0.5'],
    ]);
  });

  it('refuses a zero amount, a day the calendar does not have, no payouts, a zero payout, and a total the book cannot hold', () => {
    refusesInput({ recipe: 'earnDeposit', input: { ...POSITION, amount: '0' } });
    refusesInput({ recipe: 'earnWithdraw', input: { ...POSITION, amount: '0' } });
    refusesInput({ recipe: 'earnPoolFund', input: { ...FUND, amount: '0' } });
    refusesInput({ recipe: 'earnInterest', input: { ...INTEREST, date: '2026-02-31' } });
    refusesInput({ recipe: 'earnInterest', input: { ...INTEREST, date: '2026-2-1' } });
    refusesInput({ recipe: 'earnInterest', input: { ...INTEREST, payouts: [] } });
    refusesInput({
      recipe: 'earnInterest',
      input: {
        ...INTEREST,
        payouts: [
          { userId: USER, amount: '1' },
          { userId: PAYEE, amount: '0' },
        ],
      },
    });
    const max = `${'9'.repeat(20)}.${'9'.repeat(18)}`;
    refusesInput({
      recipe: 'earnInterest',
      input: {
        ...INTEREST,
        payouts: [
          { userId: USER, amount: max },
          { userId: PAYEE, amount: max },
        ],
      },
    });
    // A leap day is a real day.
    expect(postRecipeRequest({ recipe: 'earnInterest', input: { ...INTEREST, date: '2028-02-29' } }).request.idempotencyKey).toBe(
      `bank.interest:${POOL}:2028-02-29`,
    );
  });
});

const LOAN = '55555555-5555-4555-8555-555555555555';
const COLLATERAL = { loanId: LOAN, userId: USER, collateralAssetId: 'BTC', amount: '0.5', sequence: 0 } as const;
const DRAW = { loanId: LOAN, userId: USER, debtAssetId: 'USDT', principal: '1000' } as const;
const mm = (assetId: string) => ({ ownerType: 'house', ownerId: 'market-maker', assetId, kind: 'available' }) as const;
const LIQUIDATE = {
  loanId: LOAN,
  userId: USER,
  tranche: 1,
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
} as const;
const PRIMARY = { ownerType: 'user', ownerId: USER, assetId: 'USDC', kind: 'available' } as const;
const NAMED = { ownerType: 'subaccount', ownerId: SPACE, assetId: 'USDC', kind: 'available' } as const;
const APPROVAL = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const RAMP = { userId: USER, assetId: 'USDC', amount: '25', rail: 'bank-crypto-ledger' } as const;
const WITHDRAW = { ...RAMP, withdrawalId: `cash-out:${APPROVAL}` } as const;
const d = (s: string) => BigInt(s) * 10n ** 18n;

describe("postRecipeRequest: svc-bank's loans, business, ramp and cashback recipes are the registry's, key and body", () => {
  it('each loan recipe is exactly the registry recipe over the converted inputs, under the key svc-bank expects', () => {
    const cases: [PostRecipeCall, ReturnType<typeof recipes.loanDraw>, string][] = [
      [
        { recipe: 'loanCollateralLock', input: COLLATERAL },
        recipes.loanCollateralLock({ ...COLLATERAL, amount: d('5') / 10n }),
        `bank.loan.collateral.lock:${LOAN}:0`,
      ],
      [
        { recipe: 'loanCollateralRelease', input: { ...COLLATERAL, sequence: 3 } },
        recipes.loanCollateralRelease({ ...COLLATERAL, sequence: 3, amount: d('5') / 10n }),
        `bank.loan.collateral.release:${LOAN}:3`,
      ],
      [{ recipe: 'loanDraw', input: DRAW }, recipes.loanDraw({ ...DRAW, principal: d('1000') }), `bank.loan.draw:${LOAN}`],
      [
        { recipe: 'loanRepay', input: { ...DRAW, principal: '0', interest: '1', sequence: 2 } },
        recipes.loanRepay({ ...DRAW, principal: 0n, interest: d('1'), sequence: 2 }),
        `bank.loan.repay:${LOAN}:2`,
      ],
      [
        { recipe: 'loanReserveFund', input: { fundingId: 'treasury-1', debtAssetId: 'USDT', amount: '50' } },
        recipes.loanReserveFund({ fundingId: 'treasury-1', debtAssetId: 'USDT', amount: d('50') }),
        'bank.loan.reserve.fund:USDT:treasury-1',
      ],
      [
        { recipe: 'loanLiquidate', input: LIQUIDATE },
        recipes.loanLiquidate({
          ...LIQUIDATE,
          collateralSold: d('1') / 10n,
          proceeds: d('6000'),
          principalRepaid: d('5000'),
          interestRepaid: d('10'),
          penalty: d('300'),
          surplusToBorrower: d('690'),
          markPrice: d('60000'),
        }),
        `bank.loan.liquidate:${LOAN}:1`,
      ],
      [
        { recipe: 'loanBadDebt', input: { loanId: LOAN, debtAssetId: 'USDT', shortfall: '12.5' } },
        recipes.loanBadDebt({ loanId: LOAN, debtAssetId: 'USDT', shortfall: d('25') / 2n }),
        `bank.loan.baddebt:${LOAN}`,
      ],
    ];
    for (const [call, want, key] of cases) {
      const { request } = postRecipeRequest(call);
      expect(request).toEqual(want);
      expect(request.idempotencyKey).toBe(key);
    }
  });

  it('each business, ramp and cashback recipe is exactly the registry recipe, under the key svc-bank expects', () => {
    const payroll = { payrollId: APPROVAL.toUpperCase(), from: PRIMARY, recipients: [{ to: NAMED, amount: '100' }] } as const;
    const cases: [PostRecipeCall, ReturnType<typeof recipes.loanDraw>, string][] = [
      [
        { recipe: 'businessApprovalHold', input: { approvalId: APPROVAL, from: NAMED, amount: '5' } },
        recipes.businessApprovalHold({ approvalId: APPROVAL, from: NAMED, amount: d('5') }),
        `bank.business.hold:${APPROVAL}`,
      ],
      [
        { recipe: 'businessApprovalRelease', input: { approvalId: APPROVAL, from: PRIMARY, amount: '5' } },
        recipes.businessApprovalRelease({ approvalId: APPROVAL, from: PRIMARY, amount: d('5') }),
        `bank.business.release:${APPROVAL}`,
      ],
      [
        { recipe: 'businessApprovalSettle', input: { approvalId: APPROVAL, from: PRIMARY, to: NAMED, amount: '5' } },
        recipes.businessApprovalSettle({ approvalId: APPROVAL, from: PRIMARY, to: NAMED, amount: d('5') }),
        `bank.business.settle:${APPROVAL}`,
      ],
      [
        { recipe: 'businessPayroll', input: payroll },
        recipes.businessPayroll({ ...payroll, recipients: [{ to: NAMED, amount: d('100') }] }),
        `bank.business.payroll:${APPROVAL.toUpperCase()}`,
      ],
      [
        { recipe: 'deposit', input: { ...RAMP, railRef: `cash-out-return:${APPROVAL}` } },
        recipes.deposit({ ...RAMP, railRef: `cash-out-return:${APPROVAL}`, amount: d('25') }),
        `deposit:bank-crypto-ledger:cash-out-return:${APPROVAL}`,
      ],
      [
        { recipe: 'withdrawHold', input: WITHDRAW },
        recipes.withdrawHold({ ...WITHDRAW, amount: d('25') }),
        `withdraw.hold:${WITHDRAW.withdrawalId}`,
      ],
      [
        { recipe: 'withdrawSettle', input: WITHDRAW },
        recipes.withdrawSettle({ ...WITHDRAW, amount: d('25') }),
        `withdraw.settle:${WITHDRAW.withdrawalId}`,
      ],
      [
        { recipe: 'withdrawReverse', input: WITHDRAW },
        recipes.withdrawReverse({ ...WITHDRAW, amount: d('25') }),
        `withdraw.reverse:${WITHDRAW.withdrawalId}`,
      ],
      [
        {
          recipe: 'rewardPay',
          input: { rewardId: `bank.card.cashback:${APPROVAL}`, userId: USER, assetId: 'USDC', amount: '1', reason: 'bank.card.cashback' },
        },
        recipes.rewardPay({
          rewardId: `bank.card.cashback:${APPROVAL}`,
          userId: USER,
          assetId: 'USDC',
          amount: d('1'),
          reason: 'bank.card.cashback',
        }),
        `reward:bank.card.cashback:${APPROVAL}`,
      ],
      [
        { recipe: 'sweepFeesToRewards', input: { windowId: 'bank.card:w1', sourceModule: 'bank', assetId: 'USDC', amount: '10' } },
        recipes.sweepFeesToRewards({ windowId: 'bank.card:w1', sourceModule: 'bank', assetId: 'USDC', amount: d('10') }),
        'token.fee.sweep:bank.card:w1:bank:USDC',
      ],
    ];
    for (const [call, want, key] of cases) {
      const { request } = postRecipeRequest(call);
      expect(request).toEqual(want);
      expect(request.idempotencyKey).toBe(key);
    }
  });

  it('refuses what the recipes refuse, and what svc-bank never sends', () => {
    refusesInput({ recipe: 'loanCollateralLock', input: { ...COLLATERAL, amount: '0' } });
    refusesInput({ recipe: 'loanDraw', input: { ...DRAW, principal: '0' } });
    refusesInput({ recipe: 'loanRepay', input: { ...DRAW, principal: '0', interest: '0', sequence: 0 } });
    refusesInput({ recipe: 'loanLiquidate', input: { ...LIQUIDATE, surplusToBorrower: '689' } });
    refusesInput({
      recipe: 'loanLiquidate',
      input: { ...LIQUIDATE, debtAssetId: 'BTC', buyer: { collateralTo: mm('BTC'), proceedsFrom: mm('BTC') } },
    });
    refusesInput({ recipe: 'loanLiquidate', input: { ...LIQUIDATE, buyer: { collateralTo: PRIMARY, proceedsFrom: mm('USDT') } } });
    refusesInput({ recipe: 'loanReserveFund', input: { fundingId: 'f', debtAssetId: 'USDT', amount: '1', from: PRIMARY } });
    refusesInput({
      recipe: 'businessApprovalSettle',
      input: { approvalId: APPROVAL, from: PRIMARY, to: { ...NAMED, assetId: 'USDT' }, amount: '5' },
    });
    refusesInput({ recipe: 'businessPayroll', input: { payrollId: APPROVAL, from: PRIMARY, recipients: [] } });
    refusesInput({ recipe: 'businessPayroll', input: { payrollId: APPROVAL, from: PRIMARY, recipients: [{ to: PRIMARY, amount: '1' }] } });
    refusesInput({ recipe: 'deposit', input: { ...RAMP, railRef: 'r', confirmed: false } });
    // A fee is svc-pay's: the door takes it on the wire, and the ledger's fee binding refuses it from any other caller
    // (`crates/svc-ledger/tests/post_recipe_pg.rs`, `pay_a_deposit_and_a_withdrawal_with_its_fee_...`). A fee that is not an amount is refused here.
    refusesInput({ recipe: 'withdrawHold', input: { ...WITHDRAW, fee: '-0.1' } });
    refusesInput({ recipe: 'withdrawHold', input: { ...WITHDRAW, fee: 0.1 } });
    refusesInput({ recipe: 'withdrawSettle', input: { ...WITHDRAW, amount: '0' } });
    refusesInput({ recipe: 'sweepFeesToRewards', input: { windowId: 'w', sourceModule: 'Trade', assetId: 'USDC', amount: '1' } });
    refusesInput({ recipe: 'sweepFeesToRewards', input: { windowId: 'w', sourceModule: 'm'.repeat(33), assetId: 'USDC', amount: '1' } });
  });
});

describe("postRecipeRequest: svc-identity's affiliate payout is the registry's, key and body", () => {
  const BENEFICIARY = '33333333-3333-4333-8333-333333333333';
  const ROW_KEY = `affiliate:fill-7:${BENEFICIARY}:h1`;

  it("the sweep from the fee's own module and the payout are exactly the registry recipes, under the keys svc-identity expects", () => {
    for (const sourceModule of ['trade', 'pay', 'identity', 'bank']) {
      const { request } = postRecipeRequest({
        recipe: 'sweepFeesToRewards',
        input: { windowId: ROW_KEY, sourceModule, assetId: 'USDT', amount: '12.5' },
      });
      expect(request).toEqual(
        recipes.sweepFeesToRewards({ windowId: ROW_KEY, sourceModule, assetId: 'USDT', amount: parseAmount('12.5') }),
      );
      expect(request.idempotencyKey).toBe(`token.fee.sweep:${ROW_KEY}:${sourceModule}:USDT`);
    }
    const { request } = postRecipeRequest({
      recipe: 'rewardPay',
      input: { rewardId: ROW_KEY, userId: BENEFICIARY, assetId: 'USDT', amount: '12.5', reason: 'identity.affiliate.commission' },
    });
    expect(request).toEqual(
      recipes.rewardPay({
        rewardId: ROW_KEY,
        userId: BENEFICIARY,
        assetId: 'USDT',
        amount: parseAmount('12.5'),
        reason: 'identity.affiliate.commission',
      }),
    );
    expect(request.idempotencyKey).toBe(`reward:${ROW_KEY}`);
  });

  it('svc-identity may call the door, and holds a grant for both recipes', () => {
    expect(LEDGER_POST_RECIPE.access.callers).toContain('svc-identity');
    const grants = LEDGER_POST_ALLOWLIST['svc-identity'] as Record<string, unknown>;
    expect(grants.sweepFeesToRewards).toBeDefined();
    expect(grants.rewardPay).toBeDefined();
  });
});

describe('postRecipeRequest: the post the door books', () => {
  it('is exactly the registry recipe over the converted inputs', () => {
    const { recipe, request } = postRecipeRequest(CALL);
    expect(recipe).toBe('academyPurchase');
    expect(request).toEqual(
      recipes.academyPurchase({
        ...PURCHASE,
        n: 3n,
        amount: 2_500_000_000_000_000_000n,
        to: { kind: 'treasury-wallet', walletId: PURCHASE.to.walletId },
      }),
    );
    expect(request.idempotencyKey).toBe(KEY);
  });

  it('refuses a recipe it does not post, by code', () => {
    for (const body of [{ recipe: 'tradeFillFeeCorrection', input: {} }, { recipe: 'hasOwnProperty' }, null, 'academyPurchase']) {
      expect(() => postRecipeRequest(body)).toThrow(expect.objectContaining({ code: POST_RECIPE_UNKNOWN }));
    }
  });

  it("refuses inputs the record or the recipe refuses, by code: a number amount, a zero amount, an amount the book can't hold", () => {
    for (const input of [
      { ...PURCHASE, amount: 2.5 },
      { ...PURCHASE, amount: '0' },
      { ...PURCHASE, amount: '9'.repeat(60) },
    ]) {
      expect(() => postRecipeRequest({ recipe: 'academyPurchase', input })).toThrow(
        expect.objectContaining({ code: POST_RECIPE_INPUT_INVALID }),
      );
    }
  });

  it('for random valid inputs, books in a fresh book exactly what post(recipes.academyPurchase(input)) books (fixed seed)', async () => {
    await fc.assert(
      fc.asyncProperty(fc.bigInt({ min: 1n, max: 10n ** 30n }), fc.bigInt({ min: 1n, max: 10n ** 18n }), async (amount, n) => {
        const a = new MemoryLedger();
        const b = new MemoryLedger();
        const input = { ...PURCHASE, n: String(n), amount: formatAmount(amount) };
        const viaDoor = await recipePosterOver(a).postRecipe({ recipe: 'academyPurchase', input });
        const viaPost = await b.post(recipes.academyPurchase({ ...PURCHASE, n, amount }));
        const legs = (tx: typeof viaDoor) => tx.entries.map((e) => [e.assetId, e.direction, e.amount, e.balanceAfter]);
        expect(viaDoor.idempotencyKey).toBe(viaPost.idempotencyKey);
        expect(viaDoor.meta).toEqual(viaPost.meta);
        expect(legs(viaDoor)).toEqual(legs(viaPost));
      }),
      { seed: 3343, numRuns: 100 },
    );
  });
});

describe('createHttpRecipePoster: the same transport as post', () => {
  it('posts the record body to /trpc/postRecipe and returns the receipt with real entries', async () => {
    const { fetch, sent } = scripted([json(200, ack())]);
    const tx = await poster(fetch).postRecipe(CALL);
    expect(sent.map((s) => s.url)).toEqual([`http://ledger.test${LEDGER_POST_RECIPE.path}`]);
    expect(JSON.parse(sent[0]!.body)).toEqual(CALL);
    expect(tx).toMatchObject({ id: 'tx-1', idempotencyKey: KEY, module: 'academy' });
    expect(tx.entries.map((e) => e.amount)).toEqual([2_500_000_000_000_000_000n, 2_500_000_000_000_000_000n]);
  });

  it('retries a lost answer and a 503 with the same bytes, then takes the answer', async () => {
    const { fetch, sent } = scripted([
      () => Promise.reject(new TypeError('fetch failed')),
      json(503, { code: 'ledger.writes_blocked_store_unavailable', message: 'x' }),
      json(200, ack()),
    ]);
    await expect(poster(fetch).postRecipe(CALL)).resolves.toMatchObject({ id: 'tx-1' });
    expect(new Set(sent.map((s) => s.body)).size).toBe(1);
    expect(sent).toHaveLength(3);
  });

  it('never retries a refusal; the code comes back, frozen reads as refused, a conflict as unknown', async () => {
    const frozen = scripted([json(412, { code: 'ledger.frozen', message: 'frozen' })]);
    const err = await poster(frozen.fetch)
      .postRecipe(CALL)
      .catch((e: unknown) => e);
    expect(frozen.sent).toHaveLength(1);
    expect((err as LedgerError).code).toBe('ledger.frozen');
    expect(classifyPostOutcome(err)).toBe('refused');

    const conflict = scripted([json(409, { code: 'ledger.idempotency_conflict', message: 'taken' })]);
    const err2 = await poster(conflict.fetch)
      .postRecipe(CALL)
      .catch((e: unknown) => e);
    expect(classifyPostOutcome(err2)).toBe('unknown');
  });

  it('stops at its deadline: no attempt outlives the budget', async () => {
    const { fetch, sent } = scripted([json(503, { code: 'ledger.writes_blocked_store_unavailable' }), json(200, ack())]);
    let now = 0;
    const realNow = Date.now;
    Date.now = () => now;
    try {
      const advanceClock = async (ms: number) => {
        now += ms + 1_000;
      };
      const err = await poster(fetch, { deadlineMs: 500, retryBaseDelayMs: 100, sleep: advanceClock })
        .postRecipe(CALL)
        .catch((e: unknown) => e);
      expect((err as LedgerError).code).toBe('ledger.writes_blocked_store_unavailable');
      expect(sent).toHaveLength(1);
    } finally {
      Date.now = realNow;
    }
  });

  it('refuses invalid inputs before sending anything', async () => {
    const { fetch, sent } = scripted([]);
    await expect(poster(fetch).postRecipe({ recipe: 'academyPurchase', input: { ...PURCHASE, amount: '0' } })).rejects.toMatchObject({
      code: POST_RECIPE_INPUT_INVALID,
    });
    await expect(poster(fetch).postRecipe({ recipe: 'tradeFillFeeCorrection' } as never)).rejects.toMatchObject({
      code: POST_RECIPE_UNKNOWN,
    });
    expect(sent).toEqual([]);
  });

  it('a receipt for another key, module or reason, or a malformed one, is an unknown outcome, never a success', async () => {
    for (const bad of [
      ack({ idempotencyKey: 'academy:purchase:other' }),
      ack({ module: 'bank' }),
      ack({ reason: 'x' }),
      ack({ txId: '' }),
      { ok: true },
    ]) {
      const { fetch } = scripted([json(200, bad)]);
      const err = await poster(fetch)
        .postRecipe(CALL)
        .catch((e: unknown) => e);
      expect((err as Error).message).toBe(LEDGER_ACK_INVALID_MESSAGE);
      expect(classifyPostOutcome(err)).toBe('unknown');
    }
  });
});

describe("postRecipeRequest: svc-ops' staff holds are the registry's, key and body", () => {
  const CUSTOMER = '33333333-3333-4333-8333-333333333333';
  const APPROVAL = '44444444-4444-4444-8444-444444444444';
  const BASE = { holdNo: '12', userId: CUSTOMER, assetId: 'USDC', amount: '25' };

  it('place, release (by approval and by expiry) and confirm are exactly the registry recipes, under the keys svc-ops stores', () => {
    const amount = parseAmount('25');
    const place = postRecipeRequest({ recipe: 'staffHoldPlace', input: BASE }).request;
    expect(place).toEqual(recipes.staffHoldPlace({ ...BASE, amount }));
    expect(place.idempotencyKey).toBe('ops:hold:12');
    for (const cause of [
      { kind: 'approval' as const, approvalId: APPROVAL },
      { kind: 'expiry' as const, expiresAt: '2026-11-30T15:00:00.000Z' },
    ]) {
      const release = postRecipeRequest({ recipe: 'staffHoldRelease', input: { ...BASE, releaseNo: '3', cause } }).request;
      expect(release).toEqual(recipes.staffHoldRelease({ ...BASE, amount, releaseNo: '3', cause }));
      expect(release.idempotencyKey).toBe('ops:hold-release:12:3');
    }
    const confirmInput = { ...BASE, heldRemaining: '25', attempt: '2', approvalId: APPROVAL, confirmAccount: 'ops-review' };
    const confirm = postRecipeRequest({ recipe: 'staffHoldConfirm', input: confirmInput }).request;
    expect(confirm).toEqual(recipes.staffHoldConfirm({ ...confirmInput, amount, heldRemaining: amount }));
    expect(confirm.idempotencyKey).toBe('ops:hold-confirm:12:2');
  });

  it('refuses what the recipes refuse: a part confirm, a bad expiry, a blank approval, a confirm account outside the slug', () => {
    const refusesInput = (body: unknown) =>
      expect(() => postRecipeRequest(body)).toThrowError(expect.objectContaining({ code: POST_RECIPE_INPUT_INVALID }));
    const confirmInput = { ...BASE, heldRemaining: '25', attempt: '2', approvalId: APPROVAL, confirmAccount: 'ops-review' };
    refusesInput({ recipe: 'staffHoldConfirm', input: { ...confirmInput, amount: '24' } });
    refusesInput({ recipe: 'staffHoldConfirm', input: { ...confirmInput, approvalId: '   ' } });
    refusesInput({ recipe: 'staffHoldConfirm', input: { ...confirmInput, confirmAccount: 'Ops Review' } });
    refusesInput({ recipe: 'staffHoldRelease', input: { ...BASE, releaseNo: '1', cause: { kind: 'expiry', expiresAt: '2026-11-30' } } });
    refusesInput({ recipe: 'staffHoldPlace', input: { ...BASE, amount: '0' } });
    refusesInput({ recipe: 'staffHoldPlace', input: { ...BASE, holdNo: '01' } });
  });

  it('svc-ops may call the door, and holds a grant for the three recipes', () => {
    expect(LEDGER_POST_RECIPE.access.callers).toContain('svc-ops');
    const grants = LEDGER_POST_ALLOWLIST['svc-ops'] as Record<string, unknown>;
    expect(grants.staffHoldPlace).toBeDefined();
    expect(grants.staffHoldRelease).toBeDefined();
    expect(grants.staffHoldConfirm).toBeDefined();
  });
});

describe("postRecipeRequest: svc-token's staking, burn and emission are the registry's, key and body", () => {
  const STAKER = '33333333-3333-4333-8333-333333333333';
  const STAKE = { stakeId: '55555555-5555-4555-8555-555555555555', userId: STAKER, assetId: 'IFC', amount: '1000', tier: 'm3' as const };
  const amount = parseAmount('1000');

  it('stake and unstake are exactly the registry recipes, under the stake row’s own keys', () => {
    const stake = postRecipeRequest({ recipe: 'stake', input: STAKE }).request;
    expect(stake).toEqual(recipes.stake({ ...STAKE, amount }));
    expect(stake.idempotencyKey).toBe(`token.stake:${STAKE.stakeId}`);
    const unstake = postRecipeRequest({ recipe: 'unstake', input: STAKE }).request;
    expect(unstake).toEqual(recipes.unstake({ ...STAKE, amount }));
    expect(unstake.idempotencyKey).toBe(`token.unstake:${STAKE.stakeId}`);
  });

  it('burn draws only on the rewards engine and mint lands only in it, for the asset named', () => {
    const burn = postRecipeRequest({ recipe: 'burn', input: { runId: 'r1', assetId: 'TST', amount: '12.5' } }).request;
    expect(burn).toEqual(recipes.burn({ runId: 'r1', assetId: 'TST', amount: parseAmount('12.5'), from: rewardsEngine('TST') }));
    expect(burn.idempotencyKey).toBe('token.burn:TST:r1');
    const mint = postRecipeRequest({ recipe: 'mintEmission', input: { epoch: 7, assetId: 'TST', amount: '136000' } }).request;
    expect(mint).toEqual(
      recipes.mintEmission({ epoch: 7, assetId: 'TST', amount: parseAmount('136000'), destination: rewardsEngine('TST') }),
    );
    expect(mint.idempotencyKey).toBe('token.emission:TST:7');
  });

  it('refuses what the recipes refuse, and any account a caller names for a burn or a mint', () => {
    const refusesInput = (body: unknown) =>
      expect(() => postRecipeRequest(body)).toThrowError(expect.objectContaining({ code: POST_RECIPE_INPUT_INVALID }));
    refusesInput({ recipe: 'stake', input: { ...STAKE, amount: '0' } });
    refusesInput({ recipe: 'unstake', input: { ...STAKE, tier: 'm6' } });
    refusesInput({ recipe: 'stake', input: { ...STAKE, stakeId: 'stake-1' } });
    refusesInput({ recipe: 'burn', input: { runId: 'r1', assetId: 'IFC', amount: '1', from: rewardsEngine('USDC') } });
    refusesInput({ recipe: 'burn', input: { runId: 'r 1', assetId: 'IFC', amount: '1' } });
    refusesInput({ recipe: 'mintEmission', input: { epoch: 0, assetId: 'IFC', amount: '1', destination: rewardsEngine('USDC') } });
    refusesInput({ recipe: 'mintEmission', input: { epoch: -1, assetId: 'IFC', amount: '1' } });
    refusesInput({ recipe: 'mintEmission', input: { epoch: 0, assetId: 'IFC', amount: '0' } });
  });

  it('svc-token may call the door, and holds a grant for each recipe it names there', () => {
    expect(LEDGER_POST_RECIPE.access.callers).toContain('svc-token');
    const grants = LEDGER_POST_ALLOWLIST['svc-token'] as Record<string, unknown>;
    for (const name of ['stake', 'unstake', 'burn', 'mintEmission', 'rewardPay', 'sweepFeesToRewards']) expect(grants[name]).toBeDefined();
  });
});

describe("postRecipeRequest: svc-campaigns' rewards are the registry's, key and body", () => {
  const CUSTOMER = '33333333-3333-4333-8333-333333333333';
  const CAMPAIGN = '66666666-6666-4666-8666-666666666666';
  const REWARD_KEY = `task:${CAMPAIGN}:${CUSTOMER}:once`;
  const REWARD_ID = `campaign:${CAMPAIGN}:task-${CAMPAIGN}-${CUSTOMER}-once`;
  const LOCK = { rewardKey: REWARD_KEY, userId: CUSTOMER, assetId: 'USDC', amount: '5' };
  const OWE = {
    campaignId: CAMPAIGN,
    rewardId: REWARD_ID,
    userId: CUSTOMER,
    kind: 'reward' as const,
    assetId: 'USDC' as const,
    amount: '5',
    ceiling: { perCampaign: '100', total: '1000' },
    owedSoFar: { campaign: '90', total: '900' },
  };
  const amount = parseAmount('5');

  it('the locked reward recipes are exactly the registry recipes, under the reward key', () => {
    const terms = { ...LOCK, amount };
    for (const [name, build] of [
      ['campaignRewardLock', recipes.campaignRewardLock],
      ['campaignRewardUnlock', recipes.campaignRewardUnlock],
      ['campaignRewardForfeit', recipes.campaignRewardForfeit],
    ] as const) {
      expect(postRecipeRequest({ recipe: name, input: LOCK }).request).toEqual(build(terms));
    }
    expect(postRecipeRequest({ recipe: 'campaignRewardForfeit', input: LOCK }).request.idempotencyKey).toBe(
      `campaigns:forfeit:${REWARD_KEY}`,
    );
  });

  it('the launch path is exactly the registry recipes, under its decision, reward and chain keys', () => {
    const fund = { campaignId: CAMPAIGN, decisionId: 'claim-task-1', assetId: 'USDC' as const, amount: '5' };
    expect(postRecipeRequest({ recipe: 'campaignBudgetFund', input: fund }).request).toEqual(
      recipes.campaignBudgetFund({ ...fund, amount }),
    );
    const owe = postRecipeRequest({ recipe: 'rewardOwe', input: OWE }).request;
    expect(owe).toEqual(
      recipes.rewardOwe({
        ...OWE,
        amount,
        ceiling: { perCampaign: parseAmount('100'), total: parseAmount('1000') },
        owedSoFar: { campaign: parseAmount('90'), total: parseAmount('900') },
      }),
    );
    expect(owe.idempotencyKey).toBe(`campaigns:owe:${REWARD_ID}`);
    const from = { kind: 'treasury-wallet' as const, walletId: 'base:ops' };
    const payOut = {
      rewardId: REWARD_ID,
      from,
      toWallet: `0x${'ab'.repeat(20)}`,
      chainTx: `0x${'cd'.repeat(32)}`,
      assetId: 'USDC' as const,
      amount: '5',
    };
    expect(postRecipeRequest({ recipe: 'rewardPayOut', input: payOut }).request).toEqual(recipes.rewardPayOut({ ...payOut, amount }));
    const reclaim = { campaignId: CAMPAIGN, rewardId: REWARD_ID, caseId: `risk-${CUSTOMER}`, assetId: 'USDC' as const, amount: '5' };
    const reclaimed = postRecipeRequest({ recipe: 'rewardReclaim', input: reclaim }).request;
    expect(reclaimed).toEqual(recipes.rewardReclaim({ ...reclaim, amount }));
    expect(reclaimed.idempotencyKey).toBe(`campaigns:reclaim:${REWARD_ID}`);
  });

  it("Owe refuses with the ceiling's own codes: unset, and past the campaign's or the total", () => {
    const refusesWith = (code: string, input: unknown) =>
      expect(() => postRecipeRequest({ recipe: 'rewardOwe', input })).toThrowError(expect.objectContaining({ code }));
    refusesWith('ledger.reward_ceiling_unset', { ...OWE, ceiling: { perCampaign: null, total: '1000' } });
    refusesWith('ledger.reward_ceiling_exceeded', { ...OWE, ceiling: { perCampaign: '94.99', total: '1000' } });
    refusesWith('ledger.reward_ceiling_exceeded', { ...OWE, ceiling: { perCampaign: '100', total: '904.999999999999999999' } });
    expect(
      postRecipeRequest({ recipe: 'rewardOwe', input: { ...OWE, ceiling: { perCampaign: '95', total: '905' } } }).request.entries,
    ).toHaveLength(2);
  });

  it('refuses what the recipes refuse, and any asset but USDC on the launch path', () => {
    const refusesInput = (body: unknown) =>
      expect(() => postRecipeRequest(body)).toThrowError(expect.objectContaining({ code: POST_RECIPE_INPUT_INVALID }));
    refusesInput({ recipe: 'campaignRewardLock', input: { ...LOCK, amount: '0' } });
    refusesInput({ recipe: 'campaignRewardUnlock', input: { ...LOCK, rewardKey: 'Task:x' } });
    refusesInput({ recipe: 'rewardOwe', input: { ...OWE, assetId: 'USDT' } });
    refusesInput({ recipe: 'rewardOwe', input: { ...OWE, rewardId: `campaign:other:${CUSTOMER}` } });
    refusesInput({ recipe: 'rewardOwe', input: { ...OWE, owedSoFar: { campaign: '901', total: '900' } } });
    refusesInput({
      recipe: 'rewardReclaim',
      input: { campaignId: CAMPAIGN, rewardId: REWARD_ID, caseId: 'a:b', assetId: 'USDC', amount: '5' },
    });
  });

  it('svc-campaigns may call the door, and holds a grant for each recipe it names there', () => {
    expect(LEDGER_POST_RECIPE.access.callers).toContain('svc-campaigns');
    const grants = LEDGER_POST_ALLOWLIST['svc-campaigns'] as Record<string, unknown>;
    for (const name of [
      'rewardPay',
      'sweepFeesToRewards',
      'campaignRewardLock',
      'campaignRewardUnlock',
      'campaignRewardForfeit',
      'campaignBudgetFund',
      'rewardOwe',
      'rewardPayOut',
      'rewardReclaim',
    ]) {
      expect(grants[name]).toBeDefined();
    }
  });
});

describe("postRecipeRequest: svc-p2p's escrow is the registry's, key and body", () => {
  const TRADE = '44444444-4444-4444-8444-444444444444';
  const SELLER = '11111111-1111-4111-8111-111111111111';
  const BUYER = '33333333-3333-4333-8333-333333333333';
  const ESCROW = { tradeId: TRADE, sellerId: SELLER, buyerId: BUYER, assetId: 'USDT', amount: '100' };
  const amount = parseAmount('100');

  it('lock, release and refund are exactly the registry recipes, under the trade key', () => {
    expect(postRecipeRequest({ recipe: 'escrowLock', input: ESCROW }).request).toEqual(recipes.escrowLock({ ...ESCROW, amount }));
    const release = postRecipeRequest({ recipe: 'escrowRelease', input: { ...ESCROW, feeBps: 30 } }).request;
    expect(release).toEqual(recipes.escrowRelease({ ...ESCROW, amount, feeBps: 30 }));
    expect(release.idempotencyKey).toBe(`p2p.escrow.release:${TRADE}`);
    const refund = postRecipeRequest({ recipe: 'escrowRefund', input: { ...ESCROW, resolution: 'seller.cancelled' } }).request;
    expect(refund).toEqual(recipes.escrowRefund({ ...ESCROW, amount, resolution: 'seller.cancelled' }));
    expect(refund.idempotencyKey).toBe(`p2p.escrow.refund:${TRADE}`);
  });

  it('a release with a zero fee books no fee leg, and one whose fee would take everything is refused', () => {
    expect(postRecipeRequest({ recipe: 'escrowRelease', input: { ...ESCROW, feeBps: 0 } }).request.entries).toHaveLength(2);
    expect(() =>
      postRecipeRequest({ recipe: 'escrowRelease', input: { ...ESCROW, amount: '0.000000000000000001', feeBps: 9_999 } }),
    ).toThrowError(expect.objectContaining({ code: POST_RECIPE_INPUT_INVALID }));
  });

  it('refuses what the recipes refuse, a blank fee, and a dispute ruling svc-p2p never sends', () => {
    const refusesInput = (body: unknown) =>
      expect(() => postRecipeRequest(body)).toThrowError(expect.objectContaining({ code: POST_RECIPE_INPUT_INVALID }));
    refusesInput({ recipe: 'escrowLock', input: { ...ESCROW, amount: '0' } });
    refusesInput({ recipe: 'escrowLock', input: { ...ESCROW, tradeId: 'trade-1' } });
    refusesInput({ recipe: 'escrowRelease', input: ESCROW });
    refusesInput({ recipe: 'escrowRelease', input: { ...ESCROW, feeBps: 10_000 } });
    refusesInput({ recipe: 'escrowRefund', input: { ...ESCROW, resolution: 'system:p2p-backstop' } });
    refusesInput({ recipe: 'escrowRefund', input: { ...ESCROW, resolution: ' Timeout ' } });
    refusesInput({ recipe: 'escrowRefund', input: { ...ESCROW, resolution: 'x', ruling: { disputeId: 'd', rulingBy: SELLER } } });
  });

  it('svc-p2p may call the door, and holds a grant for each recipe it names there', () => {
    expect(LEDGER_POST_RECIPE.access.callers).toContain('svc-p2p');
    const grants = LEDGER_POST_ALLOWLIST['svc-p2p'] as Record<string, unknown>;
    for (const name of ['escrowLock', 'escrowRelease', 'escrowRefund']) expect(grants[name]).toBeDefined();
  });
});

describe("postRecipeRequest: svc-market's purchases are the registry's, key and body", () => {
  const PURCHASE = '44444444-4444-4444-8444-444444444444';
  const LISTING = '55555555-5555-4555-8555-555555555555';
  const BUYER = '11111111-1111-4111-8111-111111111111';
  const SELLER = '33333333-3333-4333-8333-333333333333';
  const HELD = { purchaseId: PURCHASE, listingId: LISTING, buyerId: BUYER, assetId: 'USDC' };
  const SALE = { ...HELD, vendorUserId: SELLER, price: '25', commissionBps: 500 };
  const RELEASE = { ...HELD, amount: '25', heldAmount: '25', refundedAmount: '0', vendorUserId: SELLER, commissionBps: 500 };
  const price = parseAmount('25');

  it('a sale, a hold, a refund and a release are exactly the registry recipes, under the purchase key', () => {
    const sale = postRecipeRequest({ recipe: 'marketPurchase', input: SALE }).request;
    expect(sale).toEqual(recipes.marketPurchase({ ...SALE, price }));
    expect(sale.idempotencyKey).toBe(`market.purchase:${PURCHASE}`);
    const hold = postRecipeRequest({ recipe: 'marketPurchaseHold', input: { ...HELD, amount: '25' } }).request;
    expect(hold).toEqual(recipes.marketPurchaseHold({ ...HELD, amount: price }));
    expect(hold.idempotencyKey).toBe(`market:hold:${PURCHASE}`);
    const refund = postRecipeRequest({ recipe: 'marketPurchaseRefund', input: { ...HELD, amount: '25', refundNo: 1 } }).request;
    expect(refund).toEqual(recipes.marketPurchaseRefund({ ...HELD, amount: price, refundNo: 1 }));
    expect(refund.idempotencyKey).toBe(`market:refund:${PURCHASE}:1`);
    const release = postRecipeRequest({ recipe: 'marketPurchaseRelease', input: RELEASE }).request;
    expect(release).toEqual(recipes.marketPurchaseRelease({ ...RELEASE, amount: price, heldAmount: price, refundedAmount: 0n }));
    expect(release.idempotencyKey).toBe(`market:release:${PURCHASE}`);
  });

  it('a zero commission books no house leg', () => {
    expect(postRecipeRequest({ recipe: 'marketPurchase', input: { ...SALE, commissionBps: 0 } }).request.entries).toHaveLength(2);
    expect(postRecipeRequest({ recipe: 'marketPurchaseRelease', input: { ...RELEASE, commissionBps: 0 } }).request.entries).toHaveLength(2);
  });

  it('refuses what the recipes refuse, and a blank commission', () => {
    const refusesInput = (body: unknown) =>
      expect(() => postRecipeRequest(body)).toThrowError(expect.objectContaining({ code: POST_RECIPE_INPUT_INVALID }));
    refusesInput({ recipe: 'marketPurchase', input: { ...SALE, price: '0' } });
    refusesInput({ recipe: 'marketPurchase', input: { ...SALE, vendorUserId: BUYER } });
    refusesInput({ recipe: 'marketPurchase', input: { ...SALE, commissionBps: undefined } });
    refusesInput({ recipe: 'marketPurchase', input: { ...SALE, commissionBps: 10_000 } });
    refusesInput({ recipe: 'marketPurchaseHold', input: { ...HELD, amount: '0' } });
    refusesInput({ recipe: 'marketPurchaseHold', input: { ...HELD, purchaseId: 'purchase-1', amount: '1' } });
    refusesInput({ recipe: 'marketPurchaseRefund', input: { ...HELD, amount: '1', refundNo: 0 } });
    refusesInput({ recipe: 'marketPurchaseRelease', input: { ...RELEASE, amount: '24' } });
    refusesInput({ recipe: 'marketPurchaseRelease', input: { ...RELEASE, vendorUserId: BUYER } });
  });

  it('svc-market may call the door, and holds a grant for each recipe it names there', () => {
    expect(LEDGER_POST_RECIPE.access.callers).toContain('svc-market');
    const grants = LEDGER_POST_ALLOWLIST['svc-market'] as Record<string, unknown>;
    for (const name of ['marketPurchase', 'marketPurchaseHold', 'marketPurchaseRefund', 'marketPurchaseRelease']) {
      expect(grants[name]).toBeDefined();
    }
  });
});

describe("postRecipeRequest: svc-trade's builder fees and own-funds sweep are the registry's, key and body", () => {
  const USER = '11111111-1111-4111-8111-111111111111';
  const ACCOUNT = `0x${'aa'.repeat(20)}/0x${'bb'.repeat(20)}`;
  const EARN = { venueId: 'test-venue-sim', venueAccount: ACCOUNT, fillId: '9001', assetId: 'USDC', amount: '0.25', userId: USER };
  const CLAIM = { venueId: 'test-venue-sim', claimId: 'claim-1', assetId: 'USDC', amount: '0.65' };
  const TX = `0x${'cd'.repeat(32)}`;
  const MOVE = {
    from: { kind: 'venue-builder-account', venueId: 'test-venue-sim' },
    to: { kind: 'treasury-wallet', walletId: 'base:ops' },
    assetId: 'USDC',
    amount: '9.5',
    reference: TX,
  } as const;
  const COSTS = [
    { kind: 'venue-withdrawal-fee', paidTo: 'test-venue-sim', amount: '1' },
    { kind: 'network-fee', paidTo: 'arbitrum', amount: '0.01' },
  ] as const;

  it('an earned fee, a collected claim and a sweep are exactly the registry recipes, under their keys', () => {
    const earn = postRecipeRequest({ recipe: 'builderFeeEarn', input: EARN }).request;
    expect(earn).toEqual(recipes.builderFeeEarn({ ...EARN, amount: parseAmount('0.25') }));
    expect(earn.idempotencyKey).toBe(`builder-fee:test-venue-sim:${ACCOUNT}:9001`);
    const claim = postRecipeRequest({ recipe: 'builderFeeReceive', input: CLAIM }).request;
    expect(claim).toEqual(recipes.builderFeeReceive({ ...CLAIM, amount: parseAmount('0.65') }));
    expect(claim.idempotencyKey).toBe('builder-fee-payout:test-venue-sim:claim-1');
    const bare = postRecipeRequest({ recipe: 'ownFundsMove', input: MOVE }).request;
    expect(bare).toEqual(recipes.ownFundsMove({ ...MOVE, amount: parseAmount('9.5') }));
    expect(bare.idempotencyKey).toBe(`own-funds-move:venue-builder-account:test-venue-sim:USDC:${TX}`);
    const costed = postRecipeRequest({ recipe: 'ownFundsMove', input: { ...MOVE, costs: COSTS } }).request;
    expect(costed).toEqual(
      recipes.ownFundsMove({ ...MOVE, amount: parseAmount('9.5'), costs: COSTS.map((c) => ({ ...c, amount: parseAmount(c.amount) })) }),
    );
    // The source comes down by what arrived and both costs.
    expect(costed.entries[0]).toMatchObject({ direction: 'debit', amount: parseAmount('10.51') });
    // An empty cost list books what no list books.
    expect(postRecipeRequest({ recipe: 'ownFundsMove', input: { ...MOVE, costs: [] } }).request).toEqual(bare);
  });

  it('refuses what the recipes refuse', () => {
    refusesInput({ recipe: 'builderFeeEarn', input: { ...EARN, amount: '0' } });
    refusesInput({ recipe: 'builderFeeEarn', input: { ...EARN, fillId: 'a:b' } });
    refusesInput({ recipe: 'builderFeeEarn', input: { ...EARN, venueId: 'Sim' } });
    refusesInput({ recipe: 'builderFeeEarn', input: { ...EARN, userId: '' } });
    refusesInput({ recipe: 'builderFeeEarn', input: { ...EARN, assetId: ' USDC' } });
    refusesInput({ recipe: 'builderFeeReceive', input: { ...CLAIM, amount: '0' } });
    refusesInput({ recipe: 'builderFeeReceive', input: { ...CLAIM, claimId: 'claim 1' } });
    refusesInput({ recipe: 'ownFundsMove', input: { ...MOVE, amount: '0' } });
    refusesInput({ recipe: 'ownFundsMove', input: { ...MOVE, to: { kind: 'venue-builder-account', venueId: 'test-venue-sim' } } });
    refusesInput({ recipe: 'ownFundsMove', input: { ...MOVE, costs: [COSTS[0], COSTS[0]] } });
    refusesInput({ recipe: 'ownFundsMove', input: { ...MOVE, costs: [{ ...COSTS[1], amount: '0' }] } });
    refusesInput({ recipe: 'ownFundsMove', input: { ...MOVE, reference: 'two words' } });
  });

  it('svc-trade may call the door, and holds a grant for each recipe it names there', () => {
    expect(LEDGER_POST_RECIPE.access.callers).toContain('svc-trade');
    const grants = LEDGER_POST_ALLOWLIST['svc-trade'] as Record<string, unknown>;
    for (const name of ['builderFeeEarn', 'builderFeeReceive', 'ownFundsMove']) expect(grants[name]).toBeDefined();
  });
});

describe("postRecipeRequest: svc-trade's copy fee share is the registry's, key and body", () => {
  const LEAD = 'abcdef22-2222-4222-8222-222222222222';
  const FUND = { venueId: 'test-venue-sim', claimId: 'claim-1', assetId: 'USDC', claimAmount: '0.65', amount: '0.13' };
  const OWE = {
    venueId: 'test-venue-sim',
    venueAccount: `0x${'aa'.repeat(20)}/0x${'bb'.repeat(20)}`,
    fillId: '9001',
    recipient: { kind: 'lead-trader', userId: LEAD },
    assetId: 'USDC',
    feeEarned: '0.25',
    rate: { bps: 2000 },
    amount: '0.05',
    sharedSoFarOnFill: '0',
  } as const;
  const SWEEP = { windowId: 'copy-fee:fill-1', sourceModule: 'trade', assetId: 'USDT', amount: '0.5' };
  const PAY = {
    rewardId: `copy-leader-share:fill-1:${LEAD}`,
    userId: LEAD,
    assetId: 'USDT',
    amount: '0.5',
    reason: 'trade.copy.fee_share',
  };
  const refusesWith = (code: string, call: unknown) =>
    expect(() => postRecipeRequest(call)).toThrowError(expect.objectContaining({ code }));

  it('a set-aside, an owed share, and the protocol-fee sweep and pay are exactly the registry recipes, under their keys', () => {
    const fund = postRecipeRequest({ recipe: 'feeShareBudgetFund', input: FUND }).request;
    expect(fund).toEqual(recipes.feeShareBudgetFund({ ...FUND, claimAmount: parseAmount('0.65'), amount: parseAmount('0.13') }));
    expect(fund.idempotencyKey).toBe('fee-share:budget-fund:test-venue-sim:claim-1');
    const owe = postRecipeRequest({ recipe: 'feeShareOwe', input: OWE }).request;
    expect(owe).toEqual(
      recipes.feeShareOwe({
        ...OWE,
        feeEarned: parseAmount('0.25'),
        amount: parseAmount('0.05'),
        sharedSoFarOnFill: 0n,
      }),
    );
    expect(owe.idempotencyKey).toBe(`fee-share:builder-fee:test-venue-sim:${OWE.venueAccount}:9001:lead-trader:${LEAD}`);
    const sweep = postRecipeRequest({ recipe: 'sweepFeesToRewards', input: SWEEP }).request;
    expect(sweep).toEqual(recipes.sweepFeesToRewards({ ...SWEEP, amount: parseAmount('0.5') }));
    expect(sweep.idempotencyKey).toBe('token.fee.sweep:copy-fee:fill-1:trade:USDT');
    const pay = postRecipeRequest({ recipe: 'rewardPay', input: PAY }).request;
    expect(pay).toEqual(recipes.rewardPay({ ...PAY, amount: parseAmount('0.5') }));
    expect(pay.idempotencyKey).toBe(`reward:copy-leader-share:fill-1:${LEAD}`);
  });

  it("refuses with the fee share's own codes, and books at the exact edge", () => {
    refusesWith('ledger.fee_share_over_claim', { recipe: 'feeShareBudgetFund', input: { ...FUND, amount: '0.650000000000000001' } });
    expect(postRecipeRequest({ recipe: 'feeShareBudgetFund', input: { ...FUND, amount: '0.65' } }).request.entries).toHaveLength(2);
    refusesWith('ledger.fee_share_rate_unset', { recipe: 'feeShareOwe', input: { ...OWE, rate: { bps: null } } });
    // 20% of 0.25 is 0.05: one unit more is past the rate.
    refusesWith('ledger.fee_share_exceeded', { recipe: 'feeShareOwe', input: { ...OWE, amount: '0.050000000000000001' } });
    // Shares on one fill may not pass its fee.
    refusesWith('ledger.fee_share_exceeded', { recipe: 'feeShareOwe', input: { ...OWE, sharedSoFarOnFill: '0.200000000000000001' } });
    expect(postRecipeRequest({ recipe: 'feeShareOwe', input: { ...OWE, sharedSoFarOnFill: '0.2' } }).request.entries).toHaveLength(2);
  });

  it("refuses what the recipes refuse as the caller's inputs", () => {
    refusesInput({ recipe: 'feeShareBudgetFund', input: { ...FUND, amount: '0' } });
    refusesInput({ recipe: 'feeShareBudgetFund', input: { ...FUND, claimAmount: '0' } });
    refusesInput({ recipe: 'feeShareBudgetFund', input: { ...FUND, claimId: 'a:b' } });
    refusesInput({ recipe: 'feeShareBudgetFund', input: { ...FUND, venueId: 'Sim' } });
    refusesInput({ recipe: 'feeShareOwe', input: { ...OWE, amount: '0' } });
    refusesInput({ recipe: 'feeShareOwe', input: { ...OWE, feeEarned: '0' } });
    refusesInput({ recipe: 'feeShareOwe', input: { ...OWE, rate: { bps: 10_001 } } });
    refusesInput({ recipe: 'feeShareOwe', input: { ...OWE, rate: { bps: 1.5 } } });
    refusesInput({ recipe: 'feeShareOwe', input: { ...OWE, recipient: { kind: 'follower', userId: LEAD } } });
    refusesInput({ recipe: 'feeShareOwe', input: { ...OWE, recipient: { kind: 'lead-trader', userId: LEAD.toUpperCase() } } });
    refusesInput({ recipe: 'feeShareOwe', input: { ...OWE, fillId: 'a b' } });
    // The key `fee-share:builder-fee:<venue>:<account>:<fill>:lead-trader:<user>` must fit the ledger's 200.
    refusesInput({ recipe: 'feeShareOwe', input: { ...OWE, venueAccount: 'a'.repeat(128) } });
  });

  it('svc-trade holds a grant for each copy fee-share recipe it names on the door', () => {
    const grants = LEDGER_POST_ALLOWLIST['svc-trade'] as Record<string, unknown>;
    for (const name of ['feeShareBudgetFund', 'feeShareOwe', 'sweepFeesToRewards', 'rewardPay']) expect(grants[name]).toBeDefined();
  });
});

describe("postRecipeRequest: svc-trade's house-maker quotes are the registry's, key and body", () => {
  const TAKER = 'abcdef22-2222-4222-8222-222222222222';
  const ORDER = '0a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d';
  const MM_ORDER = '1a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d';
  const FILL_ID = '2a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d';
  const HOLD = { orderId: ORDER, userId: TAKER, assetId: 'USDT', amount: '100' };
  const MM_HOLD = { orderId: MM_ORDER, assetId: 'BTC', amount: '0.001' };
  const FILL = {
    fillId: FILL_ID,
    takerId: TAKER,
    makerOrderId: MM_ORDER,
    takerOrderId: ORDER,
    baseAsset: 'BTC',
    quoteAsset: 'USDT',
    qty: '0.001',
    quoteAmount: '100',
    takerSide: 'buy',
    makerFeeBps: 0,
    takerFeeBps: 0,
  } as const;
  const asFill = (
    f: Omit<typeof FILL, 'takerSide' | 'makerFeeBps' | 'takerFeeBps'> & {
      takerSide: 'buy' | 'sell';
      makerFeeBps: number;
      takerFeeBps: number;
    },
  ) => ({
    ...f,
    qty: parseAmount(f.qty),
    quoteAmount: parseAmount(f.quoteAmount),
  });

  it('a customer hold and its release, a house hold and its release and the house-maker fill are exactly the registry recipes, under their keys', () => {
    const hold = postRecipeRequest({ recipe: 'orderHold', input: HOLD }).request;
    expect(hold).toEqual(recipes.orderHold({ ...HOLD, amount: parseAmount('100') }));
    expect(hold.idempotencyKey).toBe(`order.hold:${ORDER}`);
    const holdRelease = postRecipeRequest({ recipe: 'orderHoldRelease', input: { ...HOLD, sequence: 0 } }).request;
    expect(holdRelease).toEqual(recipes.orderHoldRelease({ ...HOLD, amount: parseAmount('100') }));
    expect(holdRelease.idempotencyKey).toBe(`order.release:${ORDER}:0`);
    const mmHold = postRecipeRequest({ recipe: 'marketMakerOrderHold', input: MM_HOLD }).request;
    expect(mmHold).toEqual(recipes.marketMakerOrderHold({ ...MM_HOLD, amount: parseAmount('0.001') }));
    expect(mmHold.idempotencyKey).toBe(`order.hold.mm:${MM_ORDER}`);
    const release = postRecipeRequest({ recipe: 'marketMakerOrderHoldRelease', input: { ...MM_HOLD, sequence: 0 } }).request;
    expect(release).toEqual(recipes.marketMakerOrderHoldRelease({ ...MM_HOLD, amount: parseAmount('0.001') }));
    expect(release.idempotencyKey).toBe(`order.release.mm:${MM_ORDER}:0`);
    expect(postRecipeRequest({ recipe: 'marketMakerOrderHoldRelease', input: { ...MM_HOLD, sequence: 3 } }).request.idempotencyKey).toBe(
      `order.release.mm:${MM_ORDER}:3`,
    );
    const fill = postRecipeRequest({ recipe: 'marketMakerMakerFill', input: FILL }).request;
    expect(fill).toEqual(recipes.marketMakerMakerFill(asFill(FILL)));
    expect(fill.idempotencyKey).toBe(`trade.fill.mm-maker:${FILL_ID}`);
    const convert = postRecipeRequest({ recipe: 'marketMakerMakerFill', input: { ...FILL, product: 'convert' } }).request;
    expect(convert).toEqual(recipes.marketMakerMakerFill({ ...asFill(FILL), product: 'convert' }));
    expect(convert.meta).toMatchObject({ product: 'convert' });
  });

  it('a fill books its fees to trade, rounded up, and none at zero bps', () => {
    const sell = { ...FILL, takerSide: 'sell', makerFeeBps: 10, takerFeeBps: 25 } as const;
    const fill = postRecipeRequest({ recipe: 'marketMakerMakerFill', input: sell }).request;
    expect(fill).toEqual(recipes.marketMakerMakerFill(asFill(sell)));
    expect(fill.entries).toHaveLength(6);
    expect(postRecipeRequest({ recipe: 'marketMakerMakerFill', input: FILL }).request.entries).toHaveLength(4);
    // A fee that would take the whole side is refused, never booked as a zero leg.
    refusesInput({ recipe: 'marketMakerMakerFill', input: { ...FILL, qty: '0.000000000000000001', takerFeeBps: 9_999 } });
  });

  it("refuses what the recipes refuse as the caller's inputs", () => {
    refusesInput({ recipe: 'orderHold', input: { ...HOLD, amount: '0' } });
    refusesInput({ recipe: 'orderHold', input: { ...HOLD, orderId: 'order-1' } });
    refusesInput({ recipe: 'orderHold', input: { ...HOLD, userId: TAKER.toUpperCase() } });
    refusesInput({ recipe: 'orderHoldRelease', input: HOLD });
    refusesInput({ recipe: 'orderHoldRelease', input: { ...HOLD, sequence: -1 } });
    refusesInput({ recipe: 'orderHoldRelease', input: { ...HOLD, amount: '0', sequence: 0 } });
    refusesInput({ recipe: 'marketMakerOrderHold', input: { ...MM_HOLD, amount: '0' } });
    refusesInput({ recipe: 'marketMakerOrderHold', input: { ...MM_HOLD, assetId: 'B TC' } });
    refusesInput({ recipe: 'marketMakerOrderHoldRelease', input: MM_HOLD });
    refusesInput({ recipe: 'marketMakerOrderHoldRelease', input: { ...MM_HOLD, sequence: -1 } });
    refusesInput({ recipe: 'marketMakerOrderHoldRelease', input: { ...MM_HOLD, amount: '0', sequence: 0 } });
    refusesInput({ recipe: 'marketMakerMakerFill', input: { ...FILL, qty: '0' } });
    refusesInput({ recipe: 'marketMakerMakerFill', input: { ...FILL, quoteAmount: '0' } });
    refusesInput({ recipe: 'marketMakerMakerFill', input: { ...FILL, takerFeeBps: 10_000 } });
    refusesInput({ recipe: 'marketMakerMakerFill', input: { ...FILL, makerFeeBps: 1.5 } });
    refusesInput({ recipe: 'marketMakerMakerFill', input: { ...FILL, takerSide: 'long' } });
    refusesInput({ recipe: 'marketMakerMakerFill', input: { ...FILL, product: 'otc' } });
  });

  it('svc-trade holds a grant for each house-maker recipe it names on the door', () => {
    const grants = LEDGER_POST_ALLOWLIST['svc-trade'] as Record<string, unknown>;
    for (const name of ['orderHold', 'orderHoldRelease', 'marketMakerOrderHold', 'marketMakerOrderHoldRelease', 'marketMakerMakerFill']) {
      expect(grants[name]).toBeDefined();
    }
  });
});

describe("postRecipeRequest: svc-trade's futures insurance top-up is the registry's", () => {
  const TOPUP = { topupId: 'ops-topup-1', assetId: 'USDT', amount: '250' };

  it("is exactly the registry recipe, under the operator's request id", () => {
    const topup = postRecipeRequest({ recipe: 'futuresInsuranceTopup', input: TOPUP }).request;
    expect(topup).toEqual(recipes.futuresInsuranceTopup({ ...TOPUP, amount: parseAmount('250') }));
    expect(topup.idempotencyKey).toBe('futures.insurance.topup:ops-topup-1');
  });

  it('refuses a zero amount, an id with a space or past 128, and an asset the ledger cannot name', () => {
    refusesInput({ recipe: 'futuresInsuranceTopup', input: { ...TOPUP, amount: '0' } });
    refusesInput({ recipe: 'futuresInsuranceTopup', input: { ...TOPUP, topupId: 'ops topup' } });
    refusesInput({ recipe: 'futuresInsuranceTopup', input: { ...TOPUP, topupId: 't'.repeat(129) } });
    refusesInput({ recipe: 'futuresInsuranceTopup', input: { ...TOPUP, assetId: 'U'.repeat(17) } });
  });

  it('svc-trade holds the grant for it', () => {
    expect((LEDGER_POST_ALLOWLIST['svc-trade'] as Record<string, unknown>).futuresInsuranceTopup).toBeDefined();
  });
});

describe("postRecipeRequest: svc-trade's futures payout is the registry's", () => {
  const PROFIT = {
    profitId: 'fill:0a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d:profit',
    positionId: '3a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d',
    userId: '11111111-1111-4111-8111-111111111111',
    assetId: 'USDT',
    amount: '42.5',
  };

  it('is exactly the registry recipe, under the profit id', () => {
    const profit = postRecipeRequest({ recipe: 'futuresRealizeProfit', input: PROFIT }).request;
    expect(profit).toEqual(recipes.futuresRealizeProfit({ ...PROFIT, amount: parseAmount('42.5') }));
    expect(profit.idempotencyKey).toBe('futures.profit:fill:0a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d:profit');
  });

  it('refuses a zero amount, a user that is not a UUID, an id with a space or past its length', () => {
    refusesInput({ recipe: 'futuresRealizeProfit', input: { ...PROFIT, amount: '0' } });
    refusesInput({ recipe: 'futuresRealizeProfit', input: { ...PROFIT, userId: 'u1' } });
    refusesInput({ recipe: 'futuresRealizeProfit', input: { ...PROFIT, profitId: 'a b:profit' } });
    refusesInput({ recipe: 'futuresRealizeProfit', input: { ...PROFIT, profitId: 'p'.repeat(186) } });
    refusesInput({ recipe: 'futuresRealizeProfit', input: { ...PROFIT, positionId: 'p'.repeat(129) } });
  });

  it('the longest profit id still fits the ledger key', () => {
    const profit = postRecipeRequest({ recipe: 'futuresRealizeProfit', input: { ...PROFIT, profitId: 'p'.repeat(185) } }).request;
    expect(profit.idempotencyKey.length).toBe(200);
  });

  it('svc-trade holds the grant for it', () => {
    expect((LEDGER_POST_ALLOWLIST['svc-trade'] as Record<string, unknown>).futuresRealizeProfit).toBeDefined();
  });
});

describe("postRecipeRequest: svc-trade's futures close legs are the registry's", () => {
  const POSITION = '3a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d';
  const ROOT = `fill:BTC-PERP:7:${POSITION}`;
  const LOSS = {
    lossId: `${ROOT}:loss`,
    positionId: POSITION,
    userId: '11111111-1111-4111-8111-111111111111',
    assetId: 'USDT',
    fromMargin: '10',
    fromInsurance: '2.5',
  };
  const RELEASE = {
    releaseId: `${ROOT}:release`,
    positionId: POSITION,
    userId: '11111111-1111-4111-8111-111111111111',
    assetId: 'USDT',
    amount: '30',
    fee: '0.25',
  };

  it('the loss is exactly the registry recipe, under the loss id', () => {
    const loss = postRecipeRequest({ recipe: 'futuresRealizeLoss', input: LOSS }).request;
    expect(loss).toEqual(recipes.futuresRealizeLoss({ ...LOSS, fromMargin: parseAmount('10'), fromInsurance: parseAmount('2.5') }));
    expect(loss.idempotencyKey).toBe(`futures.loss:${ROOT}:loss`);
  });

  it('the release is exactly the registry recipe, under the release id, with and without a fee', () => {
    const release = postRecipeRequest({ recipe: 'futuresMarginRelease', input: RELEASE }).request;
    expect(release).toEqual(recipes.futuresMarginRelease({ ...RELEASE, amount: parseAmount('30'), fee: parseAmount('0.25') }));
    expect(release.idempotencyKey).toBe(`futures.margin.release:${POSITION}:${ROOT}:release`);
    const { fee: _fee, releaseId: _root, ...noFee } = RELEASE;
    const plain = postRecipeRequest({ recipe: 'futuresMarginRelease', input: { ...noFee, releaseId: '2' } }).request;
    expect(plain).toEqual(recipes.futuresMarginRelease({ ...noFee, amount: parseAmount('30'), sequence: 2 }));
  });

  it('refuses a zero loss, a zero release with no fee, a user that is not a UUID, or an id with a space or past its length', () => {
    refusesInput({ recipe: 'futuresRealizeLoss', input: { ...LOSS, fromMargin: '0', fromInsurance: '0' } });
    refusesInput({ recipe: 'futuresRealizeLoss', input: { ...LOSS, userId: 'u1' } });
    refusesInput({ recipe: 'futuresRealizeLoss', input: { ...LOSS, lossId: 'a b:loss' } });
    refusesInput({ recipe: 'futuresRealizeLoss', input: { ...LOSS, lossId: 'l'.repeat(188) } });
    refusesInput({ recipe: 'futuresMarginRelease', input: { ...RELEASE, amount: '0', fee: '0' } });
    refusesInput({ recipe: 'futuresMarginRelease', input: { ...RELEASE, userId: 'u1' } });
    refusesInput({ recipe: 'futuresMarginRelease', input: { ...RELEASE, releaseId: 'r'.repeat(113) } });
    refusesInput({ recipe: 'futuresMarginRelease', input: { ...RELEASE, positionId: 'p'.repeat(65) } });
  });

  it('the longest ids still fit the ledger key', () => {
    const loss = postRecipeRequest({ recipe: 'futuresRealizeLoss', input: { ...LOSS, lossId: 'l'.repeat(187) } }).request;
    expect(loss.idempotencyKey.length).toBe(200);
    const release = postRecipeRequest({
      recipe: 'futuresMarginRelease',
      input: { ...RELEASE, releaseId: 'r'.repeat(112), positionId: 'p'.repeat(64) },
    }).request;
    expect(release.idempotencyKey.length).toBe(200);
  });

  it('svc-trade holds the grant for both', () => {
    const grants = LEDGER_POST_ALLOWLIST['svc-trade'] as Record<string, unknown>;
    expect(grants.futuresRealizeLoss).toBeDefined();
    expect(grants.futuresMarginRelease).toBeDefined();
  });
});

describe("postRecipeRequest: svc-trade's futures margin is the registry's", () => {
  const POSITION = '3a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d';
  const ORDER = '4a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d';
  const USER = '11111111-1111-4111-8111-111111111111';
  const LOCK = { positionId: POSITION, userId: USER, assetId: 'USDT', amount: '40' };
  const HOLD = { orderId: ORDER, userId: USER, assetId: 'USDT', amount: '41' };
  const APPLY = { ...HOLD, amount: '40', positionId: POSITION, fillId: `${ORDER}:7:${POSITION}`, fee: '0.25' };

  it('the lock and each top-up are exactly the registry recipes, under their keys', () => {
    const lock = postRecipeRequest({ recipe: 'futuresMarginLock', input: LOCK }).request;
    expect(lock).toEqual(recipes.futuresMarginLock({ ...LOCK, amount: parseAmount('40') }));
    expect(lock.idempotencyKey).toBe(`futures.margin.lock:${POSITION}`);
    const add = postRecipeRequest({ recipe: 'futuresMarginAdd', input: { ...LOCK, amount: '5', sequence: 2 } }).request;
    expect(add).toEqual(recipes.futuresMarginAdd({ ...LOCK, amount: parseAmount('5'), sequence: 2 }));
    expect(add.idempotencyKey).toBe(`futures.margin.add:${POSITION}:2`);
  });

  it("the order's hold, release and fill are exactly the registry recipes, under their keys, with and without a fee", () => {
    const hold = postRecipeRequest({ recipe: 'futuresOrderMarginHold', input: HOLD }).request;
    expect(hold).toEqual(recipes.futuresOrderMarginHold({ ...HOLD, amount: parseAmount('41') }));
    expect(hold.idempotencyKey).toBe(`futures.order.margin.hold:${ORDER}`);
    const release = postRecipeRequest({ recipe: 'futuresOrderMarginRelease', input: { ...HOLD, amount: '1', sequence: 0 } }).request;
    expect(release).toEqual(recipes.futuresOrderMarginRelease({ ...HOLD, amount: parseAmount('1'), sequence: 0 }));
    expect(release.idempotencyKey).toBe(`futures.order.margin.release:${ORDER}:0`);
    const apply = postRecipeRequest({ recipe: 'futuresOrderMarginApply', input: APPLY }).request;
    expect(apply).toEqual(recipes.futuresOrderMarginApply({ ...APPLY, amount: parseAmount('40'), fee: parseAmount('0.25') }));
    expect(apply.idempotencyKey).toBe(`futures.fill:${ORDER}:7:${POSITION}`);
    const { fee: _fee, ...noFee } = APPLY;
    const plain = postRecipeRequest({ recipe: 'futuresOrderMarginApply', input: noFee }).request;
    expect(plain).toEqual(recipes.futuresOrderMarginApply({ ...noFee, amount: parseAmount('40') }));
  });

  it('refuses a zero amount, a top-up sequence below 1, a user or order that is not a UUID, or an id with a space or past its length', () => {
    refusesInput({ recipe: 'futuresMarginLock', input: { ...LOCK, amount: '0' } });
    refusesInput({ recipe: 'futuresMarginLock', input: { ...LOCK, userId: 'u1' } });
    refusesInput({ recipe: 'futuresMarginLock', input: { ...LOCK, positionId: 'p'.repeat(129) } });
    refusesInput({ recipe: 'futuresMarginAdd', input: { ...LOCK, sequence: 0 } });
    refusesInput({ recipe: 'futuresOrderMarginHold', input: { ...HOLD, orderId: 'order-1' } });
    refusesInput({ recipe: 'futuresOrderMarginRelease', input: { ...HOLD, amount: '0', sequence: 0 } });
    refusesInput({ recipe: 'futuresOrderMarginApply', input: { ...APPLY, amount: '0' } });
    refusesInput({ recipe: 'futuresOrderMarginApply', input: { ...APPLY, fillId: 'a b' } });
    refusesInput({ recipe: 'futuresOrderMarginApply', input: { ...APPLY, fillId: 'f'.repeat(188) } });
  });

  it('the longest fill id still fits the ledger key', () => {
    const apply = postRecipeRequest({ recipe: 'futuresOrderMarginApply', input: { ...APPLY, fillId: 'f'.repeat(187) } }).request;
    expect(apply.idempotencyKey.length).toBe(200);
  });

  it('svc-trade holds the grant for all five', () => {
    const grants = LEDGER_POST_ALLOWLIST['svc-trade'] as Record<string, unknown>;
    for (const name of [
      'futuresMarginLock',
      'futuresMarginAdd',
      'futuresOrderMarginHold',
      'futuresOrderMarginRelease',
      'futuresOrderMarginApply',
    ]) {
      expect(grants[name]).toBeDefined();
    }
  });
});

describe("postRecipeRequest: svc-trade's funding is the registry's", () => {
  const PAYER_POSITION = '3a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d';
  const PAYEE_POSITION = '5b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e';
  const FUNDING = {
    fundingId: `BTC-PERP:2026-09-03T00:00:00.000Z:${PAYER_POSITION}:${PAYEE_POSITION}`,
    payerUserId: '11111111-1111-4111-8111-111111111111',
    payerPositionId: PAYER_POSITION,
    payeeUserId: '22222222-2222-4222-8222-222222222222',
    payeePositionId: PAYEE_POSITION,
    assetId: 'USDT',
    amount: '2.5',
  };

  it('a period payment is exactly the registry recipe, under its key', () => {
    const pay = postRecipeRequest({ recipe: 'futuresFundingPay', input: FUNDING }).request;
    expect(pay).toEqual(recipes.futuresFundingPay({ ...FUNDING, amount: parseAmount('2.5') }));
    expect(pay.idempotencyKey).toBe(`futures.funding:${FUNDING.fundingId}`);
  });

  it('refuses a zero amount, a user that is not a UUID, or an id with a space or past its length', () => {
    refusesInput({ recipe: 'futuresFundingPay', input: { ...FUNDING, amount: '0' } });
    refusesInput({ recipe: 'futuresFundingPay', input: { ...FUNDING, payerUserId: 'u1' } });
    refusesInput({ recipe: 'futuresFundingPay', input: { ...FUNDING, payeeUserId: 'u2' } });
    refusesInput({ recipe: 'futuresFundingPay', input: { ...FUNDING, payeePositionId: 'p'.repeat(129) } });
    refusesInput({ recipe: 'futuresFundingPay', input: { ...FUNDING, fundingId: 'a b' } });
    refusesInput({ recipe: 'futuresFundingPay', input: { ...FUNDING, fundingId: 'f'.repeat(185) } });
  });

  it('the longest funding id still fits the ledger key', () => {
    const pay = postRecipeRequest({ recipe: 'futuresFundingPay', input: { ...FUNDING, fundingId: 'f'.repeat(184) } }).request;
    expect(pay.idempotencyKey.length).toBe(200);
  });

  it('svc-trade holds the grant', () => {
    expect((LEDGER_POST_ALLOWLIST['svc-trade'] as Record<string, unknown>).futuresFundingPay).toBeDefined();
  });
});

describe("postRecipeRequest: svc-trade's spot holds, and a call's attribution", () => {
  const ORDER = '0a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d';
  const SESSION = '6c6d6e6f-7071-4273-8475-767778797a7b';
  const HOLD = { orderId: ORDER, userId: USER, assetId: 'USDT', amount: '100' };
  const BUYBACK = { orderId: ORDER, quoteAsset: 'USDT', amount: '100' };

  it('the buyback hold and its release are exactly the registry recipes, under their keys', () => {
    const hold = postRecipeRequest({ recipe: 'buybackOrderHold', input: BUYBACK }).request;
    expect(hold).toEqual(recipes.buybackOrderHold({ ...BUYBACK, amount: parseAmount('100') }));
    expect(hold.idempotencyKey).toBe(`order.hold.buyback:${ORDER}`);
    const release = postRecipeRequest({ recipe: 'buybackOrderHoldRelease', input: { ...BUYBACK, amount: '2.5', sequence: 0 } }).request;
    expect(release).toEqual(recipes.buybackOrderHoldRelease({ ...BUYBACK, amount: parseAmount('2.5'), sequence: 0 }));
    expect(release.idempotencyKey).toBe(`order.release.buyback:${ORDER}:0`);
  });

  it('the buyback refuses a zero amount, an order id that is not a UUID, a spaced asset or a missing sequence', () => {
    refusesInput({ recipe: 'buybackOrderHold', input: { ...BUYBACK, amount: '0' } });
    refusesInput({ recipe: 'buybackOrderHold', input: { ...BUYBACK, orderId: 'order-1' } });
    refusesInput({ recipe: 'buybackOrderHold', input: { ...BUYBACK, quoteAsset: ' USDT' } });
    refusesInput({ recipe: 'buybackOrderHoldRelease', input: BUYBACK });
  });

  it('an attribution is the stamp svc-trade put on a post it built: both ids in the meta, after the recipe’s own, nothing else changed', () => {
    const plain = recipes.orderHold({ ...HOLD, amount: parseAmount('100') });
    for (const attribution of [
      { sessionId: SESSION, apiKeyId: null },
      { sessionId: null, apiKeyId: 'house-buyback' },
      { sessionId: SESSION, apiKeyId: 'k1' },
    ]) {
      const { request } = postRecipeRequest({ recipe: 'orderHold', input: HOLD, attribution });
      expect(request).toEqual({ ...plain, meta: { ...plain.meta, ...attribution } });
      expect(Object.keys(request.meta ?? {})).toEqual(['orderId', 'sessionId', 'apiKeyId']);
    }
    expect(postRecipeRequest({ recipe: 'orderHold', input: HOLD }).request).toEqual(plain);
  });

  it('refuses an attribution that names neither id, misses one, or holds an empty, spaced or overlong id', () => {
    for (const attribution of [
      { sessionId: null, apiKeyId: null },
      { sessionId: SESSION },
      { sessionId: '', apiKeyId: 'k1' },
      { sessionId: ' x', apiKeyId: null },
      { sessionId: null, apiKeyId: 'k'.repeat(257) },
      { sessionId: SESSION, apiKeyId: null, extra: 1 },
      null,
    ]) {
      refusesInput({ recipe: 'orderHold', input: HOLD, attribution });
    }
  });

  it('svc-trade holds both buyback grants', () => {
    const grants = LEDGER_POST_ALLOWLIST['svc-trade'] as Record<string, unknown>;
    expect(grants.buybackOrderHold).toBeDefined();
    expect(grants.buybackOrderHoldRelease).toBeDefined();
  });
});

describe("postRecipeRequest: svc-trade's spot fills, and a fill's attribution", () => {
  const MAKER = '33333333-3333-4333-8333-333333333333';
  const SESSION = '6c6d6e6f-7071-4273-8475-767778797a7b';
  const FILL = {
    fillId: '2a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d',
    makerId: MAKER,
    takerId: USER,
    makerOrderId: '4a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d',
    takerOrderId: '0a1b2c3d-4e5f-8a6b-9c7d-8e9f0a1b2c3d',
    baseAsset: 'BTC',
    quoteAsset: 'USDT',
    qty: '0.001',
    quoteAmount: '100',
    takerSide: 'buy' as const,
    makerFeeBps: 10,
    takerFeeBps: 20,
  };
  const amounts = { qty: parseAmount('0.001'), quoteAmount: parseAmount('100') };
  const BUYBACK = {
    fillId: FILL.fillId,
    makerId: MAKER,
    makerOrderId: FILL.makerOrderId,
    takerOrderId: FILL.takerOrderId,
    baseAsset: 'IFC',
    quoteAsset: 'USDT',
    qty: '5',
    quoteAmount: '100',
    makerFeeBps: 10,
  };

  it('each fill is exactly the registry recipe, under its key', () => {
    const fill = postRecipeRequest({ recipe: 'tradeFill', input: FILL }).request;
    expect(fill).toEqual(recipes.tradeFill({ ...FILL, ...amounts }));
    expect(fill.idempotencyKey).toBe(`trade.fill:${FILL.fillId}`);
    const rebateInput = { ...FILL, makerFeeBps: 0, makerRebateBps: 5 };
    const rebate = postRecipeRequest({ recipe: 'tradeFillMakerRebate', input: rebateInput }).request;
    expect(rebate).toEqual(recipes.tradeFillMakerRebate({ ...rebateInput, ...amounts }));
    expect(rebate.idempotencyKey).toBe(`trade.fill.rebate:${FILL.fillId}`);
    const buyback = postRecipeRequest({ recipe: 'buybackTakerFill', input: BUYBACK }).request;
    expect(buyback).toEqual(recipes.buybackTakerFill({ ...BUYBACK, qty: parseAmount('5'), quoteAmount: parseAmount('100') }));
    expect(buyback.idempotencyKey).toBe(`trade.fill.buyback:${FILL.fillId}`);
  });

  it('refuses a fee that leaves a side nothing, a rebate not below the taker fee, one asset on both sides, and ids that are not UUIDs', () => {
    refusesInput({ recipe: 'tradeFill', input: { ...FILL, qty: '0.000000000000000001', takerFeeBps: 1 } });
    refusesInput({ recipe: 'tradeFill', input: { ...FILL, makerId: 'u1' } });
    refusesInput({ recipe: 'tradeFillMakerRebate', input: { ...FILL, makerFeeBps: 0, makerRebateBps: 20 } });
    refusesInput({ recipe: 'tradeFillMakerRebate', input: { ...FILL, makerRebateBps: 5 } });
    refusesInput({ recipe: 'tradeFillMakerRebate', input: FILL });
    refusesInput({ recipe: 'buybackTakerFill', input: { ...BUYBACK, baseAsset: 'USDT' } });
    refusesInput({ recipe: 'buybackTakerFill', input: FILL });
  });

  it("a fill's attribution is the stamp svc-trade put on a fill it built: four ids in the meta, after the recipe's own", () => {
    const plain = recipes.tradeFill({ ...FILL, ...amounts });
    const maker = { sessionId: SESSION, apiKeyId: null };
    const taker = { sessionId: null, apiKeyId: 'house-buyback' };
    const { request } = postRecipeRequest({ recipe: 'tradeFill', input: FILL, attribution: { maker, taker } });
    expect(request).toEqual({
      ...plain,
      meta: { ...plain.meta, makerSessionId: SESSION, makerApiKeyId: null, takerSessionId: null, takerApiKeyId: 'house-buyback' },
    });
    expect(Object.keys(request.meta ?? {}).slice(-4)).toEqual(['makerSessionId', 'makerApiKeyId', 'takerSessionId', 'takerApiKeyId']);
  });

  it('refuses a fill attribution missing a side, with a side that names neither id, or mixed with a single stamp', () => {
    const stamp = { sessionId: SESSION, apiKeyId: null };
    for (const attribution of [
      { maker: stamp },
      { taker: stamp },
      { maker: stamp, taker: { sessionId: null, apiKeyId: null } },
      { maker: stamp, taker: stamp, extra: 1 },
      { ...stamp, maker: stamp, taker: stamp },
    ]) {
      refusesInput({ recipe: 'tradeFill', input: FILL, attribution });
    }
  });

  it('svc-trade holds all three grants', () => {
    const grants = LEDGER_POST_ALLOWLIST['svc-trade'] as Record<string, unknown>;
    expect(grants.tradeFill).toBeDefined();
    expect(grants.tradeFillMakerRebate).toBeDefined();
    expect(grants.buybackTakerFill).toBeDefined();
  });
});

describe("postRecipeRequest: svc-trade's spot fee paid in the token is the registry's feeCharge, key and body", () => {
  const PAYER = 'abcdef33-3333-4333-8333-333333333333';
  const TOKEN_FEE = {
    chargeId: 'ifc:BTC-USDT:7:taker',
    userId: PAYER,
    module: 'trade',
    reason: 'trade.fill.fee_ifc',
    mode: 'token',
    tokenAssetId: 'IFC',
    grossTokenAmount: '100.000000000000000001',
    discountBps: 2000,
  } as const;

  it('is exactly recipes.feeCharge in token mode, under fee:trade:<chargeId>, the discount rounded in the payer favour', () => {
    const { request } = postRecipeRequest({ recipe: 'feeCharge', input: TOKEN_FEE });
    expect(request).toEqual(recipes.feeCharge({ ...TOKEN_FEE, grossTokenAmount: parseAmount(TOKEN_FEE.grossTokenAmount) }));
    expect(request.idempotencyKey).toBe('fee:trade:ifc:BTC-USDT:7:taker');
    // 20% of 100.000000000000000001 is 20.0000000000000000002, rounded up to ...001: the payer pays 80, not 80.000000000000000001.
    expect(request.entries.map((e) => [e.account, e.direction, e.amount])).toEqual([
      [userAvailable(PAYER, 'IFC'), 'credit', parseAmount('80')],
      [houseFees('trade', 'IFC'), 'debit', parseAmount('80')],
    ]);
    expect(request.meta).toEqual({ mode: 'token', discountBps: 2000, gross: parseAmount(TOKEN_FEE.grossTokenAmount).toString() });
  });

  it("carries the order's stamp after the recipe's meta, as svc-trade stamped the charge it built", () => {
    const { request } = postRecipeRequest({ recipe: 'feeCharge', input: TOKEN_FEE, attribution: { sessionId: 'sess-1', apiKeyId: null } });
    expect(Object.entries(request.meta ?? {}).slice(-2)).toEqual([
      ['sessionId', 'sess-1'],
      ['apiKeyId', null],
    ]);
  });

  it('refuses a discount of 10 000 bps or more, a net of nothing, a fractional bps, and a token body carrying the asset fields', () => {
    refusesInput({ recipe: 'feeCharge', input: { ...TOKEN_FEE, discountBps: 10_000 } });
    refusesInput({ recipe: 'feeCharge', input: { ...TOKEN_FEE, discountBps: -1 } });
    refusesInput({ recipe: 'feeCharge', input: { ...TOKEN_FEE, discountBps: 2.5 } });
    refusesInput({ recipe: 'feeCharge', input: { ...TOKEN_FEE, grossTokenAmount: '0.000000000000000001', discountBps: 1 } });
    refusesInput({ recipe: 'feeCharge', input: { ...TOKEN_FEE, grossTokenAmount: '0' } });
    refusesInput({ recipe: 'feeCharge', input: { ...TOKEN_FEE, assetId: 'IFC', amount: '80' } });
    refusesInput({ recipe: 'feeCharge', input: { ...TOKEN_FEE, mode: 'asset' } });
  });

  it('applies the amount limit to the net it posts: a gross past the column whose net fits is charged, a net past it is refused', () => {
    // 10^20 gross is one past numeric(38,18); 20% off, 8 × 10^19 is posted, which it holds.
    const body = { recipe: 'feeCharge', input: { ...TOKEN_FEE, grossTokenAmount: '100000000000000000000' } };
    expect(() => postRecipeRequest(body)).not.toThrow();
    const { request } = postRecipeRequest(body);
    expect(request.entries.map((e) => e.amount)).toEqual([parseAmount('80000000000000000000'), parseAmount('80000000000000000000')]);
    expect(request.meta).toMatchObject({ gross: (10n ** 38n).toString() });
    // With no discount the net is the gross, past the column.
    refusesInput({ recipe: 'feeCharge', input: { ...TOKEN_FEE, grossTokenAmount: '100000000000000000000', discountBps: 0 } });
    // Past 128 bits at half off: 1.8 × 10^20 gross, 9 × 10^19 net, posted.
    const half = postRecipeRequest({
      recipe: 'feeCharge',
      input: { ...TOKEN_FEE, grossTokenAmount: '180000000000000000000', discountBps: 5_000 },
    });
    expect(half.request.entries[0]!.amount).toBe(parseAmount('90000000000000000000'));
    // The largest gross whose net fits at the largest discount is posted; one unit more is refused for its net.
    const top = '999999999999999999999999.999999999999999999';
    const last = postRecipeRequest({ recipe: 'feeCharge', input: { ...TOKEN_FEE, grossTokenAmount: top, discountBps: 9_999 } });
    expect(last.request.entries[0]!.amount).toBe(MAX_AMOUNT);
    refusesInput({ recipe: 'feeCharge', input: { ...TOKEN_FEE, grossTokenAmount: '1000000000000000000000000', discountBps: 9_999 } });
    // The asset mode posts its amount as it is: past the column, refused.
    refusesInput({
      recipe: 'feeCharge',
      input: { chargeId: 'c', userId: PAYER, module: 'trade', mode: 'asset', assetId: 'IFC', amount: '100000000000000000000' },
    });
  });

  it('svc-trade holds the feeCharge grant', () => {
    expect((LEDGER_POST_ALLOWLIST['svc-trade'] as Record<string, unknown>).feeCharge).toBeDefined();
  });
});

describe("postRecipeRequest: svc-pay's ramps are the registry's, key and body", () => {
  const USER_ID = '44444444-4444-4444-8444-444444444444';
  const REF = `base-sepolia:0x${'ab'.repeat(32)}:0`;
  const DEPOSIT = { userId: USER_ID, assetId: 'USDC', amount: '25', rail: 'crypto-native', railRef: REF };
  const REVERSE = { ...DEPOSIT, depositId: `crypto-native:${REF}` };
  const WITHDRAW = { userId: USER_ID, assetId: 'USDC', amount: '25', rail: 'crypto-native', withdrawalId: `${USER_ID}:0`, fee: '0.5' };
  const amount = parseAmount('25');
  const fee = parseAmount('0.5');

  it('a deposit, its reversal and each withdrawal step with its fee are exactly the registry recipes, under their keys', () => {
    expect(postRecipeRequest({ recipe: 'deposit', input: DEPOSIT }).request).toEqual(recipes.deposit({ ...DEPOSIT, amount }));
    const reverse = postRecipeRequest({ recipe: 'depositReverse', input: REVERSE }).request;
    expect(reverse).toEqual(recipes.depositReverse({ ...REVERSE, amount }));
    expect(reverse.idempotencyKey).toBe(`deposit.reverse:crypto-native:${REF}`);
    for (const name of ['withdrawHold', 'withdrawSettle', 'withdrawReverse'] as const) {
      const request = postRecipeRequest({ recipe: name, input: WITHDRAW }).request;
      expect(request).toEqual(recipes[name]({ ...WITHDRAW, amount, fee }));
      expect(request.meta).toMatchObject({ fee: '0.5' });
    }
  });

  it('the settle sends the amount to the rail and the fee to pay, drawing the whole hold', () => {
    const settle = postRecipeRequest({ recipe: 'withdrawSettle', input: WITHDRAW }).request;
    expect(settle.entries.map((e) => [e.direction, formatAmount(e.amount)])).toEqual([
      ['credit', '25.5'],
      ['debit', '25'],
      ['debit', '0.5'],
    ]);
    expect(settle.entries[2]!.account).toEqual(houseFees('pay', 'USDC'));
  });

  it('a zero fee or none books no fee leg, the same as the recipe', () => {
    const { fee: _fee, ...bare } = WITHDRAW;
    const none = postRecipeRequest({ recipe: 'withdrawSettle', input: bare }).request;
    expect(none).toEqual(recipes.withdrawSettle({ ...bare, amount }));
    expect(none.entries).toHaveLength(2);
    expect(postRecipeRequest({ recipe: 'withdrawSettle', input: { ...WITHDRAW, fee: '0' } }).request).toEqual(none);
  });

  it('refuses what the recipes refuse, a deposit id with a space, and a hold whose total does not fit the book', () => {
    const refusesInput = (body: unknown) =>
      expect(() => postRecipeRequest(body)).toThrowError(expect.objectContaining({ code: POST_RECIPE_INPUT_INVALID }));
    refusesInput({ recipe: 'depositReverse', input: { ...REVERSE, amount: '0' } });
    refusesInput({ recipe: 'depositReverse', input: { ...REVERSE, depositId: 'crypto native' } });
    refusesInput({ recipe: 'depositReverse', input: DEPOSIT });
    refusesInput({ recipe: 'withdrawHold', input: { ...WITHDRAW, fee: '-1' } });
    refusesInput({ recipe: 'withdrawHold', input: { ...WITHDRAW, amount: '0' } });
    refusesInput({ recipe: 'withdrawHold', input: { ...WITHDRAW, amount: `${'9'.repeat(20)}`, fee: '1' } });
  });

  it('svc-pay may call the door, and holds a grant for each recipe it names there', () => {
    expect(LEDGER_POST_RECIPE.access.callers).toContain('svc-pay');
    const grants = LEDGER_POST_ALLOWLIST['svc-pay'] as Record<string, unknown>;
    for (const name of ['deposit', 'depositReverse', 'withdrawHold', 'withdrawSettle', 'withdrawReverse'])
      expect(grants[name]).toBeDefined();
  });
});

describe("postRecipeRequest: svc-pay's chargebacks are the registry's, key and body", () => {
  const MERCHANT = '66666666-6666-4666-8666-666666666666';
  const OWNER = '44444444-4444-4444-8444-444444444444';
  const OPEN = {
    disputeId: 'dsp_1',
    paymentId: 'pay-cb-1',
    merchantId: MERCHANT,
    merchantUserId: OWNER,
    assetId: 'USDT',
    rail: 'card-sandbox',
    fromClearing: '30',
    fromMerchantBalance: '5',
  };
  const SHORTFALL = {
    disputeId: 'dsp_1',
    paymentId: 'pay-cb-1',
    merchantId: MERCHANT,
    assetId: 'USDT',
    rail: 'card-sandbox',
    amount: '10',
  };
  const legs = { fromClearing: parseAmount('30'), fromMerchantBalance: parseAmount('5') };

  it('the debit, its win, the cover and its repayment are exactly the registry recipes, under the dispute keys', () => {
    for (const settledPot of [undefined, 'proceeds', 'user'] as const) {
      const input = settledPot ? { ...OPEN, settledPot } : OPEN;
      expect(postRecipeRequest({ recipe: 'chargebackOpen', input }).request).toEqual(recipes.chargebackOpen({ ...input, ...legs }));
      expect(postRecipeRequest({ recipe: 'chargebackWon', input }).request).toEqual(recipes.chargebackWon({ ...input, ...legs }));
    }
    const amount = parseAmount('10');
    expect(postRecipeRequest({ recipe: 'chargebackShortfall', input: SHORTFALL }).request).toEqual(
      recipes.chargebackShortfall({ ...SHORTFALL, amount }),
    );
    expect(postRecipeRequest({ recipe: 'chargebackShortfallRecovered', input: SHORTFALL }).request).toEqual(
      recipes.chargebackShortfallRecovered({ ...SHORTFALL, amount }),
    );
    expect(postRecipeRequest({ recipe: 'chargebackOpen', input: OPEN }).request.idempotencyKey).toBe('pay.chargeback.open:dsp_1');
  });

  it("the owner's pot is debited only when the settled leg names it, and a zero leg books nothing", () => {
    const user = postRecipeRequest({ recipe: 'chargebackOpen', input: { ...OPEN, settledPot: 'user' } }).request;
    expect(user.entries.map((e) => e.account)).toContainEqual(userAvailable(OWNER, 'USDT'));
    const clearingOnly = postRecipeRequest({ recipe: 'chargebackOpen', input: { ...OPEN, fromMerchantBalance: '0' } }).request;
    expect(clearingOnly.entries.map((e) => [e.direction, formatAmount(e.amount)])).toEqual([
      ['credit', '30'],
      ['debit', '30'],
    ]);
  });

  it('refuses what the recipes refuse, a pot the record does not name, and legs whose total does not fit the book', () => {
    const refusesInput = (body: unknown) =>
      expect(() => postRecipeRequest(body)).toThrowError(expect.objectContaining({ code: POST_RECIPE_INPUT_INVALID }));
    refusesInput({ recipe: 'chargebackOpen', input: { ...OPEN, fromClearing: '0', fromMerchantBalance: '0' } });
    refusesInput({ recipe: 'chargebackOpen', input: { ...OPEN, settledPot: 'house' } });
    refusesInput({ recipe: 'chargebackWon', input: { ...OPEN, fromClearing: `${'9'.repeat(20)}`, fromMerchantBalance: '1' } });
    refusesInput({ recipe: 'chargebackShortfall', input: { ...SHORTFALL, amount: '0' } });
    refusesInput({ recipe: 'chargebackShortfallRecovered', input: OPEN });
    refusesInput({ recipe: 'chargebackShortfall', input: { ...SHORTFALL, merchantId: 'a b' } });
  });

  it('svc-pay holds a grant for each chargeback it names on the door', () => {
    const grants = LEDGER_POST_ALLOWLIST['svc-pay'] as Record<string, unknown>;
    for (const name of ['chargebackOpen', 'chargebackShortfall', 'chargebackWon', 'chargebackShortfallRecovered'])
      expect(grants[name]).toBeDefined();
  });
});

describe("postRecipeRequest: svc-pay's FX conversions are the registry's, key and body", () => {
  const CONVERSION = '77777777-7777-4777-8777-777777777777';
  const MERCHANT = '66666666-6666-4666-8666-666666666666';
  const OWNER = '44444444-4444-4444-8444-444444444444';
  const HOLD = {
    conversionId: CONVERSION,
    merchantId: MERCHANT,
    fromAsset: 'USD',
    amount: '100',
  };
  const FILL = {
    conversionId: CONVERSION,
    merchantId: MERCHANT,
    merchantUserId: OWNER,
    venueId: 'binance-spot',
    fromAsset: 'USD',
    toAsset: 'USDT',
    fromAmount: '100',
    toAmount: '99.5',
    feeAmount: '0.3',
    spreadAmount: '0.2',
  };
  const fillAmounts = {
    fromAmount: parseAmount('100'),
    toAmount: parseAmount('99.5'),
    feeAmount: parseAmount('0.3'),
    spreadAmount: parseAmount('0.2'),
  };

  it('the hold, release, fill, reverse and late fill are exactly the registry recipes, under their keys', () => {
    expect(postRecipeRequest({ recipe: 'fxConversionHold', input: HOLD }).request).toEqual(
      recipes.fxConversionHold({ ...HOLD, amount: parseAmount('100') }),
    );
    expect(postRecipeRequest({ recipe: 'fxConversionRelease', input: HOLD }).request).toEqual(
      recipes.fxConversionRelease({ ...HOLD, amount: parseAmount('100') }),
    );
    expect(postRecipeRequest({ recipe: 'fxConversionRelease', input: { ...HOLD, sequence: 1 } }).request).toEqual(
      recipes.fxConversionRelease({ ...HOLD, amount: parseAmount('100'), sequence: 1 }),
    );
    expect(postRecipeRequest({ recipe: 'fxConversion', input: FILL }).request).toEqual(recipes.fxConversion({ ...FILL, ...fillAmounts }));
    expect(postRecipeRequest({ recipe: 'fxConversionReverse', input: FILL }).request).toEqual(
      recipes.fxConversionReverse({ ...FILL, ...fillAmounts }),
    );
    for (const funding of ['merchant', 'inventory'] as const) {
      const late = { ...FILL, auditId: 'audit-1', funding };
      expect(postRecipeRequest({ recipe: 'fxConversionLateFill', input: late }).request).toEqual(
        recipes.fxConversionLateFill({ ...late, ...fillAmounts }),
      );
    }
    expect(postRecipeRequest({ recipe: 'fxConversionHold', input: HOLD }).request.idempotencyKey).toBe(`pay.conversion.hold:${CONVERSION}`);
    expect(postRecipeRequest({ recipe: 'fxConversionRelease', input: { ...HOLD, sequence: 1 } }).request.idempotencyKey).toBe(
      `pay.conversion.release:${CONVERSION}:1`,
    );
    expect(
      postRecipeRequest({ recipe: 'fxConversionLateFill', input: { ...FILL, auditId: 'audit-1', funding: 'inventory' } }).request
        .idempotencyKey,
    ).toBe('pay.conversion.late:audit-1');
  });

  it('a zero fee or spread books no house leg, and reverse/inventory late fill omit merchant and fee legs', () => {
    expect(
      postRecipeRequest({ recipe: 'fxConversion', input: { ...FILL, feeAmount: '0', spreadAmount: '0' } }).request.entries,
    ).toHaveLength(4);
    const rev = postRecipeRequest({ recipe: 'fxConversionReverse', input: { ...FILL, feeAmount: '0' } }).request;
    expect(rev.entries).toHaveLength(6);
    expect(rev.entries.some((entry) => entry.account.ownerType === 'user' || entry.account.ownerId?.startsWith('fees:'))).toBe(false);
    const inv = postRecipeRequest({ recipe: 'fxConversionLateFill', input: { ...FILL, auditId: 'audit-1', funding: 'inventory' } }).request;
    expect(inv.reason).toBe('pay.conversion.late_shortfall');
    expect(inv.entries).toHaveLength(4);
  });

  it('refuses what the recipes refuse, invalid funding, negative sequence, and grossTo that does not fit the book', () => {
    const refusesInput = (body: unknown) =>
      expect(() => postRecipeRequest(body)).toThrowError(expect.objectContaining({ code: POST_RECIPE_INPUT_INVALID }));
    refusesInput({ recipe: 'fxConversionHold', input: { ...HOLD, amount: '0' } });
    refusesInput({ recipe: 'fxConversionRelease', input: { ...HOLD, sequence: -1 } });
    refusesInput({ recipe: 'fxConversion', input: { ...FILL, toAsset: 'USD' } });
    refusesInput({ recipe: 'fxConversion', input: { ...FILL, fromAmount: '0' } });
    refusesInput({ recipe: 'fxConversionReverse', input: { ...FILL, toAmount: `${'9'.repeat(20)}`, feeAmount: '1', spreadAmount: '0' } });
    refusesInput({ recipe: 'fxConversionLateFill', input: { ...FILL, auditId: 'a b', funding: 'merchant' } });
    refusesInput({ recipe: 'fxConversionLateFill', input: { ...FILL, auditId: 'audit-1', funding: 'house' } });
  });

  it('svc-pay holds a grant for each FX conversion recipe it names on the door', () => {
    const grants = LEDGER_POST_ALLOWLIST['svc-pay'] as Record<string, unknown>;
    for (const name of ['fxConversionHold', 'fxConversionRelease', 'fxConversion', 'fxConversionReverse', 'fxConversionLateFill'])
      expect(grants[name]).toBeDefined();
  });
});

describe("postRecipeRequest: svc-pay's payment capture, outside-custody fees and refunds are the registry's, key and body", () => {
  const PAYMENT = '88888888-8888-4888-8888-888888888888';
  const MERCHANT = '66666666-6666-4666-8666-666666666666';
  const OWNER = '44444444-4444-4444-8444-444444444444';
  const CAPTURE = {
    paymentId: PAYMENT,
    merchantId: MERCHANT,
    assetId: 'USDT',
    amount: '100',
    rail: 'card-sandbox',
    railRef: 'cap_ref_1',
  };
  const MERCHANT_FEE = {
    module: 'pay',
    merchantId: MERCHANT,
    paymentId: PAYMENT,
    assetId: 'USDC',
    grossAmount: '100',
    rate: { bps: 100 },
  };
  const PARTNER_FEE = {
    partnerId: 'card-sandbox',
    module: 'pay',
    paymentId: PAYMENT,
    assetId: 'USDC',
    grossAmount: '100',
    rate: { bps: 100 },
  };
  const REFUND = {
    refundId: `${PAYMENT}:1`,
    paymentId: PAYMENT,
    merchantId: MERCHANT,
    merchantUserId: OWNER,
    assetId: 'USDT',
    amount: '25',
    rail: 'card-sandbox',
    source: 'clearing' as const,
  };

  it('capture, outside-custody fees, refunds and refund reversals match the registry recipes under their keys', () => {
    expect(postRecipeRequest({ recipe: 'paymentCapture', input: CAPTURE }).request).toEqual(
      recipes.paymentCapture({ ...CAPTURE, amount: parseAmount('100') }),
    );
    expect(postRecipeRequest({ recipe: 'merchantFeeEarn', input: MERCHANT_FEE }).request).toEqual(
      recipes.merchantFeeEarn({ ...MERCHANT_FEE, grossAmount: parseAmount('100') }),
    );
    expect(postRecipeRequest({ recipe: 'partnerFeeEarn', input: PARTNER_FEE }).request).toEqual(
      recipes.partnerFeeEarn({ ...PARTNER_FEE, grossAmount: parseAmount('100') }),
    );
    for (const variant of [
      { source: 'clearing' as const },
      { source: 'settled' as const },
      { source: 'settled' as const, settledPot: 'proceeds' as const },
      { source: 'settled' as const, settledPot: 'user' as const },
    ]) {
      const wire = { ...REFUND, ...variant };
      expect(postRecipeRequest({ recipe: 'paymentRefund', input: wire }).request).toEqual(
        recipes.paymentRefund({ ...wire, amount: parseAmount('25') }),
      );
      expect(postRecipeRequest({ recipe: 'paymentRefundReverse', input: wire }).request).toEqual(
        recipes.paymentRefundReverse({ ...wire, amount: parseAmount('25') }),
      );
    }
    expect(postRecipeRequest({ recipe: 'paymentCapture', input: CAPTURE }).request.idempotencyKey).toBe(`payment.capture:${PAYMENT}`);
    expect(postRecipeRequest({ recipe: 'merchantFeeEarn', input: MERCHANT_FEE }).request.idempotencyKey).toBe(
      `merchant-fee:earned:pay:${PAYMENT}`,
    );
    expect(postRecipeRequest({ recipe: 'partnerFeeEarn', input: PARTNER_FEE }).request.idempotencyKey).toBe(
      `partner-fee:earned:card-sandbox:${PAYMENT}`,
    );
    expect(postRecipeRequest({ recipe: 'paymentRefund', input: REFUND }).request.idempotencyKey).toBe(
      `payment.refund:${PAYMENT}:${PAYMENT}:1`,
    );
    expect(postRecipeRequest({ recipe: 'paymentRefundReverse', input: REFUND }).request.idempotencyKey).toBe(
      `payment.refund.reverse:${PAYMENT}:${PAYMENT}:1`,
    );
  });

  it('blank fee rates keep their own refusal codes, and zero fees or bad inputs refuse recipe_input_invalid', () => {
    const refusesWith = (code: string, body: unknown) =>
      expect(() => postRecipeRequest(body)).toThrowError(expect.objectContaining({ code }));
    refusesWith('ledger.merchant_fee_unset', { recipe: 'merchantFeeEarn', input: { ...MERCHANT_FEE, rate: { bps: null } } });
    refusesWith('ledger.partner_fee_rate_unset', { recipe: 'partnerFeeEarn', input: { ...PARTNER_FEE, rate: { bps: null } } });
    refusesWith(POST_RECIPE_INPUT_INVALID, { recipe: 'paymentCapture', input: { ...CAPTURE, amount: '0' } });
    refusesWith(POST_RECIPE_INPUT_INVALID, { recipe: 'paymentCapture', input: { ...CAPTURE, railRef: '' } });
    refusesWith(POST_RECIPE_INPUT_INVALID, { recipe: 'merchantFeeEarn', input: { ...MERCHANT_FEE, rate: { bps: 0 } } });
    refusesWith(POST_RECIPE_INPUT_INVALID, {
      recipe: 'merchantFeeEarn',
      input: { ...MERCHANT_FEE, grossAmount: '0.000000000000000001', rate: { bps: 1 } },
    });
    refusesWith(POST_RECIPE_INPUT_INVALID, { recipe: 'partnerFeeEarn', input: { ...PARTNER_FEE, rate: { bps: 0 } } });
    refusesWith(POST_RECIPE_INPUT_INVALID, { recipe: 'partnerFeeEarn', input: { ...PARTNER_FEE, partnerId: 'Bad:Id' } });
    refusesWith(POST_RECIPE_INPUT_INVALID, { recipe: 'paymentRefund', input: { ...REFUND, amount: '0' } });
    refusesWith(POST_RECIPE_INPUT_INVALID, { recipe: 'paymentRefundReverse', input: { ...REFUND, source: 'house' } });
  });

  it('svc-pay holds a grant for each capture, fee and refund recipe it names on the door', () => {
    const grants = LEDGER_POST_ALLOWLIST['svc-pay'] as Record<string, unknown>;
    for (const name of ['paymentCapture', 'merchantFeeEarn', 'partnerFeeEarn', 'paymentRefund', 'paymentRefundReverse'])
      expect(grants[name]).toBeDefined();
  });
});

describe("postRecipeRequest: svc-pay's settlements, merchant payouts and returned withdrawals are the registry's, key and body", () => {
  const MERCHANT = '66666666-6666-4666-8666-666666666666';
  const USER = '44444444-4444-4444-8444-444444444444';
  const SETTLEMENT = {
    merchantId: MERCHANT,
    window: '2026-12-02',
    assetId: 'USDT',
    gross: '100',
    fee: '2.5',
  };
  const PAYOUT = {
    merchantId: MERCHANT,
    assetId: 'USDT',
    amount: '97.5',
    rail: 'crypto-native',
    withdrawalId: '88888888-8888-4888-8888-888888888888:0',
  };
  const RETURNED = {
    userId: USER,
    assetId: 'USDT',
    amount: '40',
    rail: 'card-sandbox',
    withdrawalId: '99999999-9999-4999-8999-999999999999:0',
  };

  it('settlement (with and without fee), proceeds payout trio, and returned withdrawal match the registry recipes under their keys', () => {
    const settled = postRecipeRequest({ recipe: 'merchantSettlement', input: SETTLEMENT }).request;
    expect(settled).toEqual(
      recipes.merchantSettlement({ ...SETTLEMENT, merchantUserId: MERCHANT, gross: parseAmount('100'), fee: parseAmount('2.5') }),
    );
    expect(settled.idempotencyKey).toBe(`settlement:${MERCHANT}:2026-12-02:USDT`);
    expect(settled.entries).toHaveLength(3);

    const zeroFee = postRecipeRequest({ recipe: 'merchantSettlement', input: { ...SETTLEMENT, fee: '0' } }).request;
    expect(zeroFee).toEqual(recipes.merchantSettlement({ ...SETTLEMENT, merchantUserId: MERCHANT, gross: parseAmount('100'), fee: 0n }));
    expect(zeroFee.entries).toHaveLength(2);

    const amount = parseAmount('97.5');
    for (const [name, build, keyPrefix] of [
      ['merchantProceedsPayoutHold', recipes.merchantProceedsPayoutHold, 'pay.proceeds.payout.hold'],
      ['merchantProceedsPayoutSettle', recipes.merchantProceedsPayoutSettle, 'pay.proceeds.payout.settle'],
      ['merchantProceedsPayoutReverse', recipes.merchantProceedsPayoutReverse, 'pay.proceeds.payout.reverse'],
    ] as const) {
      const req = postRecipeRequest({ recipe: name, input: PAYOUT }).request;
      expect(req).toEqual(build({ ...PAYOUT, amount }));
      expect(req.idempotencyKey).toBe(`${keyPrefix}:${PAYOUT.withdrawalId}`);
    }

    const ret = postRecipeRequest({ recipe: 'withdrawReturned', input: RETURNED }).request;
    expect(ret).toEqual(recipes.withdrawReturned({ ...RETURNED, amount: parseAmount('40') }));
    expect(ret.idempotencyKey).toBe(`withdraw.returned:${RETURNED.withdrawalId}`);
  });

  it('refuses what the recipes refuse, and any fee on withdrawReturned', () => {
    const refusesInput = (body: unknown) =>
      expect(() => postRecipeRequest(body)).toThrowError(expect.objectContaining({ code: POST_RECIPE_INPUT_INVALID }));
    refusesInput({ recipe: 'merchantSettlement', input: { ...SETTLEMENT, gross: '0', fee: '0' } });
    refusesInput({ recipe: 'merchantSettlement', input: { ...SETTLEMENT, gross: '10', fee: '10' } });
    refusesInput({ recipe: 'merchantSettlement', input: { ...SETTLEMENT, gross: '10', fee: '11' } });
    refusesInput({ recipe: 'merchantSettlement', input: { ...SETTLEMENT, window: 'bad window' } });
    refusesInput({ recipe: 'merchantSettlement', input: { ...SETTLEMENT, merchantUserId: USER } });
    refusesInput({ recipe: 'merchantProceedsPayoutHold', input: { ...PAYOUT, amount: '0' } });
    refusesInput({ recipe: 'merchantProceedsPayoutSettle', input: { ...PAYOUT, amount: '0' } });
    refusesInput({ recipe: 'merchantProceedsPayoutReverse', input: { ...PAYOUT, amount: '0' } });
    refusesInput({ recipe: 'merchantProceedsPayoutHold', input: { ...PAYOUT, withdrawalId: 'a b' } });
    refusesInput({ recipe: 'withdrawReturned', input: { ...RETURNED, amount: '0' } });
    refusesInput({ recipe: 'withdrawReturned', input: { ...RETURNED, fee: '1' } });
    refusesInput({ recipe: 'withdrawReturned', input: { ...RETURNED, fee: '0' } });
  });

  it('svc-pay holds a grant for each settlement, payout and withdrawal-return recipe it names on the door', () => {
    const grants = LEDGER_POST_ALLOWLIST['svc-pay'] as Record<string, unknown>;
    for (const name of [
      'merchantSettlement',
      'merchantProceedsPayoutHold',
      'merchantProceedsPayoutSettle',
      'merchantProceedsPayoutReverse',
      'withdrawReturned',
    ])
      expect(grants[name]).toBeDefined();
  });
});
