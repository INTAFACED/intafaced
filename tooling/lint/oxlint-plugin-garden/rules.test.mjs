import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { countOf } from '../count-rule.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const OXLINT = join(ROOT, 'node_modules', '.bin', 'oxlint');
const skip = !existsSync(OXLINT) && 'no node_modules';
const SCREEN = 'apps/customer/src/features/trade/screen/futures/Planted.tsx';
const NEXT = 'apps/customer/src/next/ui/glass/Planted.tsx';
const TRADE = 'services/svc-trade/src/spot/planted.ts';
const JOURNEY = 'apps/customer/tests/real-app/J-x-01.pw.mjs';

const CASES = [
  {
    rule: 'no-raw-ledger-post',
    fault: { [TRADE]: 'export const pay = (ledger: { post(r: unknown): unknown }, r: unknown) => ledger.post(r);\n' },
    right: { [TRADE]: 'export const pay = (ledger: { postRecipe(r: unknown): unknown }, r: unknown) => ledger.postRecipe(r);\n' },
  },
  {
    rule: 'hold-release-door',
    fault: { [TRADE]: "export const call = { recipe: 'orderHoldRelease', input: {} };\n" },
    right: {
      'services/svc-trade/src/spot/trade-service/hold-release.ts': "export const call = { recipe: 'orderHoldRelease', input: {} };\n",
    },
  },
  // Each way to hold an exchange and send to it: by its name, by what gives it, by its type, and with its `submit` taken out of it.
  ...[
    'export const go = async (deps, p, s) => deps.venue.submit(p, s);\n',
    'export const go = async (door, p, s) => (await door.venue()).submit(p, s);\n',
    'export async function go(door, p, s) {\n  const at = await door.venue();\n  return at.submit(p, s);\n}\n',
    'export async function go(door, p, s) {\n  const { submit } = await door.venue();\n  return submit(p, s);\n}\n',
    'export const go = (at: UserVenue, p: never, s: never) => at.submit(p, s);\n',
    "export const go = (venue, p, s) => venue['submit'](p, s);\n",
    'export const sender = (venue) => venue.submit.bind(venue);\n',
  ].map((fault) => ({
    rule: 'venue-send-door',
    fault: { [TRADE]: fault },
    right: { [TRADE]: 'export const go = async (door, who, key, s) => door.submit(who, key, s);\n' },
  })),
  {
    rule: 'venue-send-door',
    fault: {
      'services/svc-trade/src/venue/user-venue-door.ts':
        'export const one = async (venue, p, s) => venue.submit(p, s);\nexport const two = async (venue, p, s) => venue.submit(p, s);\n',
    },
    // In a folder of its own: both samples carry the one name the rule knows.
    right: { 'right/services/svc-trade/src/venue/user-venue-door.ts': 'export const one = async (venue, p, s) => venue.submit(p, s);\n' },
  },
  {
    rule: 'no-unheard-send',
    fault: { [TRADE]: 'export function go(venue, order) {\n  venue.placeOrder(order);\n}\n' },
    right: { [TRADE]: 'export async function go(venue, order) {\n  await venue.placeOrder(order);\n}\n' },
  },
  {
    rule: 'no-unheard-send',
    fault: { [TRADE]: 'export async function go(door, key, sig) {\n  await door.submit(key, sig).catch(() => undefined);\n}\n' },
    right: { [TRADE]: 'export async function go(door, key, sig, log) {\n  await door.submit(key, sig).catch((e) => log.warn(e));\n}\n' },
  },
  {
    rule: 'no-unheard-send',
    fault: { [NEXT]: 'export const go = (pay, r, say) => {\n  void pay.send(r).then((o) => say(o.words));\n};\n' },
    right: {
      [NEXT]:
        'export const go = (pay, r, say) => {\n  void pay.send(r).catch(() => null).then((o) => say(o ? o.words : "No answer yet."));\n' +
        '  void pay.send(r).then((o) => say(o.words), () => say("No answer yet."));\n};\n',
    },
  },
  {
    rule: 'no-made-up-principal',
    fault: { [TRADE]: "export const a = (userId) => ({ userId, scopes: ['trade:write'], tier: 'basic' });\n" },
    right: { [TRADE]: "export const a = (userId, tier) => ({ userId, scopes: ['trade:write'], tier });\n" },
  },
  {
    rule: 'no-random-request-key',
    fault: { [SCREEN]: 'export const send = () => ({ idempotencyKey: crypto.randomUUID() });\n' },
    right: { [SCREEN]: 'export const send = (hash: string) => ({ idempotencyKey: `deposit:crypto-native:${hash}` });\n' },
  },
  {
    rule: 'no-own-venue-number',
    fault: { [SCREEN]: 'export const bps = (status) => status.closeSlippageBps ?? 500;\n' },
    right: { [SCREEN]: 'export const bps = (status) => status.closeSlippageBps ?? null;\n' },
  },
  {
    rule: 'unread-is-not-empty',
    fault: { [TRADE]: 'export const fills = (v) => v.fills().catch(() => []);\n' },
    right: { [TRADE]: 'export const fills = (v) => v.fills();\n' },
  },
  ...['known(x)?.list', 'useKnown(x)', 'valueOf(x)'].map((read) => ({
    rule: 'unread-is-not-empty',
    fault: { 'apps/customer/src/next/ui/planted.ts': `export const all = (x) => ${read} ?? [];\n` },
    right: { 'apps/customer/src/next/ui/planted.ts': 'export const all = (x) => someRead(x);\n' },
  })),
  ...[
    ['useKnown(x)?.length ?? 0', 'useKnown(x)?.length ?? null'],
    ["'value' in x ? x.value.map((one) => one.id) : []", "'value' in x ? x.value.map((one) => one.id) : null"],
    ["({ result: 'refused', code: 'next.no_answer', words: 'No.' })", "({ result: 'unanswered', item: null, words: 'No.' })"],
  ].map(([fault, right]) => ({
    rule: 'unread-is-not-empty',
    fault: { 'apps/customer/src/next/ui/planted.ts': `export const all = (x) => ${fault};\n` },
    right: { 'apps/customer/src/next/ui/planted.ts': `export const all = (x) => ${right};\n` },
  })),
  {
    rule: 'prefer-redacted-config',
    fault: { [TRADE]: 'export const leak = (logger) => logger.error(process.env.API_SECRET);\n' },
    right: { [TRADE]: 'export const ok = (logger) => logger.error(process.env.SERVICE_NAME);\n' },
  },
  ...[
    "export const app = Fastify({ logger: { level: 'info' } });\n",
    'export const app = Fastify({ logger: true });\n',
    'export const app = Fastify({ logger: on ? { serializers: { req } } : false });\n',
    "export const t = (log, err) => log.warn({ err: String(err).slice(0, 300) }, 'down');\n",
    "export const t = (app, err) => app.log.warn({ err: (err instanceof Error ? err.message : '').slice(0, 9) }, 'down');\n",
    'export const t = (log, err) => log.warn(`down: ${err}`);\n',
    "export const t = (err) => process.stderr.write(`${JSON.stringify({ level: 'warn', message: String(err) })}\\n`);\n",
    'export const t = (err) => {\n  const message = err instanceof Error ? err.message : String(err);\n  process.stderr.write(`${JSON.stringify({ message })}\\n`);\n};\n',
    'export const t = (err) => console.error(`down: ${err}`);\n',
  ].map((planted) => ({
    rule: 'log-names-hosts-only',
    fault: { 'services/svc-new/src/planted.ts': planted },
    right: {
      'services/svc-new/src/planted.ts':
        "export const a = Fastify({ logger: { serializers: logged } });\nexport const b = Fastify({ logger: { serializers: { req, err: logged.err } } });\nexport const c = Fastify({ logger: false });\nexport const t = (log, err) => {\n  log.warn({ err }, 'down');\n  log.warn({ err: messageOf(err).slice(0, 300) }, 'down');\n  const message = String(err);\n  process.stderr.write(logLine({ message }));\n  return message;\n};\n",
    },
  })),
  {
    rule: 'no-unsealed-claim',
    fault: { 'packages/i18n/src/planted.ts': "export const en = { vault: 'Every vault is insured.' };\n" },
    right: { 'packages/i18n/src/planted.ts': "export const en = { vault: 'This vault is not insured.' };\n" },
  },
  {
    rule: 'count-zero-needs-shown',
    fault: {
      [JOURNEY]: "export const t = async (page) => {\n  await page.goto('/');\n  await expect(page.locator('p')).toHaveCount(0);\n};\n",
    },
    right: {
      [JOURNEY]:
        "export const t = async (page) => {\n  await page.goto('/');\n  await expect(page.locator('main')).toBeVisible();\n  await expect(page.locator('p')).toHaveCount(0);\n};\n",
    },
  },
  {
    rule: 'no-journey-sql-read',
    fault: { [JOURNEY]: 'export const t = (sql) => sql`SELECT id FROM pay.payments`;\n' },
    right: { [JOURNEY]: "export const t = (sql) => sql`UPDATE pay.payments SET state = 'late'`;\n" },
  },
  {
    rule: 'no-own-market-read',
    fault: { [SCREEN]: 'export const Room = () => useTickers();\n' },
    right: { [SCREEN]: 'export const Room = () => useMarketCatalogue();\n' },
  },
  {
    rule: 'no-own-market-read',
    fault: { [SCREEN]: "export const link = '/trade/spot/BTC-USDT';\n" },
    right: { [SCREEN]: "export const link = '/trade';\n" },
  },
  {
    rule: 'no-read-only-use-owner',
    fault: { [SCREEN]: 'export const Room = () => useOwner();\n' },
    right: { [SCREEN]: 'export const Room = () => useTradingAddress();\n' },
  },
  {
    rule: 'no-duplicate-wallet-bar',
    fault: { [SCREEN]: 'export function RoomWalletBar() {\n  return null;\n}\n' },
    right: { [SCREEN]: "export { WalletBar } from '../../venue/WalletBar';\n" },
  },
  {
    rule: 'no-box-own-read',
    fault: { [SCREEN]: "export const tier = (api, s, owner) => api.rest('/venue/fee-tier', s, { query: { owner } });\n" },
    right: { [SCREEN]: "export const kept = (api, s, owner) => api.rest('/venue/orders', s, { query: { owner } });\n" },
  },
  {
    rule: 'no-bare-locale-format',
    fault: { [SCREEN]: 'export const when = (d) => d.toLocaleString();\n' },
    right: { [SCREEN]: 'export const when = (d) => stamp(d);\n' },
  },
  {
    rule: 'no-own-date-form',
    fault: { [SCREEN]: 'export const day = (d) => d.toISOString().slice(0, 10);\n' },
    right: { [SCREEN]: 'export const day = (d) => dayIn(d);\n' },
  },
  {
    rule: 'no-number-money',
    fault: {
      [NEXT]: "import { toPixel } from '../../base/dec.ts';\nexport const s = (amount: string) => String(toPixel(amount));\n",
    },
    right: {
      [NEXT]:
        "import { toPixel } from '../../base/dec.ts';\nexport const Bar = ({ amount }: { amount: string }) => <i style={{ width: `${toPixel(amount)}px` }} />;\n",
    },
  },
  {
    rule: 'no-number-money',
    fault: {
      [NEXT]: "import { toPixel } from '../../base/dec.ts';\nexport const label = (mark: string) => `${toPixel(mark)} USD`;\n",
    },
    right: {
      [NEXT]: "import { toPixel } from '../../base/dec.ts';\nexport const path = (mark: string) => `M 0 ${toPixel(mark)}`;\n",
    },
  },
  {
    rule: 'no-number-money',
    fault: { [NEXT]: 'export const flip = (carry: string) => String(-Number(carry));\n' },
    right: { [NEXT]: "import { neg } from '../../base/dec.ts';\nexport const flip = (carry: string) => neg(carry);\n" },
  },
  {
    rule: 'no-number-money',
    fault: { [NEXT]: 'export const usd = (amount: string) => Number(amount).toFixed(2);\n' },
    right: {
      [NEXT]: "import { round } from '../../base/dec.ts';\nexport const usd = (amount: string) => round(amount, 2, 'half-up');\n",
    },
  },
  {
    rule: 'no-number-money',
    fault: { [NEXT]: 'export const flip = (v: string) => String(-Number(v));\n' },
    right: { [NEXT]: "import { neg } from '../../base/dec.ts';\nexport const flip = (v: string) => neg(v);\n" },
  },
  // An amount becomes cents in next/base/cents.ts alone. Each way somebody would write their own again:
  ...[
    "round(a, 2, 'floor')",
    'roundScaled(a, 2)',
    "toStep(a, '0.01', 'floor')",
    "downTo(a, '0.01')",
    "dec('0.01')",
    '10n ** 16n',
    'cash(a.toFixed(2))',
    '`$${money(a)}`',
    "'$' + money(a)",
  ].map((own) => ({
    rule: 'cents-in-one-place',
    fault: { [NEXT]: `export const Free = (a) => ${own};\n` },
    right: { [NEXT]: "export const Free = (a) => usd(noBetter(a)) + round(a, 6, 'floor');\n" },
  })),
];

