// Fetches Hyperliquid Mainnet public market metadata ONCE into scratch/meta/market-meta.json
// Strictly read-only, strictly < 450 weight/min.
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const SCRATCH = path.resolve(process.argv[2]);
const INFO_URL = 'https://api.hyperliquid.xyz/info';

const windowSpent = [];
const MAX_WEIGHT_PER_MIN = 250;

async function budget(w) {
  for (;;) {
    const now = Date.now();
    while (windowSpent.length > 0 && now - windowSpent[0].at >= 61_000) windowSpent.shift();
    const used = windowSpent.reduce((s, e) => s + e.w, 0);
    if (used + w <= MAX_WEIGHT_PER_MIN) {
      windowSpent.push({ at: now, w });
      return;
    }
    const wait = 61_000 - (now - windowSpent[0].at) + 100;
    await sleep(Math.min(wait, 5000));
  }
}

async function info(body, weight = 20) {
  await budget(weight);
  const res = await fetch(INFO_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  if (res.status === 429) {
    await sleep(30_000);
    return info(body, weight);
  }
  if (!res.ok) throw new Error(`${body.type} HTTP ${res.status}`);
  return res.json();
}

async function main() {
  const out = { fetchedAtMs: Date.now() };
  out.meta = await info({ type: 'meta' }, 20);
  out.spotMeta = await info({ type: 'spotMeta' }, 20);
  out.spotMetaAndAssetCtxs = await info({ type: 'spotMetaAndAssetCtxs' }, 20);
  out.allPerpMetas = await info({ type: 'allPerpMetas' }, 20);
  out.perpDexs = await info({ type: 'perpDexs' }, 20);
  out.predictedFundings = await info({ type: 'predictedFundings' }, 20);
  out.perpConciseAnnotations = await info({ type: 'perpConciseAnnotations' }, 20).catch(() => null);
  out.allMids = {};
  out.metaAndAssetCtxs = {};
  out.perpsAtOpenInterestCap = {};

  const dexNames = out.perpDexs.map((d) => (d === null ? '' : d.name)).filter((x) => typeof x === 'string');
  console.log('DEX names:', dexNames);
  for (const dex of dexNames) {
    const q = dex === '' ? {} : { dex };
    out.allMids[dex] = await info({ type: 'allMids', ...q }, 2);
    out.metaAndAssetCtxs[dex] = await info({ type: 'metaAndAssetCtxs', ...q }, 20);
    out.perpsAtOpenInterestCap[dex] = await info({ type: 'perpsAtOpenInterestCap', ...q }, 20).catch(() => []);
  }
  const lists = 'https://stats-data.hyperliquid.xyz/Mainnet/';
  for (const name of ['leaderboard', 'vaults']) {
    const res = await fetch(lists + name, { signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`${name} HTTP ${res.status}`);
    fs.writeFileSync(path.join(SCRATCH, `${name}.json`), await res.text());
  }
  const dest = path.join(SCRATCH, 'meta', 'market-meta.json');
  fs.writeFileSync(dest, JSON.stringify(out));
  console.log('Saved market-meta.json:', {
    perpCount: out.meta.universe.length,
    spotTokenCount: out.spotMeta.tokens.length,
    spotPairCount: out.spotMeta.universe.length,
    dexCount: dexNames.length,
    dexMarkets: Object.fromEntries(dexNames.map((d) => [d || 'main', out.metaAndAssetCtxs[d]?.[0]?.universe?.length ?? 0])),
    dexCollateralTokens: Object.fromEntries(
      dexNames.map((d) => {
        const tokIdx = out.metaAndAssetCtxs[d]?.[0]?.collateralToken ?? 0;
        const tok = out.spotMeta.tokens.find((t) => t.index === tokIdx);
        return [d || 'main', `${tokIdx}:${tok?.name ?? '?'}`];
      }),
    ),
    predictionPairs: out.spotMetaAndAssetCtxs[1].filter((c) => /^[#+]/.test(c.coin)).length,
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
