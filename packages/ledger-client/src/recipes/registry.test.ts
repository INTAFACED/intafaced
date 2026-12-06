import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { MemoryLedger } from '../memory-ledger.js';
import type { PostRequest } from '../types.js';
import { parseAmount } from '../money.js';
import { recipes, type RecipeName } from './index.js';
import { RECIPE_SOCKETS } from './live-path-inventory.js';
import { recipePosterOver } from '../post-recipe-client.js';

/**
 * THE RECIPE REGISTRY IS THE PRODUCT SURFACE.
 *
 * RECIPES.md is the human matrix. This test is the machine one: if a recipe is
 * added or removed without updating the documented count, the suite fails and
 * someone has to name the change. The number is not magic — it is the length of
 * `export const recipes` on tip (55 after D26-P1-M2 listing/premium fee sockets
 * on top of the 53 from businessApproval* + marketPurchase / D26-P2-11). Bump
 * it with intent.
 *
 * After market commerce landed, the matrix still said 49 and omitted
 * `marketPurchase` while the registry required 50 — honesty residual closed
 * here: count + named row must match registry keys. #1643 added three
 * business-approval recipes and bumped the registry length to 53 without the
 * header — D26-P2-11 closes that count lie (and the live-path inventory).
 * D26-P1-M2 adds two §13 market fee recipes → 55. businessPayroll → 56.
 * orderHoldAmend (qty-up extra hold, same pot as orderHold) → 57.
 * merchant proceeds payout trio → 60.
 * fxConversion + fxConversionReverse (W6 sandbox USD→USDT) → 62.
 * fxConversionHold + fxConversionRelease (clearing reserved around the venue call) → 64.
 * fxConversionLateFill (late fill from clearing or fx-inventory) → 65.
 * depositReverse (rewritten deposit block, WAL-0070) → 66.
 * tradeFillFeeCorrection (posted fill fee, new key, TRD-0171) → 67.
 * futuresOrderMarginHold + futuresOrderMarginRelease + futuresOrderMarginApply (futures order margin, ADR 2026-10-20 slice 5) → 70.
 * payReceivedHold + payReceivedRelease + payReceivedReturn (holds on received funds, pay ENGINE-SPEC RH-1 to RH-4, PP-money-balance-05) → 73.
 * bankTransferReversal (consented reversal of a posted internal send, BK-xfer-09) → 74.
 * staffHoldPlace + staffHoldRelease + staffHoldConfirm (ops staff holds, ENGINE LC-8/LC-9, OPS-accounts-desk-01) → 77.
 * tradeFillMakerRebate (maker rebate out of the same fill taker fee, SP-fees-vip-01) → 78.
 * campaignRewardLock + campaignRewardUnlock + campaignRewardForfeit (locked campaign rewards and bonuses, CM-payouts-ledger-01, CM-rewards-hub-02) → 81.
 * withdrawReturned (a settled withdrawal that came back, W-withdraw-07) → 82.
 * marketPurchaseHold + marketPurchaseRefund + marketPurchaseRelease (a purchase held until its refund window ends, J-more-catalogue-02) → 85.
 * buybackOrderHold + buybackOrderHoldRelease + buybackTakerFill (the token buyback's IOC buy on the spot book, J-dex-protocol-17) → 88.
 * builderFeeEarn + builderFeeReceive (our builder fee on a routed venue fill, earned and paid out, D-venue-07, J-derivatives-17) → 90.
 * ownFundsMove (our own money moving between named outside places, launch money model rule 1) → 91.
 * campaignBudgetFund + rewardOwe + rewardPayOut (a reward we owe a customer and its payment to their own wallet, own accounts only, launch money model rule 1) → 94.
 * feeShareBudgetFund + feeShareOwe + feeSharePayOut (a fee share we owe a lead trader or affiliate and its payment to their own wallet, own accounts only, launch money model rule 1) → 97.
 * chargeEarn + chargeCollect (a charge a customer owes us, earned and collected into one of our own-funds places, own accounts only, launch money model rule 1) → 99.
 * partnerFeeEarn + partnerFeeSettle (our fee on a partner-processed payment, earned and settled by the partner into our own funds, own accounts only, launch money model rule 1) → 101.
 * feeGiveBackOwe + feeGiveBackPayOut (a fee a customer paid on a fill, given back from our own funds to their own wallet with two approvers, own accounts only, launch money model rule 1) → 103.
 * merchantFeeEarn (our fee on a payment paid straight to the business's own wallet, owed to us by the business, own accounts only, launch money model rule 1, J-merchant-04) → 104.
 * academyPurchase + academyPurchaseRefund (a paid Academy course bought from the buyer's own wallet into one of our own-funds places, and its staff refund, own accounts only, J-academy-07) → 106.
 * rewardReclaim (a reward we owe and have not paid, cancelled by a risk decision back to the rewards engine, own accounts only, J-campaigns-18) → 107.
 */
const CHARGEBACK_OPEN = {
  disputeId: 'dsp-registry',
  paymentId: 'pay-registry',
  merchantId: '33333333-3333-4333-8333-333333333333',
  merchantUserId: '44444444-4444-4444-8444-444444444444',
  assetId: 'USDT',
  rail: 'card-sandbox',
  fromClearing: parseAmount('10'),
  fromMerchantBalance: parseAmount('2.5'),
};
const CHARGEBACK_SHORTFALL = {
  disputeId: 'dsp-registry',
  paymentId: 'pay-registry',
  merchantId: CHARGEBACK_OPEN.merchantId,
  assetId: 'USDT',
  rail: 'card-sandbox',
  amount: parseAmount('3'),
};

type ChargebackPost = (ledger: unknown, input: unknown) => Promise<{ txId: string }>;

