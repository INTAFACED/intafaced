import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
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
  { name: 'academyPurchase', fingerprint: 'e2d6ee265438' },
  { name: 'academyPurchaseRefund', fingerprint: '0021da0c46b2' },
  { name: 'feeShareBudgetFund', fingerprint: '1614b9c960ce' },
  { name: 'feeShareOwe', fingerprint: '55401d114fa9' },
  { name: 'feeSharePayOut', fingerprint: '8c5f9df47085' },
  { name: 'partnerFeeSettle', fingerprint: 'fa297367e6cc' },
  { name: 'feeGiveBackOwe', fingerprint: '3c7e9fe3e86f' },
  { name: 'feeGiveBackPayOut', fingerprint: 'f7f6a98f3e44' },
  { name: 'merchantFeeEarn', fingerprint: '53ec059384aa' },
  { name: 'partnerFeeEarn', fingerprint: '516de354a608' },
  { name: 'sweepFeesToRewards', fingerprint: '873b3da0f77b' },
  { name: 'campaignRewardLock', fingerprint: 'f0feed8a2ad1' },
  { name: 'campaignRewardForfeit', fingerprint: '94ed87da9cc0' },
  { name: 'campaignBudgetFund', fingerprint: '3607a87cc562' },
  { name: 'rewardOwe', fingerprint: 'bd620178e273' },
  { name: 'rewardPayOut', fingerprint: '3855a6569770' },
  { name: 'rewardReclaim', fingerprint: '79c712b6683c' },
  { name: 'chargeEarn', fingerprint: '02e4c41e5372' },
  { name: 'chargeCollect', fingerprint: 'ecee8b78f69e' },
];

describe('D26-P2-11 recipe matrix inventory (live path closure)', () => {
  const inventory = buildRecipeMatrixInventory();

  it('covers every registry key exactly once with no broken promises', () => {
    expect(inventory.brokenPromises).toEqual([]);
    expect(inventory.recipes).toEqual(Object.keys(recipes).sort());
    expect(inventory.rows).toHaveLength(Object.keys(recipes).length);
    expect(inventory.live.length + inventory.sockets.length).toBe(inventory.recipes.length);
  });

  it('pins live vs §13 socket counts on tip (22 = 3 live + 19 socket)', () => {
    const counts = countByKind(inventory);
    expect(counts).toEqual({ live: 3, socket: 19 });
    expect(inventory.recipes).toHaveLength(22);
    expect(liveRecipeKeys(inventory)).toHaveLength(3);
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
