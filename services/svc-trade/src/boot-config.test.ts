import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { optionalProfitSourceFromConfig, profitSourceFromConfig } from './futures/profit-source.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

function parseEnvFile(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line.trim());
    if (m) out.set(m[1]!, m[2]!.trim());
  }
  return out;
}

function interpolate(raw: string, envFile: Map<string, string>): string {
  return raw.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::([-?])([^}]*))?\}/g, (_all, name: string, op: string, tail: string) => {
    const supplied = envFile.get(name);
    if (supplied !== undefined && supplied !== '') return supplied;
    return op === '-' ? tail : '';
  });
}

const unquote = (v: string) => v.replace(/^'(.*)'$/s, '$1').replace(/^"(.*)"$/s, '$1');

function composeEnvironmentFor(service: string, compose: string, envFile: Map<string, string>): Map<string, string> {
  const lines = compose.split(/\r?\n/);

  const anchors = new Map<string, Map<string, string>>();
  {
    let current: Map<string, string> | null = null;
    for (const line of lines) {
      const decl = /^x-[\w-]+:\s*&([\w-]+)\s*$/.exec(line);
      if (decl) {
        current = new Map();
        anchors.set(decl[1]!, current);
        continue;
      }
      if (/^\S/.test(line)) current = null;
      if (!current) continue;
      const kv = /^ {2}([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/.exec(line);
      if (kv) current.set(kv[1]!, interpolate(unquote(kv[2]!.trim()), envFile));
    }
  }

  const out = new Map<string, string>();
  let inService = false;
  let inEnv = false;
  for (const line of lines) {
    const svcDecl = /^ {2}([a-z][a-z0-9-]*):\s*$/.exec(line);
    if (svcDecl) {
      inService = svcDecl[1] === service;
      inEnv = false;
      continue;
    }
    if (!inService) continue;
    if (/^ {4}\S/.test(line)) inEnv = /^ {4}environment:/.test(line);
    if (!inEnv) continue;

    const merge = /^\s*<<:\s*(?:\[([^\]]+)\]|\*([\w-]+))/.exec(line);
    if (merge) {
      const names = merge[1] ? merge[1].split(',') : [merge[2]!];
      for (const raw of names) {
        for (const [k, v] of anchors.get(raw.trim().replace(/^\*/, '')) ?? []) out.set(k, v);
      }
      continue;
    }
    const kv = /^ {6}([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/.exec(line);
    if (kv) out.set(kv[1]!, interpolate(unquote(kv[2]!.trim()), envFile));
  }
  return out;
}

function composeServiceOwnEnvKeys(service: string, compose: string): string[] {
  const keys: string[] = [];
  let inService = false;
  let inEnv = false;
  for (const line of compose.split(/\r?\n/)) {
    const svcDecl = /^ {2}([a-z][a-z0-9-]*):\s*$/.exec(line);
    if (svcDecl) {
      inService = svcDecl[1] === service;
      inEnv = false;
      continue;
    }
    if (!inService) continue;
    if (/^ {4}\S/.test(line)) inEnv = /^ {4}environment:/.test(line);
    if (!inEnv) continue;
    const kv = /^ {6}([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/.exec(line);
    if (kv) keys.push(kv[1]!);
  }
  return keys;
}

const joinChains = (source: string) => source.replace(/\n\s*\./g, '.');

const DECLARATION = /([A-Z][A-Z0-9_]*)\s*:\s*(z\.[^\n]*)/g;

const isRequiredChain = (chain: string) => !/\.optional\s*\(/.test(chain) && !/\.default\s*\(/.test(chain);

function requiredEnvVars(): Set<string> {
  const configSrc = joinChains(read('packages/config/src/env.ts'));
  const slices = new Map<string, Set<string>>();
  for (const m of configSrc.matchAll(/export const (\w+EnvSchema)\s*=\s*z\.object\(\{([\s\S]*?)\n\}\)/g)) {
    const found = new Set<string>();
    for (const d of m[2]!.matchAll(DECLARATION)) {
      if (isRequiredChain(d[2]!)) found.add(d[1]!);
    }
    slices.set(m[1]!, found);
  }
  const composed = /export const serviceEnvSchema\s*=([\s\S]*?);/.exec(configSrc);
  if (composed) {
    const union = new Set<string>();
    for (const slice of composed[1]!.matchAll(/(\w+EnvSchema)/g)) for (const v of slices.get(slice[1]!) ?? []) union.add(v);
    slices.set('serviceEnvSchema', union);
  }

  const src = joinChains(read('services/svc-trade/src/env.ts'));
  const need = new Set<string>();
  for (const m of src.matchAll(/(\w+EnvSchema)/g)) for (const v of slices.get(m[1]!) ?? []) need.add(v);
  for (const m of src.matchAll(DECLARATION)) {
    if (isRequiredChain(m[2]!)) need.add(m[1]!);
    else need.delete(m[1]!);
  }
  return need;
}

const envExample = parseEnvFile(read('.env.example'));
const shipped = composeEnvironmentFor('svc-trade', read('docker-compose.apps.yml'), envExample);
const requiredVars = requiredEnvVars();

describe('svc-trade boots on shipped configuration', () => {
  it('every variable the schema REQUIRES actually arrives — secret-shaped or not', () => {
    const missing = [...requiredVars].filter((key) => {
      const value = shipped.get(key);
      return value === undefined || value === '';
    });
    expect(missing).toEqual([]);
  });

  it('the futures profit source wiring does not throw on the shipped value', () => {
    const shippedValue = shipped.get('TRADE_FUTURES_PROFIT_SOURCE');
    expect(shippedValue).toBe('house:futures-loss:available');
    expect(() => optionalProfitSourceFromConfig(shippedValue)).not.toThrow();
    const source = optionalProfitSourceFromConfig(shippedValue);
    expect(source).not.toBeNull();
    expect(source?.configured).toBe('house:futures-loss:available');
  });

  it('the strict constructor still refuses an unnamed account — the ADR rule is intact', () => {
    expect(() => profitSourceFromConfig('')).toThrow(/TRADE_FUTURES_PROFIT_SOURCE is not set/);
  });

  it('index.ts builds the profit source with the optional constructor', () => {
    const index = read('services/svc-trade/src/index.ts');
    expect(index).toMatch(/optionalProfitSourceFromConfig\(env\.TRADE_FUTURES_PROFIT_SOURCE\)/);
    expect(index).not.toMatch(/[^l]profitSourceFromConfig\(env\.TRADE_FUTURES_PROFIT_SOURCE\)/);
  });

  it('compose passes the profit source through with no default value', () => {
    expect(read('docker-compose.apps.yml')).toMatch(/TRADE_FUTURES_PROFIT_SOURCE:\s*\$\{TRADE_FUTURES_PROFIT_SOURCE:-\}/);
  });

  it('ships the copy fee-share law blank (owner figures are host-only, in the private records) while D26-P0-15 geo stays closed', async () => {
    const { parseCopyFeeShareLawJson } = await import('./copy/fee-share-law.js');
    const raw = shipped.get('TRADE_COPY_FEE_SHARE_LAW') ?? '';
    expect(raw).toBe('');
    const law = parseCopyFeeShareLawJson(raw);
    expect(law).toEqual({ published: false });
    const { requirePublishedCopyFeeShareLaw } = await import('./copy/fee-share-law.js');
    const { attributeCopyFeeShare } = await import('./copy/fee-share.js');
    const { presentCustomerCopyDesk } = await import('./copy/desk-status.js');
    const refusalCode = (fn: () => unknown): unknown => {
      try {
        fn();
      } catch (err) {
        return (err as { code?: unknown }).code;
      }
      return 'no refusal';
    };
    expect(refusalCode(() => requirePublishedCopyFeeShareLaw(law))).toBe('trade.copy_fee_share_blank');
    expect(
      refusalCode(() =>
        attributeCopyFeeShare({
          law,
          fillId: 'fill-1',
          leaderId: 'leader-1',
          followerId: 'follower-1',
          assetId: 'USDT',
          followerFillNotional: 1n,
          protocolFeeBps: 0,
          fillFeeAmount: 1n,
          roundTripsThisPeriod: 0,
          earningsPaidThisPeriod: 0n,
          feeShareKilled: false,
        }),
      ),
    ).toBe('trade.copy_fee_share_blank');
    const desk = presentCustomerCopyDesk({ mounted: true, fee: law, jurisdiction: { published: false }, placeEnabled: false });
    expect(desk.feeSharePublished).toBe(false);
    expect(desk.blockers).toContainEqual({ code: 'trade.copy_fee_share_blank' });
    const geoRaw = shipped.get('TRADE_COPY_JURISDICTION_LAW') ?? '';
    const { parseCopyJurisdictionLawJson } = await import('./copy/fee-share-law.js');
    const geo = parseCopyJurisdictionLawJson(geoRaw);
    expect(geo).toEqual({ published: false });
  });

  it('ships PTX-M21 fee schedule unpublished (blank is refuse, never invent bps)', async () => {
    const { parseFeeScheduleJson } = await import('./spot/fee-schedule.js');
    const raw = shipped.get('TRADE_FEE_SCHEDULE') ?? '';
    expect(parseFeeScheduleJson(raw)).toEqual({ published: false });
  });

  it('the secrets compose refuses to start without are present in .env.example', () => {
    for (const key of ['EDGE_PRINCIPAL_SECRET', 'INTERNAL_SERVICE_SECRET']) {
      expect(envExample.get(key), `${key} missing from .env.example`).toBeTruthy();
      expect(shipped.get(key)).toBeTruthy();
    }
  });
});

describe('the shipped configuration does not turn futures on', () => {
  it('hands the container futures OFF on a clean clone', () => {
    expect(shipped.has('TRADE_FUTURES_ENABLED')).toBe(true);
    expect(shipped.get('TRADE_FUTURES_ENABLED')).toBe('false');
  });

  it('declares the env default as false, so a deployment that never mentions it gets nothing', () => {
    const src = joinChains(read('services/svc-trade/src/env.ts'));
    const decl = /TRADE_FUTURES_ENABLED:\s*(z\.[^\n]*)/.exec(src);
    expect(decl, 'TRADE_FUTURES_ENABLED is not declared in svc-trade/src/env.ts').not.toBeNull();
    expect(decl![1]).toContain('.default(false)');
    expect(decl![1]).not.toContain('.default(true)');
  });

  it('defaults TradeServiceOptions.futuresEnabled to false in the constructor', () => {
    const src = read('services/svc-trade/src/spot/trade-service.ts');
    expect(src).toMatch(/this\.futuresEnabled\s*=\s*options\.futuresEnabled\s*\?\?\s*false;/);
  });

  it('passes the env flag into the service rather than leaving it at the default', () => {
    expect(read('services/svc-trade/src/index.ts')).toMatch(/futuresEnabled:\s*env\.TRADE_FUTURES_ENABLED/);
  });
});

describe('the shipped configuration does not turn futures jobs on', () => {
  it('hands the container jobs OFF on a clean clone', () => {
    expect(shipped.has('TRADE_FUTURES_JOBS_ENABLED')).toBe(true);
    expect(shipped.get('TRADE_FUTURES_JOBS_ENABLED')).toBe('false');
  });

  it('declares the env default as false, so a deployment that never mentions it gets nothing', () => {
    const src = joinChains(read('services/svc-trade/src/env.ts'));
    const decl = /TRADE_FUTURES_JOBS_ENABLED:\s*(z\.[^\n]*)/.exec(src);
    expect(decl, 'TRADE_FUTURES_JOBS_ENABLED is not declared in svc-trade/src/env.ts').not.toBeNull();
    expect(decl![1]).toContain('.default(false)');
    expect(decl![1]).not.toContain('.default(true)');
  });

  it('passes the env flag into startFuturesJobs rather than leaving jobs implied on', () => {
    expect(read('services/svc-trade/src/index.ts')).toMatch(/enabled:\s*env\.TRADE_FUTURES_JOBS_ENABLED/);
  });
});

describe('the shipped configuration does not turn the venue mark stream on', () => {
  it('hands the container the stream OFF on a clean clone', () => {
    expect(shipped.has('TRADE_VENUE_MARK_STREAM')).toBe(true);
    expect(shipped.get('TRADE_VENUE_MARK_STREAM')).toBe('false');
  });

  it('declares the env default as false, so a deployment that never mentions it gets nothing', () => {
    const src = joinChains(read('services/svc-trade/src/env.ts'));
    const decl = /TRADE_VENUE_MARK_STREAM:\s*(z\.[^\n]*)/.exec(src);
    expect(decl, 'TRADE_VENUE_MARK_STREAM is not declared in svc-trade/src/env.ts').not.toBeNull();
    expect(decl![1]).toContain('.default(false)');
    expect(decl![1]).not.toContain('.default(true)');
  });

  it('passes the env flag into /health venueLatency rather than implying a live stream', () => {
    expect(read('services/svc-trade/src/index.ts')).toMatch(/streamEnabled:\s*env\.TRADE_VENUE_MARK_STREAM/);
  });
});

describe('the shipped configuration does not invent a venue mark map', () => {
  it('hands the container empty venue id and empty symbol map on a clean clone', () => {
    expect(shipped.get('TRADE_VENUE_MARK_VENUE')).toBe('');
    expect(shipped.get('TRADE_VENUE_MARK_SYMBOLS')).toBe('');
  });
});

describe('the shipped configuration does not invent a funding market list', () => {
  it('declares TRADE_FUTURES_FUNDING_MARKET_IDS default empty', () => {
    const src = joinChains(read('services/svc-trade/src/env.ts'));
    expect(src).toMatch(/TRADE_FUTURES_FUNDING_MARKET_IDS:\s*z\.string\(\)\.default\(''\)/);
  });

  it('compose pins TRADE_FUTURES_FUNDING_MARKET_IDS empty rather than omitting it', () => {
    expect(read('docker-compose.apps.yml')).toMatch(/TRADE_FUTURES_FUNDING_MARKET_IDS:\s*\$\{TRADE_FUTURES_FUNDING_MARKET_IDS:-\}/);
    expect(shipped.get('TRADE_FUTURES_FUNDING_MARKET_IDS')).toBe('');
  });
});

describe('the shipped configuration does not inject an 8h funding interval', () => {
  it('compose pins TRADE_FUTURES_FUNDING_INTERVAL_MS empty rather than 8h', () => {
    expect(read('docker-compose.apps.yml')).toMatch(/TRADE_FUTURES_FUNDING_INTERVAL_MS:\s*\$\{TRADE_FUTURES_FUNDING_INTERVAL_MS:-\}/);
    expect(read('docker-compose.apps.yml')).not.toMatch(/28_?800_?000|28800000/);
    expect(shipped.get('TRADE_FUTURES_FUNDING_INTERVAL_MS')).toBe('');
  });
});

function envTsTradeKeys(pattern: RegExp): string[] {
  const src = joinChains(read('services/svc-trade/src/env.ts'));
  return [...new Set([...src.matchAll(pattern)].map((m) => m[1]!))];
}

describe('the shipped configuration passes MM seed and algo job flags into svc-trade', () => {
  const mmSeedKeys = envTsTradeKeys(/\b(TRADE_MM_SEED_[A-Z0-9_]+)\s*:/g);
  const algoKeys = envTsTradeKeys(/\b(TRADE_ALGO_ENABLED|TRADE_ALGO_JOBS_ENABLED|TRADE_ALGO_JOBS_INTERVAL_MS)\s*:/g);
  const convertKeys = envTsTradeKeys(/\b(TRADE_CONVERT_ENABLED|TRADE_CONVERT_SPREAD_BPS|TRADE_CONVERT_QUOTE_TTL_MS)\s*:/g);

  it('compose svc-trade block names every TRADE_MM_SEED_* and TRADE_ALGO_* job flag from env.ts', () => {
    for (const name of [...mmSeedKeys, ...algoKeys, ...convertKeys]) {
      expect(shipped.has(name), `${name} missing from svc-trade compose environment`).toBe(true);
    }
  });

  it('lists each svc-trade compose environment key once', () => {
    const keys = composeServiceOwnEnvKeys('svc-trade', read('docker-compose.apps.yml'));
    expect(keys.length).toBe(new Set(keys).size);
  });

  it('hands the container seed OFF and empty markets/mids/bps on a clean clone', () => {
    expect(shipped.get('TRADE_MM_SEED_ENABLED')).toBe('false');
    expect(shipped.get('TRADE_MM_SEED_MID_FROM_VENUE')).toBe('false');
    expect(shipped.get('TRADE_MM_SEED_MARKETS')).toBe('');
    expect(shipped.get('TRADE_MM_SEED_MIDS')).toBe('');
    expect(shipped.get('TRADE_MM_SEED_HALF_SPREAD_BPS')).toBe('');
    expect(shipped.get('TRADE_MM_SEED_STEP_BPS')).toBe('');
  });

  it('hands the container algo jobs OFF on a clean clone', () => {
    expect(shipped.get('TRADE_ALGO_JOBS_ENABLED')).toBe('false');
  });

  it('hands the container convert ON and empty spread/TTL on a clean clone', () => {
    expect(shipped.get('TRADE_CONVERT_ENABLED')).toBe('true');
    expect(shipped.get('TRADE_CONVERT_SPREAD_BPS')).toBe('');
    expect(shipped.get('TRADE_CONVERT_QUOTE_TTL_MS')).toBe('');
  });
});

describe('the shipped configuration passes OTC desk flags into svc-trade', () => {
  const otcKeys = envTsTradeKeys(/\b(TRADE_OTC_DESK_LAW|TRADE_OTC_MIDS|TRADE_OTC_MID_FROM_VENUE|TRADE_OTC_VENUE_SYMBOLS)\s*:/g);

  it('compose svc-trade block names every TRADE_OTC_* flag from env.ts', () => {
    for (const name of otcKeys) {
      expect(shipped.has(name), `${name} missing from svc-trade compose environment`).toBe(true);
    }
  });

  it('hands the container empty law, empty mids, venue OFF, empty symbols on a clean clone', () => {
    expect(shipped.get('TRADE_OTC_DESK_LAW')).toBe('');
    expect(shipped.get('TRADE_OTC_MIDS')).toBe('');
    expect(shipped.get('TRADE_OTC_MID_FROM_VENUE')).toBe('false');
    expect(shipped.get('TRADE_OTC_VENUE_SYMBOLS')).toBe('');
  });
});

describe('the shipped configuration passes options settlement-asset-law into svc-trade', () => {
  const optionsAssetLawKeys = envTsTradeKeys(/\b(TRADE_OPTIONS_SETTLEMENT_ASSET_LAW)\s*:/g);

  it('compose svc-trade block names TRADE_OPTIONS_SETTLEMENT_ASSET_LAW', () => {
    for (const name of optionsAssetLawKeys) {
      expect(shipped.has(name), `${name} missing from svc-trade compose environment`).toBe(true);
    }
  });

  it('hands the container empty settlement-asset-law on a clean clone', () => {
    expect(shipped.get('TRADE_OPTIONS_SETTLEMENT_ASSET_LAW')).toBe('');
  });
});

describe('the shipped configuration passes TRADE_MARKET_SLIPPAGE_CAP_BPS into svc-trade', () => {
  it('declares no invented 200 default', () => {
    const src = joinChains(read('services/svc-trade/src/env.ts'));
    const decl = /TRADE_MARKET_SLIPPAGE_CAP_BPS:\s*(z\.[^\n]*)/.exec(src);
    expect(decl, 'TRADE_MARKET_SLIPPAGE_CAP_BPS is not declared in svc-trade/src/env.ts').not.toBeNull();
    expect(decl![1]).not.toContain('.default(' + '200)');
    expect(src).toMatch(/TRADE_CONVERT_SPREAD_BPS:[\s\S]*?\.default\(''\)/);
    expect(src).not.toMatch(new RegExp('TRADE_CONVERT_SPREAD_BPS:[\\s\\S]{0,200}\\.default\\(' + '10\\)'));
    expect(src).toMatch(/TRADE_CONVERT_QUOTE_TTL_MS:[\s\S]*?\.default\(''\)/);
    expect(src).not.toMatch(new RegExp('TRADE_CONVERT_QUOTE_TTL_MS:[\\s\\S]{0,200}\\.default\\(' + '15000\\)'));
  });

  it('hands the container empty cap on a clean clone', () => {
    expect(shipped.get('TRADE_MARKET_SLIPPAGE_CAP_BPS')).toBe('');
  });
});