// Every sample goes through one start of the linter, with the repository's whole config. Samples that name the same file
// stand side by side in its folder under a number of their own (`Planted-12.tsx`), and each is counted by its own file only.
let found;
function lintAll() {
  const config = JSON.parse(readFileSync(join(ROOT, '.oxlintrc.json'), 'utf8'));
  const dir = mkdtempSync(join(tmpdir(), 'garden-rules-'));
  try {
    writeFileSync(join(dir, '.oxlintrc.json'), JSON.stringify({ ...config, jsPlugins: config.jsPlugins.map((p) => join(ROOT, p)) }));
    const placed = new Map();
    for (const sample of CASES.flatMap(({ fault, right }) => [fault, right])) {
      const own = Object.entries(sample).map(([path, text]) => {
        const name = basename(path).replace(/^(?:planted|J-x-01)/iu, (word) => `${word}-${placed.size}`);
        const file = `${dirname(path)}/${name}`;
        mkdirSync(join(dir, dirname(file)), { recursive: true });
        writeFileSync(join(dir, file), text, { flag: 'wx' });
        return file;
      });
      placed.set(sample, own);
    }
    const files = [...placed.values()].flat();
    const run = spawnSync(OXLINT, ['-c', '.oxlintrc.json', '--format', 'json', ...files], {
      cwd: dir,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    let report;
    try {
      report = JSON.parse(run.stdout);
    } catch {
      throw new Error(`oxlint gave no JSON (exit ${run.status}): ${(run.stderr || run.stdout || '').slice(0, 800)}`);
    }
    assert.equal(report.number_of_files, files.length, 'the linter read every sample');
    return { diagnostics: report.diagnostics, placed };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function countIn(rule, sample) {
  found ??= lintAll();
  const own = found.placed.get(sample);
  return countOf(
    found.diagnostics.filter((d) => own.includes(d.filename)),
    rule,
  ).total;
}

for (const { rule, fault, right } of CASES) {
  // Catches: a money, security or screen rule that stops firing after an edit to its pattern;
  // lint then passes the planted fault, and types or other tests never see it.
  test(`${rule}: a planted fault fires once and the right form does not`, { skip }, () => {
    assert.equal(countIn(`garden/${rule}`, fault), 1);
    assert.equal(countIn(`garden/${rule}`, right), 0);
  });
}
