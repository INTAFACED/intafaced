/**
 * D26-P2-11 — Ledger recipe matrix closed for live paths.
 *
 * Done bar: every money path → named recipe or explicit §13.
 * Executed inventory tests (not a docs tip-bump): build the matrix, pin
 * live/socket partitions, prove socket recipes still conserve on MemoryLedger,
 * and scan services/ so a socket cannot silently gain a production caller,
 * and a recipe nothing posts cannot pass as live, without this suite turning red.
 */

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

/** Stable pin for socket reasons — same 12-hex shape as event-wiring. */
function reasonFingerprint(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 12);
}

/** Collect `recipes.<name>` references from production (non-test) TypeScript under services/. */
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
      if (!ent.endsWith('.ts') || ent.endsWith('.test.ts') || ent.endsWith('.d.ts')) continue;
      // Comments are not callers. `length`/`has` are Array/Set methods on a local.
      const src = readFileSync(full, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
      const rel = relative(repoRoot, full).replace(/\\/g, '/');
      // A recipe built in the caller (`recipes.<name>`), or named on svc-ledger's postRecipe door, which runs it: in a
      // `postRecipe({ recipe: '<name>'` call, or in any `{ recipe: '<name>'` call a file importing or calling the door
      // builds (the custody check's rule, `tooling/ci/custody-layer-check.mjs`).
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

  // A Rust service (`crates/svc-<x>`) sends a recipe through its client's `.post_recipe(`: in a file that calls it, each
  // string literal naming a recipe, and each `Recipe::<Name>` variant it builds (crates/svc-agents), is a caller. Its tests (the `#[cfg(test)]` module, and `tests/`) are not production.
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
    // The crate's recipe wrappers: a `fn` with a `recipe: &str` parameter in a file that posts (crates/svc-bank's
    // `loans::service::post`). A file that hands one a string literal naming a recipe is that recipe's caller too.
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

/** Frozen 12-hex digests. Editing a socket reason must change reasonFingerprint(row.reason) and fail the pin. */
const PINNED_SOCKETS: readonly { name: RecipeName; fingerprint: string }[] = [
  { name: 'marketMakerSeedFund', fingerprint: 'f0ed307f9c4c' },
  { name: 'tradeFillFeeCorrection', fingerprint: '1948c544d9f1' },
  { name: 'orderHoldAmend', fingerprint: 'eb8454c78c05' },
  { name: 'marketListingFee', fingerprint: 'c6b5159bbd35' },
  { name: 'marketPremiumPlacement', fingerprint: 'ef52f37a4786' },
  { name: 'buybackOrderHold', fingerprint: '30408fba090e' },
  { name: 'buybackOrderHoldRelease', fingerprint: '10956b0267e4' },
  { name: 'buybackTakerFill', fingerprint: 'feb69e826223' },
  { name: 'bankTransferReversal', fingerprint: '56a8770216cd' },
  { name: 'feeSharePayOut', fingerprint: '8c5f9df47085' },
  { name: 'partnerFeeSettle', fingerprint: 'fa297367e6cc' },
  { name: 'feeGiveBackOwe', fingerprint: '3c7e9fe3e86f' },
  { name: 'feeGiveBackPayOut', fingerprint: 'f7f6a98f3e44' },
  { name: 'subAccountTransfer', fingerprint: 'aaa5700f0086' },
];

/**
 * svc-trade's buyback door places these, but svc-ledger has not granted svc-trade the three recipes yet. Until that
 * grant lands and the rows turn live, a key-signed (S2S v3 keypair) post is refused at the ledger; a shared-secret post
 * is only logged there as a binding violation.
 */
const BUYBACK_PLACE = 'services/svc-trade/src/spot/trade-service/buyback.ts';
const BUYBACK_ORDER = 'services/svc-trade/src/spot/buyback-order.ts';
const BUYBACK_FILLS = 'services/svc-trade/src/spot/trade-service/fills.ts';
const SOCKET_CALLER_ALLOWLIST: ReadonlyMap<RecipeName, readonly string[]> = new Map([
  ['buybackOrderHold', [BUYBACK_PLACE]],
  ['buybackOrderHoldRelease', [BUYBACK_ORDER]],
  ['buybackTakerFill', [BUYBACK_FILLS]],
]);

describe('D26-P2-11 recipe matrix inventory (live path closure)', () => {
  const inventory = buildRecipeMatrixInventory();

  it('covers every registry key exactly once with no broken promises', () => {
    expect(inventory.brokenPromises).toEqual([]);
    expect(inventory.recipes).toEqual(Object.keys(recipes).sort());
    expect(inventory.rows).toHaveLength(Object.keys(recipes).length);
    expect(inventory.live.length + inventory.sockets.length).toBe(inventory.recipes.length);
  });

  it('pins live vs §13 socket counts on tip (107 = 93 live + 14 socket)', () => {
    const counts = countByKind(inventory);
    expect(counts).toEqual({ live: 93, socket: 14 });
    expect(inventory.recipes).toHaveLength(107);
    expect(liveRecipeKeys(inventory)).toHaveLength(93);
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

  it('production scan: live recipes have callers; socket callers stay explicitly allowlisted', () => {
    const callers = scanProductionRecipeCallers();
    for (const name of inventory.live) {
      const posters = callers.get(name) ?? [];
      expect(posters, `live recipe ${name} has no production caller: wire it, or give it a §13 row in RECIPE_SOCKETS`).not.toEqual([]);
    }
    for (const name of inventory.sockets) {
      expect([...(callers.get(name) ?? [])].sort(), `socket recipe ${name} has an unexpected production caller`).toEqual(
        [...(SOCKET_CALLER_ALLOWLIST.get(name) ?? [])].sort(),
      );
    }
    // No production caller outside the matrix (would mean a hand-named recipe).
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

  it('futuresInsuranceTopup conserves (live — the trade operator desk top-up door)', async () => {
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

  it('chargebackOpen + shortfall conserves (live — svc-pay chargeback-ledger)', async () => {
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
    // Seed insurance so shortfall has a pot (same pattern as chargeback.test.ts).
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
