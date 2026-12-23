import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import { houseFees, insuranceFund, marketMaker, orderHoldAccount, railBoundary, userAvailable } from '../accounts.js';
import { MemoryLedger } from '../memory-ledger.js';
import { formatAmount, parseAmount as amt } from '../money.js';
import { recipes, type RecipeName } from './index.js';
import {
  RECIPE_SOCKETS,
  type RecipeSocket,
  buildRecipeMatrixInventory,
  countByKind,
  liveRecipeKeys,
  socketRecipeKeys,
} from './live-path-inventory.js';

const here = dirname(fileURLToPath(import.meta.url));
const packageRoot = join(here, '..', '..');
const repoRoot = join(packageRoot, '..', '..');

function reasonFingerprint(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 12);
}

function scanProductionRecipeCallers(): Map<string, string[]> {
  const servicesRoot = join(repoRoot, 'services');
  const found = new Map<string, string[]>();
  if (!existsSync(servicesRoot)) return found;

  const stack = [servicesRoot];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    for (const ent of readdirSync(dir)) {
      const full = join(dir, ent);
      let st;
      try {
        st = statSync(full);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        if (ent === 'node_modules' || ent === 'dist' || ent === 'coverage') continue;
        stack.push(full);
        continue;
      }
      if (!ent.endsWith('.ts') || ent.endsWith('.test.ts') || ent.endsWith('fixture.ts') || ent.endsWith('.d.ts')) continue;
      const src = readFileSync(full, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
      const rel = relative(repoRoot, full).replace(/\\/g, '/');
      const door =
        src.includes("'@intafaced/ledger-client/post-recipe'") || src.includes('postRecipe(')
          ? /\brecipes\.([A-Za-z][A-Za-z0-9]*)\b|\{\s*recipe:\s*'([A-Za-z][A-Za-z0-9]*)'/g
          : /\brecipes\.([A-Za-z][A-Za-z0-9]*)\b|\bpostRecipe\(\{\s*recipe:\s*'([A-Za-z][A-Za-z0-9]*)'/g;
      for (const match of src.matchAll(door)) {
        const name = (match[1] ?? match[2])!;
        if (name === 'length' || name === 'has') continue;
        const list = found.get(name) ?? [];
        if (!list.includes(rel)) list.push(rel);
        found.set(name, list);
      }
    }
  }

  const cratesRoot = join(repoRoot, 'crates');
  const rustSources = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return rustSources(path);
      return entry.name.endsWith('.rs') ? [path] : [];
    });
  for (const service of existsSync(cratesRoot) ? readdirSync(cratesRoot) : []) {
    const src = join(cratesRoot, service, 'src');
    if (!service.startsWith('svc-') || !existsSync(src)) continue;
    const live = rustSources(src).map(
      (full) => [full, (readFileSync(full, 'utf8').split('#[cfg(test)]')[0] ?? '').replace(/\/\/.*$/gm, '')] as const,
    );
    const wrappers = [
      ...new Set(
        live
          .filter(([, text]) => /\.post_recipe\(/.test(text))
          .flatMap(([, text]) => [...text.matchAll(/\bfn\s+([a-z_][a-z0-9_]*)\s*(?:<[^>]*>)?\s*\(([^)]*)\)/g)])
          .filter((m) => /\brecipe\s*:\s*&str\b/.test(m[2] ?? ''))
          .map((m) => m[1] ?? ''),
      ),
    ].filter(Boolean);
    const wrapperCall = wrappers.length > 0 ? new RegExp(`(?<![.\\w])(?:${wrappers.join('|')})\\s*\\(([^;]*)`, 'g') : undefined;
    for (const [full, text] of live) {
      const rel = relative(repoRoot, full).replace(/\\/g, '/');
      if (!/\.post_recipe\(/.test(text)) {
        for (const m of wrapperCall === undefined ? [] : text.matchAll(wrapperCall))
          for (const [, name] of (m[1] ?? '').matchAll(/"([A-Za-z][A-Za-z0-9_]*)"/g)) {
            if (name === undefined || !Object.hasOwn(recipes, name)) continue;
            const list = found.get(name) ?? [];
            if (!list.includes(rel)) list.push(rel);
            found.set(name, list);
          }
        continue;
      }
      const variants = [...text.matchAll(/\bRecipe::([A-Z][A-Za-z0-9]*)/g)].map(([, v]) => [
        '',
        (v ?? '').charAt(0).toLowerCase() + (v ?? '').slice(1),
      ]);
      for (const [, name] of [...text.matchAll(/"([A-Za-z][A-Za-z0-9_]*)"/g), ...variants]) {
        if (name === undefined || !Object.hasOwn(recipes, name)) continue;
        const list = found.get(name) ?? [];
        if (!list.includes(rel)) list.push(rel);
        found.set(name, list);
      }
    }
  }
  return found;
}

const PINNED_SOCKETS: readonly { name: RecipeName; fingerprint: string }[] = [
  { name: 'marketMakerSeedFund', fingerprint: 'f0ed307f9c4c' },
  { name: 'tradeFillFeeCorrection', fingerprint: '1948c544d9f1' },
  { name: 'orderHoldAmend', fingerprint: 'eb8454c78c05' },
  { name: 'marketListingFee', fingerprint: 'c7ac508ec159' },
  { name: 'marketPremiumPlacement', fingerprint: '7bdb3be8e070' },
  { name: 'academyPurchase', fingerprint: 'e2d6ee265438' },
  { name: 'academyPurchaseRefund', fingerprint: '0021da0c46b2' },
  { name: 'marketPurchase', fingerprint: 'e77fed85d908' },
  { name: 'marketPurchaseHold', fingerprint: 'f466e230c7d5' },
  { name: 'marketPurchaseRefund', fingerprint: '7336ddfc744c' },
  { name: 'marketPurchaseRelease', fingerprint: 'f2f38f161a93' },
  { name: 'buybackOrderHold', fingerprint: 'f006107ab0ec' },
  { name: 'buybackOrderHoldRelease', fingerprint: '1fa8881e4bc8' },
  { name: 'buybackTakerFill', fingerprint: 'e00606eaf273' },
  { name: 'bankTransferReversal', fingerprint: '56a8770216cd' },
  { name: 'feeSharePayOut', fingerprint: '8c5f9df47085' },
  { name: 'partnerFeeSettle', fingerprint: 'fa297367e6cc' },
  { name: 'feeGiveBackOwe', fingerprint: '3c7e9fe3e86f' },
  { name: 'feeGiveBackPayOut', fingerprint: 'f7f6a98f3e44' },
  { name: 'futuresInsuranceTopup', fingerprint: '2d8edd9251a5' },
  { name: 'subAccountTransfer', fingerprint: 'aaa5700f0086' },
  { name: 'burn', fingerprint: 'e8507c42df5e' },
  { name: 'mintEmission', fingerprint: '7606a5226ce8' },
  { name: 'businessApprovalHold', fingerprint: 'ec44b1ea0276' },
  { name: 'businessApprovalRelease', fingerprint: 'ec44b1ea0276' },
  { name: 'businessApprovalSettle', fingerprint: 'ec44b1ea0276' },
  { name: 'businessPayroll', fingerprint: 'ec44b1ea0276' },
  { name: 'earnDeposit', fingerprint: 'ec44b1ea0276' },
  { name: 'earnInterest', fingerprint: 'ec44b1ea0276' },
  { name: 'earnPoolFund', fingerprint: 'ec44b1ea0276' },
  { name: 'earnWithdraw', fingerprint: 'ec44b1ea0276' },
  { name: 'loanBadDebt', fingerprint: 'ec44b1ea0276' },
  { name: 'loanCollateralLock', fingerprint: 'ec44b1ea0276' },
  { name: 'loanCollateralRelease', fingerprint: 'ec44b1ea0276' },
  { name: 'loanDraw', fingerprint: 'ec44b1ea0276' },
  { name: 'loanLiquidate', fingerprint: 'ec44b1ea0276' },
  { name: 'loanRepay', fingerprint: 'ec44b1ea0276' },
  { name: 'loanReserveFund', fingerprint: 'ec44b1ea0276' },
  { name: 'deposit', fingerprint: 'ec44b1ea0276' },
  { name: 'payReceivedHold', fingerprint: 'ec44b1ea0276' },
  { name: 'payReceivedRelease', fingerprint: 'ec44b1ea0276' },
  { name: 'payReceivedReturn', fingerprint: 'ec44b1ea0276' },
  { name: 'withdrawHold', fingerprint: 'ec44b1ea0276' },
  { name: 'withdrawReverse', fingerprint: 'ec44b1ea0276' },
  { name: 'withdrawSettle', fingerprint: 'ec44b1ea0276' },
  { name: 'escrowLock', fingerprint: '2b1e30fcd18a' },
  { name: 'escrowRelease', fingerprint: '2b1e30fcd18a' },
  { name: 'escrowRefund', fingerprint: '2b1e30fcd18a' },
  { name: 'stake', fingerprint: '1b2652bd8dc4' },
  { name: 'unstake', fingerprint: '1b2652bd8dc4' },
  { name: 'staffHoldPlace', fingerprint: '471974fb3e4e' },
  { name: 'staffHoldRelease', fingerprint: '471974fb3e4e' },
  { name: 'staffHoldConfirm', fingerprint: '471974fb3e4e' },
  { name: 'campaignRewardUnlock', fingerprint: 'a2c7f4c1eb98' },
  { name: 'feeCharge', fingerprint: 'f36e52ed213e' },
  { name: 'futuresFundingPay', fingerprint: '48c653f5312b' },
  { name: 'futuresMarginAdd', fingerprint: '48c653f5312b' },
  { name: 'futuresMarginLock', fingerprint: '48c653f5312b' },
  { name: 'futuresMarginRelease', fingerprint: '48c653f5312b' },
  { name: 'futuresOrderMarginApply', fingerprint: '48c653f5312b' },
  { name: 'futuresOrderMarginHold', fingerprint: '48c653f5312b' },
  { name: 'futuresOrderMarginRelease', fingerprint: '48c653f5312b' },
  { name: 'futuresRealizeLoss', fingerprint: '48c653f5312b' },
  { name: 'futuresRealizeProfit', fingerprint: '48c653f5312b' },
  { name: 'marketMakerMakerFill', fingerprint: '48c653f5312b' },
  { name: 'marketMakerOrderHold', fingerprint: '48c653f5312b' },
  { name: 'marketMakerOrderHoldRelease', fingerprint: '48c653f5312b' },
  { name: 'orderHold', fingerprint: '48c653f5312b' },
  { name: 'orderHoldRelease', fingerprint: '48c653f5312b' },
  { name: 'tradeFill', fingerprint: '48c653f5312b' },
  { name: 'tradeFillMakerRebate', fingerprint: '48c653f5312b' },
  { name: 'rewardPay', fingerprint: 'a4b6902930d4' },
  { name: 'depositReverse', fingerprint: '0243d7d0bbd1' },
  { name: 'withdrawReturned', fingerprint: '1203f5332b80' },
  { name: 'paymentCapture', fingerprint: '95c376f97742' },
  { name: 'paymentRefund', fingerprint: '71c4a5f9fe0d' },
  { name: 'paymentRefundReverse', fingerprint: '9b2517c7eabf' },
  { name: 'merchantFeeEarn', fingerprint: '53ec059384aa' },
  { name: 'partnerFeeEarn', fingerprint: '516de354a608' },
  { name: 'merchantSettlement', fingerprint: '2f08953831ed' },
  { name: 'merchantProceedsPayoutHold', fingerprint: 'a3b21b5edcbd' },
  { name: 'merchantProceedsPayoutSettle', fingerprint: '022168997cde' },
  { name: 'merchantProceedsPayoutReverse', fingerprint: '7f1fb10a1538' },
  { name: 'chargebackOpen', fingerprint: 'c5cb7f99a8de' },
  { name: 'chargebackShortfall', fingerprint: '6cbaa6287dcd' },
  { name: 'chargebackWon', fingerprint: '0898322b8993' },
  { name: 'chargebackShortfallRecovered', fingerprint: '9284588ec41f' },
  { name: 'fxConversionHold', fingerprint: '0ec52d2e43f4' },
  { name: 'fxConversionRelease', fingerprint: '21bb57983ad0' },
  { name: 'fxConversion', fingerprint: 'e09d10a9f945' },
  { name: 'fxConversionReverse', fingerprint: '65eaadc2b2ce' },
  { name: 'fxConversionLateFill', fingerprint: '58c476f6deb7' },
];

describe('D26-P2-11 recipe matrix inventory (live path closure)', () => {
  const inventory = buildRecipeMatrixInventory();

  it('covers every registry key exactly once with no broken promises', () => {
    expect(inventory.brokenPromises).toEqual([]);
    expect(inventory.recipes).toEqual(Object.keys(recipes).sort());
    expect(inventory.rows).toHaveLength(Object.keys(recipes).length);
    expect(inventory.live.length + inventory.sockets.length).toBe(inventory.recipes.length);
  });

  it('pins live vs §13 socket counts on tip (107 = 15 live + 92 socket)', () => {
    const counts = countByKind(inventory);
    expect(counts).toEqual({ live: 15, socket: 92 });
    expect(inventory.recipes).toHaveLength(107);
    expect(liveRecipeKeys(inventory)).toHaveLength(15);
    expect(socketRecipeKeys(inventory)).toEqual(PINNED_SOCKETS.map((s) => s.name).sort());
  });

  it('every socket row is explicit §13 with a pinned reason fingerprint', () => {
    for (const { name, fingerprint } of PINNED_SOCKETS) {
      const row = (RECIPE_SOCKETS as Partial<Record<string, RecipeSocket>>)[name];
      expect(row?.kind).toBe('socket');
      if (!row) continue;
      expect(row.socket).toBe('§13');
      expect(row.reason.length).toBeGreaterThan(40);
      expect(row.reason).toMatch(/§13/);
      expect(reasonFingerprint(row.reason)).toBe(fingerprint);
    }
  });

  it('production scan: live recipes have callers; socket recipes have none', () => {
    const callers = scanProductionRecipeCallers();
    for (const name of inventory.live) {
      const posters = callers.get(name) ?? [];
      expect(posters, `live recipe ${name} has no production caller: wire it, or give it a §13 row in RECIPE_SOCKETS`).not.toEqual([]);
    }
    for (const name of inventory.sockets) {
      expect(callers.get(name) ?? [], `socket recipe ${name} has an unexpected production caller`).toEqual([]);
    }
    for (const name of callers.keys()) {
      expect(inventory.recipes, `unknown production recipes.${name}`).toContain(name);
    }
  });
});

describe('D26-P2-11 executed MemoryLedger for §13 socket recipes', () => {
  let ledger: MemoryLedger;
  const USER = '11111111-1111-4111-8111-111111111111';
  const MERCHANT = '22222222-2222-4222-8222-222222222222';

  beforeEach(() => {
    ledger = new MemoryLedger();
  });

  it('marketMakerSeedFund conserves (socket — ops seed door)', async () => {
    await ledger.post(recipes.marketMakerSeedFund({ assetId: 'USDT', amount: amt('100'), seedId: 'd26-mm' }));
    expect(formatAmount((await ledger.balance(marketMaker('USDT'))).amount)).toBe('100');
    expect(formatAmount((await ledger.balance(railBoundary('mm-seed', 'USDT'))).amount)).toBe('-100');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('futuresMarginAdd conserves (live — isolated re-leverage extra lock)', async () => {
    await ledger.post(recipes.deposit({ userId: USER, assetId: 'USDT', amount: amt('200'), rail: 'test', railRef: 'd26-add' }));
    await ledger.post(recipes.futuresMarginLock({ positionId: 'pos-1', userId: USER, assetId: 'USDT', amount: amt('100') }));
    await ledger.post(recipes.futuresMarginAdd({ positionId: 'pos-1', userId: USER, assetId: 'USDT', amount: amt('50'), sequence: 1 }));
    expect(formatAmount((await ledger.balance(userAvailable(USER, 'USDT'))).amount)).toBe('50');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('orderHoldAmend conserves (socket — qty-up extra hold, same pot as orderHold)', async () => {
    await ledger.post(recipes.deposit({ userId: USER, assetId: 'USDT', amount: amt('200'), rail: 'test', railRef: 'd26-amend' }));
    await ledger.post(recipes.orderHold({ orderId: 'o-1', userId: USER, assetId: 'USDT', amount: amt('100') }));
    await ledger.post(recipes.orderHoldAmend({ orderId: 'o-1', userId: USER, assetId: 'USDT', amount: amt('50'), sequence: 1 }));
    expect(formatAmount((await ledger.balance(userAvailable(USER, 'USDT'))).amount)).toBe('50');
    expect(formatAmount((await ledger.balance(orderHoldAccount(USER, 'USDT', 'o-1'))).amount)).toBe('150');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('futuresInsuranceTopup conserves (socket — no service posts it)', async () => {
    await ledger.post(recipes.deposit({ userId: USER, assetId: 'USDT', amount: amt('80'), rail: 'test', railRef: 'd26-ins' }));
    await ledger.post(
      recipes.feeCharge({
        chargeId: 'd26-fee',
        userId: USER,
        module: 'trade',
        mode: 'asset',
        assetId: 'USDT',
        amount: amt('80'),
      }),
    );
    await ledger.post(recipes.futuresInsuranceTopup({ topupId: 'd26-top', assetId: 'USDT', amount: amt('80') }));
    expect(formatAmount((await ledger.balance(insuranceFund('USDT'))).amount)).toBe('80');
    expect(formatAmount((await ledger.balance(houseFees('trade', 'USDT'))).amount)).toBe('0');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('chargebackOpen + shortfall conserves (socket — no service posts it)', async () => {
    await ledger.post(
      recipes.paymentCapture({
        paymentId: 'pay-d26',
        merchantId: MERCHANT,
        assetId: 'USDT',
        amount: amt('100'),
        rail: 'card-sandbox',
        railRef: 'ch_d26',
      }),
    );
    await ledger.post(recipes.deposit({ userId: USER, assetId: 'USDT', amount: amt('40'), rail: 'test', railRef: 'd26-cb-ins' }));
    await ledger.post(
      recipes.feeCharge({
        chargeId: 'd26-cb-fee',
        userId: USER,
        module: 'trade',
        mode: 'asset',
        assetId: 'USDT',
        amount: amt('40'),
      }),
    );
    await ledger.post(recipes.futuresInsuranceTopup({ topupId: 'd26-cb-top', assetId: 'USDT', amount: amt('40') }));

    await ledger.post(
      recipes.chargebackOpen({
        disputeId: 'disp-1',
        paymentId: 'pay-d26',
        merchantId: MERCHANT,
        merchantUserId: USER,
        assetId: 'USDT',
        fromClearing: amt('60'),
        fromMerchantBalance: amt('0'),
        rail: 'card-sandbox',
      }),
    );
    await ledger.post(
      recipes.chargebackShortfall({
        disputeId: 'disp-1',
        paymentId: 'pay-d26',
        merchantId: MERCHANT,
        assetId: 'USDT',
        amount: amt('40'),
        rail: 'card-sandbox',
      }),
    );
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('marketListingFee conserves (socket — D26-P1-M2 vendor fee)', async () => {
    await ledger.post(recipes.deposit({ userId: USER, assetId: 'USDT', amount: amt('25'), rail: 'test', railRef: 'd26-list' }));
    await ledger.post(
      recipes.marketListingFee({
        listingId: 'listing-d26',
        vendorUserId: USER,
        assetId: 'USDT',
        amount: amt('25'),
      }),
    );
    expect(formatAmount((await ledger.balance(userAvailable(USER, 'USDT'))).amount)).toBe('0');
    expect(formatAmount((await ledger.balance(houseFees('market', 'USDT'))).amount)).toBe('25');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('marketPremiumPlacement conserves (socket — D26-P1-M2 placement fee)', async () => {
    await ledger.post(recipes.deposit({ userId: USER, assetId: 'USDT', amount: amt('15'), rail: 'test', railRef: 'd26-prem' }));
    await ledger.post(
      recipes.marketPremiumPlacement({
        placementId: 'place-d26',
        listingId: 'listing-d26',
        vendorUserId: USER,
        assetId: 'USDT',
        amount: amt('15'),
      }),
    );
    expect(formatAmount((await ledger.balance(userAvailable(USER, 'USDT'))).amount)).toBe('0');
    expect(formatAmount((await ledger.balance(houseFees('market', 'USDT'))).amount)).toBe('15');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });
});
