// garden/no-own-market-read on planted files: own-book hooks (`useMarkets`, `useTickers`), raw `/markets` reads
// (direct or through a same-file const) and hardcoded default pair links (including lowercase and URI-encoded spellings)
// fire outside `apps/customer/src/data/market-catalogue.ts` and name the catalogue fix; the catalogue itself, hook
// definitions, venue reads, dynamic pair links, tests and other apps stay quiet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { countOf, countPlanted } from '../count-rule.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const OXLINT = join(ROOT, 'node_modules', '.bin', 'oxlint');
const skip = !existsSync(OXLINT) && 'no node_modules';
const RULE = 'garden/no-own-market-read';

/** oxlint's JSON diagnostics over planted files, linted with the root config. */
function lint(files) {
  const config = JSON.parse(readFileSync(join(ROOT, '.oxlintrc.json'), 'utf8'));
  const dir = mkdtempSync(join(tmpdir(), 'garden-own-market-'));
  try {
    writeFileSync(join(dir, '.oxlintrc.json'), JSON.stringify({ ...config, jsPlugins: config.jsPlugins.map((p) => join(ROOT, p)) }));
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
    let out = '';
    try {
      out = execFileSync(OXLINT, ['-c', '.oxlintrc.json', '--format', 'json', ...Object.keys(files)], { cwd: dir, encoding: 'utf8' });
    } catch (e) {
      out = String(e.stdout ?? '');
    }
    return JSON.parse(out).diagnostics ?? [];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('planted callers of useMarkets and useTickers (direct, aliased, member, re-export) fire and name the catalogue', skip, () => {
  const diagnostics = lint({
    'apps/customer/src/screens/trade/new-room/Room.tsx': [
      "import { useMarkets, useTickers as readOwnTickers } from '../../../data';",
      'export function Room(data: { useTickers: () => unknown }) {',
      '  const a = useMarkets();',
      '  const b = readOwnTickers();',
      '  const c = data.useTickers();',
      '  return [a, b, c];',
      '}',
      '',
    ].join('\n'),
    'apps/customer/src/screens/trade/new-room/deps.ts': "export { useMarkets, useTickers } from '../../../data';\n",
  });
  const counted = countOf(diagnostics, RULE);
  assert.deepEqual(counted.files, {
    'apps/customer/src/screens/trade/new-room/Room.tsx': 3,
    'apps/customer/src/screens/trade/new-room/deps.ts': 2,
  });
  for (const d of diagnostics.filter((x) => x.code === 'garden(no-own-market-read)'))
    assert.match(d.message, /useMarketCatalogue.*market-catalogue\.ts/u);
});

test(
  'planted raw /markets reads (direct and same-file const paths for api.rest, client.get, fetch) fire and name the catalogue',
  skip,
  () => {
    const diagnostics = lint({
      'apps/customer/src/screens/trade/new-room/data.ts': [
        "const MARKETS_PATH = '/markets';",
        "export const a = (api: any, s: any) => api.rest('/markets', s, { query: { limit: 500 } });",
        'export const b = (env: any, s: any, n: number) => env.api.rest(`/markets?limit=${n}`, s);',
        "export const c = (client: any) => client.get('/api/v1/markets');",
        "export const d = () => fetch('/api/v1/markets?limit=500');",
        'export const e = (base: string) => window.fetch(`${base}/api/v1/markets`);',
        'export const f = (api: any, s: any) => api.rest(MARKETS_PATH, s);',
        'export function g(api: any, s: any) {',
        "  const url = '/api/v1/markets';",
        '  return fetch(url);',
        '}',
        'export const h = (api: any, s: any) => api.rest(LATER_CONST, s);',
        "const LATER_CONST = '/markets?limit=500';",
        '',
      ].join('\n'),
    });
    const counted = countOf(diagnostics, RULE);
    assert.equal(counted.total, 8);
    assert.deepEqual(counted.files, { 'apps/customer/src/screens/trade/new-room/data.ts': 8 });
    for (const d of diagnostics.filter((x) => x.code === 'garden(no-own-market-read)')) assert.match(d.message, /market-catalogue\.ts/u);
  },
);

test(
  'planted hardcoded default pair links (uppercase, lowercase, URI-encoded and templates) fire and name /trade and the catalogue',
  skip,
  () => {
    const diagnostics = lint({
      'apps/customer/src/screens/trade/new-room/Links.tsx': [
        "import { defaultDeskPair } from '../../../app/navigation';",
        'export function Links({ pair }: { pair?: string }) {',
        '  return (',
        '    <div>',
        '      <a href="/trade/spot/BTC-USDT">Spot</a>',
        '      <a href="/trade/spot/btc-usdt">Lowercase</a>',
        '      <a href="/trade/spot/BTC-USDC?side=sell">Sell</a>',
        '      <a href="/trade/futures/BTC-PERP">Perp</a>',
        '      <a href="/trade/futures/btc-perp">Lowercase perp</a>',
        '      <a href="/exchange/ETH-USDT">Legacy</a>',
        '      <a href="/exchange/BTC%2FUSDT">Encoded</a>',
        '      <a href="/exchange/btc%2fusdt?x=1">Lowercase encoded</a>',
        '      <a href={`/trade/spot/${defaultDeskPair}`}>Default</a>',
        "      <a href={`/trade/spot/${(pair ?? 'BTC/USDT').replace('/', '-')}`}>Fallback</a>",
        '    </div>',
        '  );',
        '}',
        '',
      ].join('\n'),
    });
    const counted = countOf(diagnostics, RULE);
    assert.equal(counted.total, 10);
    assert.deepEqual(counted.files, { 'apps/customer/src/screens/trade/new-room/Links.tsx': 10 });
    for (const d of diagnostics.filter((x) => x.code === 'garden(no-own-market-read)'))
      assert.match(d.message, /\/trade.*market-catalogue\.ts/u);
  },
);

test('the catalogue itself, hook definitions, venue reads, dynamic pair links, tests and other apps stay quiet', skip, () => {
  const { total, files } = countPlanted(RULE, {
    'apps/customer/src/data/market-catalogue.ts': [
      "import { useMarkets, useTickers } from './hooks';",
      'export function useMarketCatalogue() {',
      '  return { own: useMarkets({ includeClosed: true }), tickers: useTickers() };',
      '}',
      '',
    ].join('\n'),
    'apps/customer/src/data/hooks.ts': [
      'export function useMarkets() { return []; }',
      'export function useTickers() { return {}; }',
      '',
    ].join('\n'),
    'apps/customer/src/features/trade/venue-api.ts': [
      'export const read = (p: string) => api.rest(`/venue${p}`);',
      "export const markets = () => read('/markets');",
      "export const direct = (api: any) => api.rest('/venue/markets');",
      "export const states = () => fetch('/api/v1/venue/market-states');",
      '',
    ].join('\n'),
    'apps/customer/src/screens/trade/new-room/Clean.tsx': [
      'export const route = "/trade/spot/:pair";',
      'export const perpsRoute = "/trade/futures/:pair";',
      'export const subRoute = "/trade/futures/open-orders";',
      'export const root = "/trade";',
      'export const dynamic = (symbol: string) => `/trade/spot/${encodeURIComponent(symbol)}`;',
      'export const perp = (symbol: string) => `/trade/futures/${encodeURIComponent(symbol)}`;',
      'export const detail = (id: string) => `/markets/${id}`;',
      "const PATH = '/markets';",
      'export function shadowed(api: any, s: any) {',
      "  const PATH = '/venue/markets';",
      '  return api.rest(PATH, s);',
      '}',
      '',
    ].join('\n'),
    'apps/customer/src/screens/trade/new-room/Room.test.tsx': [
      'export const a = () => useMarkets();',
      "export const b = (api: any) => api.rest('/markets');",
      "export const c = '/trade/spot/BTC-USDT';",
      '',
    ].join('\n'),
    'apps/admin/src/lib/markets.ts': [
      'export const a = () => useMarkets();',
      "export const b = (api: any) => api.rest('/markets');",
      "export const c = '/trade/spot/BTC-USDT';",
      '',
    ].join('\n'),
  });
  assert.equal(total, 0, JSON.stringify(files));
});

test('garden/no-own-market-read is ratcheted in ratchet.json failInAddedFiles', () => {
  const ratchet = JSON.parse(readFileSync(join(ROOT, 'tooling/lint/ratchet.json'), 'utf8'));
  assert.ok(
    (ratchet.failInAddedFiles ?? []).includes(RULE),
    `${RULE} must be listed in tooling/lint/ratchet.json failInAddedFiles so added files cannot introduce own-book reads`,
  );
});