/**
 * Calls svc-pay's own chargeback posts (the production caller) against a ledger that records each request its
 * `postRecipe` door builds, and returns what each one posted. Imported at run time by URL so this package's type program does not pull
 * a services/ file under its rootDir; the functions are svc-pay's real exports.
 */
async function svcPayChargebackPosts(): Promise<Record<string, PostRequest>> {
  const pay = (await import(new URL('../../../../services/svc-pay/src/chargeback-ledger.ts', import.meta.url).href)) as Record<
    'postDisputeOpening' | 'postDisputeShortfall' | 'postDisputeWon' | 'postDisputeShortfallRecovered',
    ChargebackPost
  >;
  const posted: PostRequest[] = [];
  const book: Pick<MemoryLedger, 'post'> = {
    async post(request: PostRequest) {
      posted.push(request);
      const { idempotencyKey, module, reason, meta } = request;
      return {
        id: `tx-${posted.length}`,
        hash: `h-${posted.length}`,
        previousHash: null,
        postedAt: new Date(),
        idempotencyKey,
        module,
        reason,
        meta: meta ?? {},
        entries: [],
      };
    },
  };
  // svc-pay names each recipe on the ledger's door; the door's own build is what the ledger books.
  const ledger = { ...book, ...recipePosterOver(book) };
  const only = async (post: ChargebackPost, input: unknown): Promise<PostRequest> => {
    posted.length = 0;
    await post(ledger, input);
    expect(posted, 'each svc-pay chargeback door posts exactly one ledger request').toHaveLength(1);
    return posted[0]!;
  };
  return {
    chargebackOpen: await only(pay.postDisputeOpening, CHARGEBACK_OPEN),
    chargebackShortfall: await only(pay.postDisputeShortfall, CHARGEBACK_SHORTFALL),
    chargebackWon: await only(pay.postDisputeWon, CHARGEBACK_OPEN),
    chargebackShortfallRecovered: await only(pay.postDisputeShortfallRecovered, CHARGEBACK_SHORTFALL),
  };
}

describe('recipes registry', () => {
  it('exports every named recipe and nothing unnamed', () => {
    const names = Object.keys(recipes) as RecipeName[];
    expect(names.length).toBe(107);
    expect(names).toContain('marketPurchase');
    expect(names).toContain('businessApprovalHold');
    expect(names).toContain('businessPayroll');
    expect(names).toContain('marketListingFee');
    expect(names).toContain('marketPremiumPlacement');
    expect(names).toContain('orderHoldAmend');
    // Every key is a callable pure function.
    for (const name of names) {
      expect(typeof recipes[name]).toBe('function');
    }
  });

  it('RECIPES.md matrix names every registry key (count + rows)', () => {
    const mdPath = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'RECIPES.md');
    const md = readFileSync(mdPath, 'utf8');
    const countMatch = md.match(/\*\*(\d+) pure recipes\.\*\*/);
    expect(countMatch?.[1], 'RECIPES.md must state the pure-recipe count').toBe('107');

    const rowNames = [...md.matchAll(/^\| `([a-zA-Z][a-zA-Z0-9]*)`\s*\|/gm)].map((m) => m[1]!);
    const registry = Object.keys(recipes).sort();
    expect(rowNames.sort()).toEqual(registry);
  });

  it('RECIPES.md states the chargeback four as live and names the svc-pay post', async () => {
    const recipesDir = dirname(fileURLToPath(import.meta.url));
    const md = readFileSync(join(recipesDir, '..', '..', 'RECIPES.md'), 'utf8');
    expect(await svcPayChargebackPosts()).toEqual({
      chargebackOpen: recipes.chargebackOpen(CHARGEBACK_OPEN),
      chargebackShortfall: recipes.chargebackShortfall(CHARGEBACK_SHORTFALL),
      chargebackWon: recipes.chargebackWon(CHARGEBACK_OPEN),
      chargebackShortfallRecovered: recipes.chargebackShortfallRecovered(CHARGEBACK_SHORTFALL),
    });

    // Live: no §13 socket row (svc-pay's posts above are the production caller).
    for (const name of ['chargebackOpen', 'chargebackShortfall', 'chargebackWon', 'chargebackShortfallRecovered'] as const) {
      expect(Object.keys(RECIPE_SOCKETS)).not.toContain(name);
    }

    const closure = md.split('\n').find((line) => line.includes('D26-P2-11 live-path closure'));
    expect(closure).toMatch(/every registry key is `live` \(production caller\) or an explicit §13 socket/);
    expect(closure).not.toMatch(/other than `chargebackOpen`/);
    expect(closure).not.toMatch(/not a §13 socket/);
    expect(closure).not.toMatch(/unwired/);
    expect(closure).toMatch(/`chargebackOpen`, `chargebackShortfall`, `chargebackWon`, and `chargebackShortfallRecovered` are live/);
    expect(closure).toMatch(/`chargebackOpen` is posted from `services\/svc-pay\/src\/chargeback-ledger\.ts`/);

    const sourceRow = md.split('\n').find((line) => line.includes('`src/recipes/chargeback.ts`'));
    expect(sourceRow).not.toMatch(/not wired|unwired/);
    expect(sourceRow).toMatch(/live/);
    expect(sourceRow).toMatch(/chargeback-ledger\.ts/);

    const note = md.split('\n').find((line) => line.startsWith('- **Chargeback**'));
    expect(note).not.toMatch(/unwired|not wired/);
    expect(note).toMatch(/are live/);
    expect(note).toMatch(/services\/svc-pay\/src\/chargeback-ledger\.ts/);

    expect(md).not.toMatch(/not a §13 socket/);
    const market = md.split('\n').find((line) => line.includes('**Market listing / premium fees**'));
    expect(market).toMatch(/§13 unwired \(D26-P1-M2\)/);
  });
});
